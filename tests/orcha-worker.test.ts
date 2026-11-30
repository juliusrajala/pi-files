import assert from "node:assert/strict";
import test from "node:test";
import type {
  ExtensionAPI,
  ExtensionToolContext,
  ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import orchaWorker, {
  RESULT_ENTRY,
  workerTurn,
} from "../extensions/orcha-worker.ts";
import type { CaptureOptions, ChangeArtifact } from "../src/orcha/capture.ts";

const token = "11111111-1111-4111-8111-111111111111";
const base = "a".repeat(40);
const request = {
  kind: "clarification",
  question: "Which format?",
  proposal: null,
  choices: [],
  allowText: true,
};
function fixture(
  enabled = true,
  capture: (options: CaptureOptions) => Promise<ChangeArtifact> = async () => ({
    artifact: "change.patch",
    bytes: 6,
  }),
) {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const tools = new Map<string, ToolDefinition>();
  const flags = new Map<string, unknown>([
    ["orcha-worker", enabled],
    ["orcha-turn", "1"],
    ["orcha-token", token],
    ["orcha-base-revision", base],
    ["orcha-output", "/home/session/output"],
    ["orcha-max-patch-bytes", String(4 * 1024 ** 3)],
  ]);
  const registeredFlags: string[] = [];
  const entries: Array<{ type: string; data: unknown }> = [];
  const captures: CaptureOptions[] = [];
  let aborts = 0;
  const ctx = {
    cwd: "/workspace",
    abort: () => {
      aborts++;
    },
  } as unknown as ExtensionToolContext;
  orchaWorker(
    {
      registerFlag: (name: string) => registeredFlags.push(name),
      getFlag: (name: string) => flags.get(name),
      registerTool: (tool: ToolDefinition) => tools.set(tool.name, tool),
      appendEntry: (type: string, data: unknown) =>
        entries.push({ type, data }),
      on: (name: string, handler: (...args: unknown[]) => unknown) =>
        handlers.set(name, handler),
    } as unknown as ExtensionAPI,
    async (options) => {
      captures.push(options);
      return capture(options);
    },
  );
  function emit(name: string, event: unknown = {}) {
    const handler = handlers.get(name);
    assert.ok(handler);
    return handler(event, ctx);
  }
  async function execute(name: string, value: unknown) {
    const tool = tools.get(name);
    assert.ok(tool);
    return tool.execute("call-1", value, undefined, undefined, ctx);
  }
  return {
    tools,
    flags,
    entries,
    captures,
    registeredFlags,
    emit,
    execute,
    aborts: () => aborts,
  };
}

test("normal sessions register no worker tools or guidance", async () => {
  const f = fixture(false);
  f.emit("session_start");
  const event = {
    systemPromptOptions: { sections: { existing: "Keep this." } },
  };
  f.emit("before_agent_start", event);
  assert.deepEqual(event.systemPromptOptions.sections, {
    existing: "Keep this.",
  });
  assert.equal(f.tools.size, 0);
  assert.equal(
    f.emit("tool_call", { toolName: "bash", toolCallId: "normal" }),
    undefined,
  );
  await f.emit("agent_before_settle");
  assert.equal(f.aborts(), 0);
  assert.deepEqual(f.entries, []);
  assert.deepEqual(f.captures, []);
  assert.ok(f.registeredFlags.includes("orcha-worker"));
});

test("a worker question ends without capturing or committing changes", async () => {
  const f = fixture();
  f.emit("session_start");
  assert.deepEqual([...f.tools.keys()], ["requestUserInput", "finishJob"]);
  for (const tool of f.tools.values())
    assert.equal(tool.exposure, "model-only");
  const event = {
    systemPromptOptions: { sections: { existing: "Keep this." } },
  };
  f.emit("before_agent_start", event);
  assert.equal(event.systemPromptOptions.sections.existing, "Keep this.");
  assert.match(JSON.stringify(event), /without routine reapproval/);
  f.emit("tool_call", { toolName: "requestUserInput", toolCallId: "ask" });
  assert.equal((await f.execute("requestUserInput", request)).terminate, true);
  assert.deepEqual(f.entries, []);
  assert.deepEqual(
    f.emit("tool_call", { toolName: "bash", toolCallId: "late" }),
    { block: true, reason: "The worker turn has ended.", terminate: true },
  );
  await f.emit("agent_before_settle");
  await f.emit("agent_before_settle");
  assert.equal(f.aborts(), 1);
  assert.deepEqual(f.captures, []);
  assert.deepEqual(f.entries, [
    {
      type: RESULT_ENTRY,
      data: {
        version: 2,
        turn: 1,
        token,
        baseRevision: base,
        outcome: { kind: "awaiting-input", request },
        capture: null,
      },
    },
  ]);
});

test("terminal tools cannot run alongside other tool calls", async () => {
  const f = fixture();
  f.emit("session_start");
  f.emit("message_end", {
    message: {
      role: "assistant",
      content: [
        { type: "toolCall", id: "write", name: "write", arguments: {} },
        { type: "toolCall", id: "finish", name: "finishJob", arguments: {} },
      ],
    },
  });
  assert.deepEqual(
    f.emit("tool_call", { toolName: "write", toolCallId: "write" }),
    { block: true, reason: "A terminal worker tool must be called alone." },
  );
  assert.deepEqual(
    f.emit("tool_call", { toolName: "finishJob", toolCallId: "finish" }),
    { block: true, reason: "A terminal worker tool must be called alone." },
  );
  await f.emit("agent_before_settle");
  assert.deepEqual(f.entries, []);
  assert.deepEqual(f.captures, []);
});

test("completion captures once before emitting its artifact; failure does not capture", async () => {
  const f = fixture();
  for (const [index, kind] of ["completed", "failed"].entries()) {
    f.flags.set("orcha-turn", String(index + 1));
    f.emit("session_start");
    f.emit("before_agent_start", { systemPromptOptions: { sections: {} } });
    f.emit("tool_call", { toolName: "finishJob", toolCallId: "finish" });
    const value = { kind, summary: "Actual work and validation." };
    assert.equal((await f.execute("finishJob", value)).terminate, true);
    await Promise.all([
      f.emit("agent_before_settle"),
      f.emit("agent_before_settle"),
    ]);
    assert.deepEqual(f.entries[index], {
      type: RESULT_ENTRY,
      data: {
        version: 2,
        turn: index + 1,
        token,
        baseRevision: base,
        outcome: value,
        capture:
          kind === "completed" ? { artifact: "change.patch", bytes: 6 } : null,
      },
    });
  }
  assert.equal(f.captures.length, 1);
  assert.equal(f.captures[0]?.baseRevision, base);
});

test("capture failure is reported as failed work, never publishable completion", async () => {
  const f = fixture(true, async () => {
    throw new Error("Cannot export patch");
  });
  f.emit("session_start");
  await f.execute("finishJob", { kind: "completed", summary: "done" });
  await f.emit("agent_before_settle");
  const result = f.entries[0]?.data as {
    outcome: { kind: string };
    capture: unknown;
  };
  assert.equal(result.outcome.kind, "failed");
  assert.equal(result.capture, null);
});

test("invalid activation cannot produce tools or a result", async () => {
  for (const turn of [undefined, "0", "9", "1.5", true])
    assert.throws(() => workerTurn(turn, token), /orcha-turn/);
  for (const value of [
    undefined,
    "secret",
    "00000000-0000-0000-0000-000000000000",
  ])
    assert.throws(() => workerTurn("1", value), /orcha-token/);
  const f = fixture();
  f.flags.set("orcha-token", "invalid");
  assert.throws(() => f.emit("session_start"), /orcha-token/);
  assert.equal(f.tools.size, 0);
  assert.throws(
    () => f.emit("before_agent_start", {}),
    /configuration is invalid/,
  );
  assert.equal(f.aborts(), 1);
  await f.emit("agent_before_settle");
  assert.deepEqual(f.entries, []);
});

test("handoff data obeys UTF-8 bounds and immutable choice rules", async () => {
  for (const change of [
    { question: " " },
    { question: "€".repeat(2000) },
    { proposal: "x".repeat(16385) },
    { allowText: false },
    {
      choices: [
        { choiceId: "a", label: "A", action: "answer" },
        { choiceId: "a", label: "B", action: "answer" },
      ],
    },
    { choices: [{ choiceId: "a", label: " ", action: "answer" }] },
  ]) {
    const f = fixture();
    f.emit("session_start");
    await assert.rejects(
      f.execute("requestUserInput", { ...request, ...change }),
    );
    await f.emit("agent_before_settle");
    assert.deepEqual(f.entries, []);
  }
  for (const summary of [" ", "€".repeat(22000)]) {
    const f = fixture();
    f.emit("session_start");
    await assert.rejects(
      f.execute("finishJob", { kind: "completed", summary }),
    );
    await f.emit("agent_before_settle");
    assert.deepEqual(f.entries, []);
  }
});
