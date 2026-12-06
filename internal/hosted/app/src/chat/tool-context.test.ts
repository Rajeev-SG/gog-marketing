import { expect, it } from "vitest";
import { capToolResult, fitToolContext } from "./tools.js";

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;

it("caps a real MCP envelope by its structured value without dropping rows, totals or cursor", () => {
  const rows = Array.from({ length: 2_000 }, (_, index) => ({
    index,
    name: "row-" + index,
    values: "x".repeat(40),
  }));
  const structured = { rows, nextPageToken: "cursor-2" };
  const envelope = {
    content: [{ type: "text", text: JSON.stringify(structured) }],
    structuredContent: structured,
  };
  const capped = capToolResult("sheets_read_range", envelope, 4_000);
  const value = capped.value as {
    content?: unknown;
    totalItems?: number;
    preview?: {
      nextPageToken?: string;
      rows?: { items?: unknown[]; totalItems?: number; nextOffset?: number };
    };
  };
  expect(capped.bytes).toBeLessThanOrEqual(4_000);
  expect(value.content).toBeUndefined();
  expect(value.totalItems).toBe(2_000);
  expect(value.preview?.nextPageToken).toBe("cursor-2");
  expect(value.preview?.rows?.totalItems).toBe(2_000);
  expect(value.preview?.rows?.items?.length).toBeGreaterThan(0);
  expect(value.preview?.rows?.nextOffset).toBe(value.preview?.rows?.items?.length);
});

it("caps a long tool result but keeps complete totals and a paging cursor", () => {
  const rows = Array.from({ length: 500 }, (_, index) => ({
    id: index,
    name: "row-" + index,
    values: "x".repeat(120),
  }));
  const capped = capToolResult("sheets_read_range", rows, 4_000);
  const value = capped.value as {
    truncatedForTool?: boolean;
    tool?: string;
    totalItems?: number;
    returnedItems?: number;
    nextOffset?: number;
    note?: string;
  };
  expect(capped.bytes).toBeLessThanOrEqual(4_000);
  expect(value.truncatedForTool).toBe(true);
  expect(value.tool).toBe("sheets_read_range");
  expect(value.totalItems).toBe(500);
  expect(value.returnedItems).toBeGreaterThan(0);
  expect(value.returnedItems).toBeLessThan(500);
  expect(value.nextOffset).toBe(value.returnedItems);
  expect(value.note).toContain("complete");

  const paged = capToolResult("bigquery_table_rows", { rows, nextPageToken: "cursor-2" }, 4_000);
  expect(paged.bytes).toBeLessThanOrEqual(4_000);
  expect(paged.value).toMatchObject({
    totalKeys: 2,
    totalItems: 500,
    preview: { nextPageToken: "cursor-2" },
  });
});

it("leaves a small result untouched", () => {
  const value = { ok: true, rows: [1, 2, 3] };
  expect(capToolResult("fixture", value, 1_000)).toEqual({
    value,
    bytes: bytes(value),
  });
});

it("caps multibyte string output by UTF-8 bytes", () => {
  const capped = capToolResult("docs_get", "汉".repeat(10_000), 1_000);
  expect(capped.bytes).toBeLessThanOrEqual(1_000);
  expect((capped.value as { preview?: string }).preview?.length).toBeGreaterThan(0);
});

it("trims older tool context to totals without rewriting user text or the newest result", () => {
  const huge = (label: string) => ({
    label,
    rows: Array.from({ length: 2_000 }, (_, index) => ({ index, text: "y".repeat(40) })),
  });
  const messages = [
    { id: "u1", role: "user", parts: [{ type: "text", text: "Keep this user text" }] },
    {
      id: "a1",
      role: "assistant",
      parts: [
        {
          type: "tool-sheets_read_range",
          toolCallId: "t1",
          state: "output-available",
          output: huge("old"),
        },
      ],
    },
    {
      id: "a2",
      role: "assistant",
      parts: [
        {
          type: "tool-sheets_read_range",
          toolCallId: "t2",
          state: "output-available",
          output: huge("new"),
        },
      ],
    },
    { id: "u2", role: "user", parts: [{ type: "text", text: "And this one" }] },
  ];
  const before = JSON.stringify(messages);
  const fitted = fitToolContext(messages, 160_000)!;
  expect(fitted).not.toBeNull();
  expect(bytes(fitted)).toBeLessThanOrEqual(160_000);
  const parts = fitted.flatMap((message) => (message as { parts?: unknown[] }).parts ?? []);
  expect(JSON.stringify(fitted)).toContain("Keep this user text");
  expect(JSON.stringify(fitted)).toContain("And this one");
  const summaries = parts
    .map(
      (part) =>
        (part as { output?: { truncatedForContext?: boolean; totalItems?: number } }).output,
    )
    .filter((output) => output?.truncatedForContext === true);
  expect(summaries).toHaveLength(1);
  expect(summaries[0]).toMatchObject({ totalItems: 2_000 });
  // The newest tool result stays complete while the budget allows it.
  expect(JSON.stringify(fitted)).toContain('"label":"new"');
  expect(before).not.toBe(JSON.stringify(fitted));
});

it("returns null when non-tool content alone exceeds the budget", () => {
  const messages = [
    { id: "u1", role: "user", parts: [{ type: "text", text: "z".repeat(200_000) }] },
  ];
  expect(fitToolContext(messages, 100_000)).toBeNull();
});
