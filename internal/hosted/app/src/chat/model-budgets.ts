import type { HostedRepository } from "../../../state/src/repository.js";

export interface ModelRequestLimits {
  tenantMinute: number;
  tenantDay: number;
  tenantMonth: number;
  globalMinute: number;
  globalDay: number;
  tenantDayTokens: number;
  globalDayTokens: number;
  tenantMonthCostMicroUsd: number;
  globalMonthCostMicroUsd: number;
  paidTenantMinute: number;
  paidTenantDay: number;
  paidTenantMonth: number;
  paidGlobalMinute: number;
  paidGlobalDay: number;
  paidTenantDayTokens: number;
  paidGlobalDayTokens: number;
}

// Free and paid requests use independent counters. Paid requests additionally
// reserve against the tenant/global monthly money caps below; widening paid
// request counts therefore cannot widen spend.
export const DEFAULT_MODEL_REQUEST_LIMITS: ModelRequestLimits = {
  tenantMinute: 10,
  tenantDay: 100,
  tenantMonth: 1000,
  globalMinute: 20,
  globalDay: 50,
  tenantDayTokens: 2_000_000,
  globalDayTokens: 10_000_000,
  tenantMonthCostMicroUsd: 0,
  globalMonthCostMicroUsd: 0,
  paidTenantMinute: 10,
  paidTenantDay: 200,
  paidTenantMonth: 2000,
  paidGlobalMinute: 20,
  paidGlobalDay: 400,
  paidTenantDayTokens: 2_000_000,
  paidGlobalDayTokens: 10_000_000,
};

export interface ModelRequestReservation {
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: number;
  paid: boolean;
}

const GLOBAL_SCOPE_KEY = "gog-chat:global";
const TENANT_SCOPE_PREFIX = "gog-chat:tenant:";
const TENANT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function safeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function utcMinute(now: number): string {
  return String(Math.floor(now / 60_000));
}

function utcDay(now: number): string {
  return String(Math.floor(now / 86_400_000));
}

function utcMonth(now: number): string {
  const date = new Date(now);
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${date.getUTCFullYear()}-${month}`;
}

function conditionalUpsert(
  repo: HostedRepository,
  scopeKey: string,
  period: string,
  delta: number,
  cap: number,
  timestamp: string,
) {
  return repo.db
    .prepare(
      `INSERT INTO hosted_rate_limit_counters
         (scope_kind, scope_key, period, value, updated_at)
       SELECT 'tenant', ?1, ?2, ?3, ?4 WHERE ?3 <= ?5
       ON CONFLICT (scope_kind, scope_key, period) DO UPDATE SET
         value = hosted_rate_limit_counters.value + excluded.value,
         updated_at = excluded.updated_at
       WHERE hosted_rate_limit_counters.value + excluded.value <= ?5
       RETURNING 1 AS allowed`,
    )
    .bind(scopeKey, period, delta, timestamp, cap);
}

export async function reserveModelRequest(
  repo: HostedRepository,
  tenantId: string,
  reservation: ModelRequestReservation,
  limits: ModelRequestLimits = DEFAULT_MODEL_REQUEST_LIMITS,
  now: number = Date.now(),
): Promise<boolean> {
  if (
    typeof tenantId !== "string" ||
    !TENANT_ID_PATTERN.test(tenantId) ||
    !safeInteger(now) ||
    !Number.isFinite(new Date(now).getTime()) ||
    reservation === null ||
    typeof reservation !== "object" ||
    typeof reservation.paid !== "boolean" ||
    !safeInteger(reservation.inputTokens) ||
    !safeInteger(reservation.outputTokens) ||
    !safeInteger(reservation.costMicroUsd)
  ) {
    return false;
  }

  const limitsAreIntegers =
    safeInteger(limits.tenantMinute) &&
    safeInteger(limits.tenantDay) &&
    safeInteger(limits.tenantMonth) &&
    safeInteger(limits.globalMinute) &&
    safeInteger(limits.globalDay) &&
    safeInteger(limits.tenantDayTokens) &&
    safeInteger(limits.globalDayTokens) &&
    safeInteger(limits.tenantMonthCostMicroUsd) &&
    safeInteger(limits.globalMonthCostMicroUsd) &&
    safeInteger(limits.paidTenantMinute) &&
    safeInteger(limits.paidTenantDay) &&
    safeInteger(limits.paidTenantMonth) &&
    safeInteger(limits.paidGlobalMinute) &&
    safeInteger(limits.paidGlobalDay) &&
    safeInteger(limits.paidTenantDayTokens) &&
    safeInteger(limits.paidGlobalDayTokens);
  if (!limitsAreIntegers) return false;

  const tokenDelta = reservation.inputTokens + reservation.outputTokens;
  if (!Number.isSafeInteger(tokenDelta)) return false;
  if (!reservation.paid && reservation.costMicroUsd !== 0) return false;
  if (
    reservation.paid &&
    (reservation.costMicroUsd <= 0 ||
      limits.tenantMonthCostMicroUsd <= 0 ||
      limits.globalMonthCostMicroUsd <= 0)
  ) {
    return false;
  }

  const timestamp = new Date(now).toISOString();
  const minute = utcMinute(now);
  const day = utcDay(now);
  const month = utcMonth(now);
  const tenantScopeKey = TENANT_SCOPE_PREFIX + tenantId;
  const lane = reservation.paid ? "paid-" : "";
  const laneLimits = reservation.paid
    ? {
        tenantMinute: limits.paidTenantMinute,
        tenantDay: limits.paidTenantDay,
        tenantMonth: limits.paidTenantMonth,
        globalMinute: limits.paidGlobalMinute,
        globalDay: limits.paidGlobalDay,
        tenantDayTokens: limits.paidTenantDayTokens,
        globalDayTokens: limits.paidGlobalDayTokens,
      }
    : limits;

  const statements = [
    conditionalUpsert(
      repo,
      tenantScopeKey,
      `${lane}model-requests-minute:${minute}`,
      1,
      laneLimits.tenantMinute,
      timestamp,
    ),
    conditionalUpsert(
      repo,
      tenantScopeKey,
      `${lane}model-requests-day:${day}`,
      1,
      laneLimits.tenantDay,
      timestamp,
    ),
    conditionalUpsert(
      repo,
      tenantScopeKey,
      `${lane}model-requests-month:${month}`,
      1,
      laneLimits.tenantMonth,
      timestamp,
    ),
    conditionalUpsert(
      repo,
      GLOBAL_SCOPE_KEY,
      `${lane}model-requests-minute:${minute}`,
      1,
      laneLimits.globalMinute,
      timestamp,
    ),
    conditionalUpsert(
      repo,
      GLOBAL_SCOPE_KEY,
      `${lane}model-requests-day:${day}`,
      1,
      laneLimits.globalDay,
      timestamp,
    ),
    conditionalUpsert(
      repo,
      tenantScopeKey,
      `${lane}model-tokens-day:${day}`,
      tokenDelta,
      laneLimits.tenantDayTokens,
      timestamp,
    ),
    conditionalUpsert(
      repo,
      GLOBAL_SCOPE_KEY,
      `${lane}model-tokens-day:${day}`,
      tokenDelta,
      laneLimits.globalDayTokens,
      timestamp,
    ),
  ];
  if (reservation.paid)
    statements.push(
      conditionalUpsert(
        repo,
        tenantScopeKey,
        `model-cost-micro-usd-month:${month}`,
        reservation.costMicroUsd,
        limits.tenantMonthCostMicroUsd,
        timestamp,
      ),
      conditionalUpsert(
        repo,
        GLOBAL_SCOPE_KEY,
        `model-cost-micro-usd-month:${month}`,
        reservation.costMicroUsd,
        limits.globalMonthCostMicroUsd,
        timestamp,
      ),
    );
  const results = await repo.db.batch(statements);

  return (
    results.length === statements.length &&
    results.every((result) => result.success && (result.results?.length ?? 0) === 1)
  );
}

export interface ModelUsageSummary {
  tenantRequestsToday: number;
  tenantTokensToday: number;
  globalRequestsToday: number;
  globalTokensToday: number;
  /** Next UTC midnight, when the daily allowances reset. */
  resetsAt: string;
}

/** Read-only view of today's model-start counters for plain-language usage display. */
export async function readModelUsage(
  repo: HostedRepository,
  tenantId: string,
  now: number = Date.now(),
  paid = false,
): Promise<ModelUsageSummary> {
  const day = utcDay(now);
  const resetsAt = new Date((Number(day) + 1) * 86_400_000).toISOString();
  const empty = {
    tenantRequestsToday: 0,
    tenantTokensToday: 0,
    globalRequestsToday: 0,
    globalTokensToday: 0,
    resetsAt,
  };
  if (typeof tenantId !== "string" || !TENANT_ID_PATTERN.test(tenantId)) return empty;
  const lane = paid ? "paid-" : "";
  const rows = await repo.db
    .prepare(
      `SELECT scope_key, period, value FROM hosted_rate_limit_counters
       WHERE scope_kind = 'tenant' AND scope_key IN (?1, ?2) AND period IN (?3, ?4)`,
    )
    .bind(
      TENANT_SCOPE_PREFIX + tenantId,
      GLOBAL_SCOPE_KEY,
      `${lane}model-requests-day:${day}`,
      `${lane}model-tokens-day:${day}`,
    )
    .all<{ scope_key: string; period: string; value: number }>();
  const value = (scope: string, period: string) =>
    Number(
      rows.results?.find((row) => row.scope_key === scope && row.period === period)?.value ?? 0,
    );
  return {
    tenantRequestsToday: value(TENANT_SCOPE_PREFIX + tenantId, `${lane}model-requests-day:${day}`),
    tenantTokensToday: value(TENANT_SCOPE_PREFIX + tenantId, `${lane}model-tokens-day:${day}`),
    globalRequestsToday: value(GLOBAL_SCOPE_KEY, `${lane}model-requests-day:${day}`),
    globalTokensToday: value(GLOBAL_SCOPE_KEY, `${lane}model-tokens-day:${day}`),
    resetsAt,
  };
}

/** Name the dimension that blocked a reservation after the atomic reserve fails. */
export function modelBudgetFailureReason(
  usage: Pick<ModelUsageSummary, "tenantTokensToday" | "globalTokensToday">,
  reservation: ModelRequestReservation,
  limits: ModelRequestLimits = DEFAULT_MODEL_REQUEST_LIMITS,
): "tokens" | "requests" {
  const delta = reservation.inputTokens + reservation.outputTokens;
  const tenantLimit = reservation.paid ? limits.paidTenantDayTokens : limits.tenantDayTokens;
  const globalLimit = reservation.paid ? limits.paidGlobalDayTokens : limits.globalDayTokens;
  return usage.tenantTokensToday + delta > tenantLimit ||
    usage.globalTokensToday + delta > globalLimit
    ? "tokens"
    : "requests";
}

/** Request-count and token allowances for the lane a model belongs to. */
export function modelRequestAllowances(paid: boolean): {
  tenantRequestsPerDay: number;
  globalRequestsPerDay: number;
  tenantTokensPerDay: number;
  globalTokensPerDay: number;
} {
  return paid
    ? {
        tenantRequestsPerDay: DEFAULT_MODEL_REQUEST_LIMITS.paidTenantDay,
        globalRequestsPerDay: DEFAULT_MODEL_REQUEST_LIMITS.paidGlobalDay,
        tenantTokensPerDay: DEFAULT_MODEL_REQUEST_LIMITS.paidTenantDayTokens,
        globalTokensPerDay: DEFAULT_MODEL_REQUEST_LIMITS.paidGlobalDayTokens,
      }
    : {
        tenantRequestsPerDay: DEFAULT_MODEL_REQUEST_LIMITS.tenantDay,
        globalRequestsPerDay: DEFAULT_MODEL_REQUEST_LIMITS.globalDay,
        tenantTokensPerDay: DEFAULT_MODEL_REQUEST_LIMITS.tenantDayTokens,
        globalTokensPerDay: DEFAULT_MODEL_REQUEST_LIMITS.globalDayTokens,
      };
}
