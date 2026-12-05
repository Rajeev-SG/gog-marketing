import { expect, it } from "vitest";
import type { AuthSession } from "../auth.js";
import { GoogleApprovals } from "./tools.js";

function storageFixture() {
  const map = new Map<string, unknown>();
  const tx = {
    get: async <T>(key: string) => map.get(key) as T | undefined,
    put: async (key: string, value: unknown) => {
      map.set(key, value);
    },
  };
  return {
    map,
    storage: {
      list: async ({ prefix }: { prefix?: string } = {}) =>
        new Map([...map].filter(([key]) => !prefix || key.startsWith(prefix))),
      transaction: async <T>(run: (transaction: typeof tx) => Promise<T>) => run(tx),
    } as unknown as DurableObjectStorage,
  };
}

const session = {
  userId: "user_owner",
  sessionId: "sess_owner",
  tenant: { id: "11111111-2222-4333-8444-555555555555" },
} as unknown as AuthSession;

it("reports expired, replayed, foreign and unknown approvals as typed outcomes", async () => {
  const { map, storage } = storageFixture();
  const approvals = new GoogleApprovals(storage);
  const input = { title: "Exact arguments" };

  expect(await approvals.request("call-1", "tasks_lists_create", input, session)).toBe(
    "user-approval",
  );
  expect(await approvals.respond("call-1", true, session)).toBe(true);
  expect(await approvals.consume("call-1", "tasks_lists_create", input, session)).toBe(true);
  expect(await approvals.decide("call-1", true, session)).toBe("replayed");
  expect(await approvals.decide("unknown", true, session)).toBe("not_found");
  expect(
    await approvals.decide("call-1", true, {
      ...session,
      userId: "user_other",
    } as AuthSession),
  ).toBe("forbidden");

  expect(await approvals.request("call-2", "tasks_add", input, session)).toBe("user-approval");
  const key = "google-approval:call-2";
  const record = map.get(key) as { expiresAt: number };
  map.set(key, { ...record, expiresAt: Date.now() - 1 });
  expect(await approvals.decide("call-2", true, session)).toBe("expired");
  // The tombstone is cleared of arguments and cannot be approved afterwards.
  expect(map.get(key)).toMatchObject({ state: "expired", name: "", input: "" });
  expect(await approvals.decide("call-2", true, session)).toBe("expired");
});

it("keeps exact-argument one-use consumption", async () => {
  const { storage } = storageFixture();
  const approvals = new GoogleApprovals(storage);
  const input = { connectionId: "c", title: "A" };
  await approvals.request("call-3", "tasks_lists_create", input, session);
  expect(await approvals.decide("call-3", true, session)).toBe("ok");
  expect(
    await approvals.consume("call-3", "tasks_lists_create", { ...input, title: "B" }, session),
  ).toBe(false);
  expect(await approvals.consume("call-3", "tasks_lists_create", input, session)).toBe(true);
  expect(await approvals.consume("call-3", "tasks_lists_create", input, session)).toBe(false);
});
