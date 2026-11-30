
import AgentRunEvent from "../models/AgentRunEvent.js";
import { BaseCallbackHandler } from "@langchain/core/callbacks/base";

const MAX_TEXT_LENGTH = 4000;
const MAX_ARRAY_ITEMS = 20;
const MAX_OBJECT_KEYS = 40;

const SENSITIVE_KEY =
  /api.?key|authorization|password|secret|token|credential|cookie/i;

function sanitize(value, depth = 0) {
  if (value == null) return value;

  if (typeof value === "string") {
    return value.length > MAX_TEXT_LENGTH
      ? `${value.slice(0, MAX_TEXT_LENGTH)}… [truncated]`
      : value;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }

  if (depth >= 5) {
    return "[maximum depth reached]";
  }

  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_ARRAY_ITEMS)
      .map((item) => sanitize(item, depth + 1));
  }

  if (typeof value === "object") {
    const result = {};

    for (
      const [key, item] of Object.entries(value).slice(
        0,
        MAX_OBJECT_KEYS
      )
    ) {
      result[key] = SENSITIVE_KEY.test(key)
        ? "[REDACTED]"
        : sanitize(item, depth + 1);
    }

    return result;
  }

  return String(value);
}

export async function recordAgentRunEvent({
  runId,
  sequence,
  eventType,
  name,
  status = null,
  input = null,
  output = null,
  durationMs = null,
  tokenUsage = {},
  error = null,
  startedAt = null,
  completedAt = null,
}) {
  return AgentRunEvent.create({
    runId,
    sequence,
    eventType,
    name,
    status,
    input: sanitize(input),
    output: sanitize(output),
    durationMs,
    tokenUsage: {
    input: tokenUsage.input ?? tokenUsage.inputTokens ?? null,
    output: tokenUsage.output ?? tokenUsage.outputTokens ?? null,
    total: tokenUsage.total ?? tokenUsage.totalTokens ?? null,
    },
    error: error
      ? {
          code: error.code ?? null,
          message: sanitize(error.message ?? "Execution failed"),
        }
      : undefined,
    startedAt,
    completedAt,
  });
}


export class AgentRunTraceHandler extends BaseCallbackHandler {
  constructor({ runId, nextSequence }) {
    super();
    this.name = "AgentRunTraceHandler";
    this.runId = runId;
    this.names = new Map();
    this.nextSequence = nextSequence;
    this.startedAt = new Map();
  }

  async write(event) {
    try {
      await recordAgentRunEvent({
        runId: this.runId,
        sequence: this.nextSequence(),
        ...event,
      });
    } catch (error) {
      // Tracing must not interrupt the agent's actual execution.
      console.error("[AGENT TRACE ERROR]", error.message);
    }
  }

  rememberStart(runId) {
    this.startedAt.set(runId, Date.now());
  }

  getDuration(runId) {
    const start = this.startedAt.get(runId);
    this.startedAt.delete(runId);

    return start == null ? null : Date.now() - start;
  }

  async handleChainStart(chain, inputs, runId, parentRunId) {
    // Ignore the root graph callback: the route records graph_start.
    if (!parentRunId) return;

    this.rememberStart(runId);
    this.names.set(
  runId,
  chain.name ?? chain.id?.at(-1) ?? "chain"
);

    await this.write({
      eventType: "node_start",
      name: chain.name ?? chain.id?.at(-1) ?? "chain",
      status: "running",
      input: inputs,
      startedAt: new Date(),
    });
  }

  async handleChainEnd(outputs, runId, parentRunId) {
    if (!parentRunId) return;

    await this.write({
      eventType: "node_end",
      name: this.names.get(runId) ?? "chain",
      status: "succeeded",
      output: outputs,
      durationMs: this.getDuration(runId),
      completedAt: new Date(),
    });
  }

  async handleChainError(error, runId, parentRunId) {
    if (!parentRunId) return;

    await this.write({
      eventType: "error",
      name: this.names.get(runId) ?? "chain",
      status: "failed",
      durationMs: this.getDuration(runId),
      error: {
        code: error.code ?? error.name,
        message: error.message,
      },
      completedAt: new Date(),
    });
  }

  async handleToolStart(tool, input, runId) {
    this.rememberStart(runId);
    this.names.set(runId, tool.name ?? "tool");

    await this.write({
      eventType: "tool_start",
      name: tool.name ?? "tool",
      status: "running",
      input,
      startedAt: new Date(),
    });
  }

  async handleToolEnd(output, runId) {
    await this.write({
      eventType: "tool_end",
      name: this.names.get(runId) ?? "tool",
      status: "succeeded",
      output,
      durationMs: this.getDuration(runId),
      completedAt: new Date(),
    });
  }

  async handleToolError(error, runId) {
    await this.write({
      eventType: "error",
      name: this.names.get(runId) ?? "tool",
      status: "failed",
      durationMs: this.getDuration(runId),
      error: {
        code: error.code ?? error.name,
        message: error.message,
      },
      completedAt: new Date(),
    });
  }

  async handleLLMStart(_llm, _prompts, runId) {
    this.rememberStart(runId);
  }

  async handleLLMEnd(output, runId) {
  const generation = output.generations?.[0]?.[0];
  const message = generation?.message;

  const usage =
    message?.usage_metadata ??
    message?.response_metadata?.tokenUsage ??
    message?.response_metadata?.usage ??
    output.llmOutput?.tokenUsage ??
    output.llmOutput?.usage ??
    generation?.generationInfo?.usage ??
    {};

  const inputTokens =
    usage.input_tokens ??
    usage.prompt_tokens ??
    usage.inputTokens ??
    usage.promptTokens ??
    null;

  const outputTokens =
    usage.output_tokens ??
    usage.completion_tokens ??
    usage.outputTokens ??
    usage.completionTokens ??
    null;

  const totalTokens =
    usage.total_tokens ??
    usage.totalTokens ??
    (inputTokens != null && outputTokens != null
      ? inputTokens + outputTokens
      : null);

  await this.write({
    eventType: "model_usage",
    name: "llm",
    status: "succeeded",
    durationMs: this.getDuration(runId),
    tokenUsage: {
      input: inputTokens,
      output: outputTokens,
      total: totalTokens,
    },
    completedAt: new Date(),
  });
}

  async handleLLMError(error, runId) {
    await this.write({
      eventType: "error",
      name: "llm",
      status: "failed",
      durationMs: this.getDuration(runId),
      error: {
        code: error.code ?? error.name,
        message: error.message,
      },
      completedAt: new Date(),
    });
  }
}

