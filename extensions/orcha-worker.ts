import {
  withFileMutationQueue,
  type ExtensionAPI,
} from "@earendil-works/pi-coding-agent";
import { isAbsolute, join } from "node:path";
import { captureChanges, type ChangeArtifact } from "../src/orcha/capture.ts";
import { Type, type Static } from "typebox";

export const RESULT_ENTRY = "orcha-worker-result";
const requestSchema = Type.Object(
  {
    kind: Type.Union([
      Type.Literal("plan-approval"),
      Type.Literal("clarification"),
      Type.Literal("scope-change"),
    ]),
    question: Type.String({ minLength: 1, maxLength: 4000 }),
    proposal: Type.Union([Type.String({ maxLength: 16384 }), Type.Null()]),
    choices: Type.Array(
      Type.Object(
        {
          choiceId: Type.String({ pattern: "^[a-zA-Z0-9_-]{1,80}$" }),
          label: Type.String({ minLength: 1, maxLength: 120 }),
          action: Type.Union([
            Type.Literal("approve"),
            Type.Literal("reject"),
            Type.Literal("answer"),
          ]),
        },
        { additionalProperties: false },
      ),
      { maxItems: 8 },
    ),
    allowText: Type.Boolean(),
  },
  { additionalProperties: false },
);
const finishSchema = Type.Object(
  {
    kind: Type.Union([Type.Literal("completed"), Type.Literal("failed")]),
    summary: Type.String({ minLength: 1, maxLength: 65536 }),
  },
  { additionalProperties: false },
);
type Outcome =
  | { kind: "awaiting-input"; request: Static<typeof requestSchema> }
  | Static<typeof finishSchema>;
export type WorkerTurn = { turn: number; token: string };

export function workerTurn(turn: unknown, token: unknown): WorkerTurn {
  if (typeof turn !== "string" || !/^[1-8]$/.test(turn))
    throw new Error("orcha-turn must be an integer from 1 through 8.");
  if (
    typeof token !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      token,
    )
  )
    throw new Error("orcha-token must be a UUID v4.");
  return { turn: Number(turn), token };
}
function boundedText(text: string, maximum: number): void {
  if (!text.trim() || Buffer.byteLength(text, "utf8") > maximum)
    throw new Error("Worker text is blank or exceeds its UTF-8 byte limit.");
}

/** Opt-in worker handoff. Normal Pi sessions keep their existing tools and behavior. */
export default function orchaWorker(
  pi: ExtensionAPI,
  captureLocalChanges = captureChanges,
) {
  pi.registerFlag("orcha-worker", {
    description: "Enable the Orcha worker handoff protocol",
    type: "boolean",
    default: false,
  });
  pi.registerFlag("orcha-turn", {
    description: "Orcha invocation number (1 through 8)",
    type: "string",
  });
  pi.registerFlag("orcha-token", {
    description: "Host-generated invocation correlation UUID",
    type: "string",
  });
  pi.registerFlag("orcha-base-revision", {
    description: "Immutable base commit for local change packaging",
    type: "string",
  });
  pi.registerFlag("orcha-output", {
    description: "Retained output directory",
    type: "string",
    default: "/home/session/output",
  });
  pi.registerFlag("orcha-max-patch-bytes", {
    description: "Maximum captured patch bytes",
    type: "string",
    default: String(4 * 1024 ** 3),
  });
  let active:
    | (WorkerTurn & {
        baseRevision: string;
        outputDirectory: string;
        maximumBytes: number;
      })
    | undefined;
  let finalizing: Promise<void> | undefined;
  let captureAbort: AbortController | undefined;
  let outcome: Outcome | undefined;
  let terminalCall: string | undefined;
  let emitted = false;
  let invalidBatch = false;
  let registered = false;

  pi.on("session_start", () => {
    active = undefined;
    outcome = undefined;
    terminalCall = undefined;
    emitted = false;
    if (pi.getFlag("orcha-worker") !== true) return;
    const invocation = workerTurn(
      pi.getFlag("orcha-turn"),
      pi.getFlag("orcha-token"),
    );
    const baseRevision = pi.getFlag("orcha-base-revision");
    const outputDirectory = pi.getFlag("orcha-output");
    const maximumBytes = Number(pi.getFlag("orcha-max-patch-bytes"));
    if (
      typeof baseRevision !== "string" ||
      !/^[0-9a-f]{40}$/.test(baseRevision)
    )
      throw new Error("orcha-base-revision must be an immutable Git commit.");
    if (typeof outputDirectory !== "string" || !isAbsolute(outputDirectory))
      throw new Error("orcha-output must be absolute.");
    if (
      !Number.isSafeInteger(maximumBytes) ||
      maximumBytes < 1 ||
      maximumBytes > 64 * 1024 ** 3
    )
      throw new Error("Invalid Orcha patch byte limit.");
    active = { ...invocation, baseRevision, outputDirectory, maximumBytes };
    if (registered) return;
    registered = true;
    pi.registerTool({
      name: "requestUserInput",
      label: "Ask the task owner",
      exposure: "model-only",
      description:
        "End this worker turn with a genuine question. Routine implementation is already authorized. Call this alone after other tools finish.",
      parameters: requestSchema,
      async execute(_id, request) {
        boundedText(request.question, 4000);
        if (
          request.proposal !== null &&
          Buffer.byteLength(request.proposal, "utf8") > 16384
        )
          throw new Error("Worker proposal exceeds 16 KiB.");
        if (!request.allowText && request.choices.length === 0)
          throw new Error("A question must allow text or offer choices.");
        if (
          new Set(request.choices.map((choice) => choice.choiceId)).size !==
          request.choices.length
        )
          throw new Error("Choice IDs must be unique.");
        for (const choice of request.choices) boundedText(choice.label, 480);
        outcome = { kind: "awaiting-input", request };
        return {
          content: [
            {
              type: "text",
              text: "Question recorded. This worker turn is ending.",
            },
          ],
          details: outcome,
          terminate: true,
        };
      },
    });
    pi.registerTool({
      name: "finishJob",
      label: "Finish the task",
      exposure: "model-only",
      description:
        "End the job with an honest completed or failed result. Include actual changes, validation, and limitations. A plan is not completed implementation.",
      parameters: finishSchema,
      async execute(_id, result) {
        boundedText(result.summary, 65536);
        outcome = result;
        return {
          content: [
            {
              type: "text",
              text: "Outcome recorded. This worker turn is ending.",
            },
          ],
          details: outcome,
          terminate: true,
        };
      },
    });
  });
  pi.on("before_agent_start", (event, ctx) => {
    if (pi.getFlag("orcha-worker") !== true) return;
    if (!active) {
      ctx.abort();
      throw new Error("Orcha worker configuration is invalid.");
    }
    outcome = undefined;
    terminalCall = undefined;
    emitted = false;
    finalizing = undefined;
    invalidBatch = false;
    event.systemPromptOptions.sections.orcha_worker =
      "This is an unattended coding task. Implement its authorized scope without routine reapproval. Keep existing safety boundaries. End with finishJob, or requestUserInput for a genuine question. Call either terminal tool alone after other tools finish. A plain reply does not complete the job. Do not commit, push, deploy, or access host resources.";
  });
  pi.on("message_end", (event) => {
    if (!active || event.message.role !== "assistant") return;
    const calls = event.message.content.filter(
      (part) => part.type === "toolCall",
    );
    invalidBatch =
      calls.some(
        (call) => call.name === "requestUserInput" || call.name === "finishJob",
      ) && calls.length !== 1;
  });
  pi.on("tool_call", (event) => {
    if (!active) return;
    if (invalidBatch)
      return {
        block: true,
        reason: "A terminal worker tool must be called alone.",
      };
    if (terminalCall)
      return {
        block: true,
        reason: "The worker turn has ended.",
        terminate: true,
      };
    if (event.toolName === "requestUserInput" || event.toolName === "finishJob")
      terminalCall = event.toolCallId;
  });
  pi.on("agent_before_settle", async (_event, ctx) => {
    if (!active || !outcome || emitted) return;
    const invocation = active;
    const result = outcome;
    finalizing ??= (async () => {
      let finalOutcome = result;
      let capture: ChangeArtifact | null = null;
      if (result.kind === "completed") {
        const controller = new AbortController();
        captureAbort = controller;
        try {
          capture = await withFileMutationQueue(
            join(ctx.cwd, ".git", "index"),
            () =>
              captureLocalChanges({
                cwd: ctx.cwd,
                baseRevision: invocation.baseRevision,
                outputDirectory: invocation.outputDirectory,
                maximumBytes: invocation.maximumBytes,
                signal: AbortSignal.any([
                  controller.signal,
                  AbortSignal.timeout(30_000),
                ]),
              }),
          );
        } catch {
          finalOutcome = {
            kind: "failed",
            summary:
              "Local change capture failed. The checkout must be retained for inspection.",
          };
        } finally {
          captureAbort = undefined;
        }
      }
      pi.appendEntry(RESULT_ENTRY, {
        version: 2,
        turn: invocation.turn,
        token: invocation.token,
        baseRevision: invocation.baseRevision,
        outcome: finalOutcome,
        capture,
      });
      emitted = true;
      ctx.abort();
    })();
    await finalizing;
  });
  pi.on("session_shutdown", () => {
    captureAbort?.abort();
  });
}
