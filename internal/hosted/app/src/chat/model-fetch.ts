import { APICallError } from "ai";
import { HostedRepository } from "../../../state/src/repository.js";
import {
  modelBudgetFailureReason,
  readModelUsage,
  reserveModelRequest,
  DEFAULT_MODEL_REQUEST_LIMITS,
} from "./model-budgets.js";
import { chatLog } from "./chat-log.js";
import {
  ChatModelError,
  modelRequestReservation,
  paidModelCaps,
  paidModelConfigured,
  paidProviderCapLimit,
  verifyPaidProviderBudget,
  type ChatModelEnv,
  type ChatModelPolicy,
  type ModelFailure,
} from "./models.js";

/** Native SDK fetch middleware, not a replacement streaming implementation. */
export function budgetedModelFetch(options: {
  repo: HostedRepository;
  tenantId: string;
  userId: string;
  model: ChatModelPolicy;
  env: ChatModelEnv;
  apiKey: string;
  authorize: () => Promise<void>;
  selectionCurrent: () => Promise<boolean>;
  failed: (code: ModelFailure) => void;
  succeeded?: () => void;
  fetcher?: typeof fetch;
}): typeof fetch {
  const underlying = options.fetcher ?? fetch;
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const startedAt = Date.now();
    const fail = (code: ModelFailure): never => {
      chatLog("chat.model", {
        modelId: options.model.id,
        http: 0,
        providerError: code,
        ms: Date.now() - startedAt,
      });
      options.failed(code);
      throw new ChatModelError(code);
    };
    await options.authorize();
    if (!(await options.selectionCurrent())) return fail("model_not_allowed");
    const url = new URL(
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
    );
    if (
      url.origin !== "https://openrouter.ai" ||
      url.pathname !== "/api/v1/chat/completions" ||
      url.username ||
      url.password ||
      url.search ||
      init?.method?.toUpperCase() !== "POST" ||
      typeof init.body !== "string"
    )
      return fail("model_not_allowed");
    let reservation;
    try {
      reservation = modelRequestReservation(init.body, options.model);
    } catch (error) {
      return fail(error instanceof ChatModelError ? error.code : "model_not_allowed");
    }
    const caps = paidModelCaps(options.env);
    if (reservation.paid) {
      if (!paidModelConfigured(options.env, options.userId)) return fail("paid_not_enabled");
      const providerBudget = await verifyPaidProviderBudget(
        options.apiKey,
        paidProviderCapLimit(options.env),
        underlying,
      );
      if (!providerBudget) return fail("paid_not_enabled");
      if (providerBudget.remainingMicroUsd < reservation.costMicroUsd) return fail("budget");
    }
    const limits = {
      ...DEFAULT_MODEL_REQUEST_LIMITS,
      tenantMonthCostMicroUsd: caps.tenant,
      globalMonthCostMicroUsd: caps.global,
    };
    let reserved = false;
    try {
      reserved = await reserveModelRequest(options.repo, options.tenantId, reservation, limits);
    } catch {
      return fail("budget");
    }
    if (!reserved) {
      const usage = await readModelUsage(
        options.repo,
        options.tenantId,
        Date.now(),
        reservation.paid,
      ).catch(() => null);
      return fail(
        usage && modelBudgetFailureReason(usage, reservation, limits) === "tokens"
          ? "budget_tokens"
          : "budget",
      );
    }
    // A revocation or model switch during a D1/provider preflight still prevents dispatch.
    await options.authorize();
    if (!(await options.selectionCurrent())) return fail("model_not_allowed");
    let response: Response;
    try {
      response = await underlying(input, { ...init, redirect: "manual" });
    } catch {
      options.failed("provider");
      chatLog("chat.model", {
        modelId: options.model.id,
        http: 0,
        providerError: "network",
        ms: Date.now() - startedAt,
      });
      // A transport failure is safe to retry only because the SDK retries
      // before any response body is consumed. The same model, filters and
      // budget reservation are re-applied on the retry.
      throw new APICallError({
        message: "Provider network failure.",
        url: url.href,
        requestBodyValues: {},
        isRetryable: true,
      });
    }
    if (response.ok) options.succeeded?.();
    const code = response.ok
      ? undefined
      : response.status === 429
        ? "provider_busy"
        : response.status === 404
          ? "privacy"
          : "provider";
    chatLog("chat.model", {
      modelId: options.model.id,
      http: response.status,
      ...(code ? { providerError: code } : {}),
      ms: Date.now() - startedAt,
    });
    if (!response.ok) {
      // "budget" is reserved for our own D1 counters. Upstream 402 (provider
      // credits) and 403 (provider moderation) are provider failures, not the
      // user's allowance: live counters showed users told "limit reached" at 3/100.
      options.failed(code!);
    }
    return response;
  }) as typeof fetch;
}
