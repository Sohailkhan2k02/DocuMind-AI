
import { z } from "zod";

const registry = new Map();

export function registerTool({
  name,
  description,
  schema,
  execute,
  timeoutMs = 15000,
  maxOutputChars = 12000,
}) {
  if (!/^[a-z][a-z0-9_]{0,63}$/.test(name)) {
    throw new Error(`Invalid tool name: ${name}`);
  }

  if (registry.has(name)) {
    throw new Error(`Tool already registered: ${name}`);
  }

  if (!schema || typeof schema.safeParse !== "function") {
    throw new Error(`Tool ${name} requires a Zod schema.`);
  }

  if (typeof execute !== "function") {
    throw new Error(`Tool ${name} requires an execute function.`);
  }

  registry.set(name, {
    name,
    description,
    schema,
    execute,
    timeoutMs,
    maxOutputChars,
  });
}

export function getToolDefinition(name) {
  return registry.get(name);
}

export function listTools() {
  return [...registry.values()].map(
    ({ name, description, timeoutMs }) => ({
      name,
      description,
      timeoutMs,
    })
  );
}

export async function executeTool(name, input) {
  const definition = registry.get(name);

  if (!definition) {
    return {
      ok: false,
      error: {
        code: "UNKNOWN_TOOL",
        message: "This tool is not registered.",
      },
    };
  }

  const validation = definition.schema.safeParse(input);

  if (!validation.success) {
    return {
      ok: false,
      error: {
        code: "INVALID_TOOL_INPUT",
        message: "The tool input is invalid.",
        details: validation.error.issues.map((issue) => ({
          path: issue.path,
          message: issue.message,
        })),
      },
    };
  }

  let timeout;

  try {
    const execution = Promise.resolve().then(() =>
      definition.execute(validation.data)
    );

    const timeoutPromise = new Promise((_, reject) => {
      timeout = setTimeout(() => {
        reject(new Error("TOOL_TIMEOUT"));
      }, definition.timeoutMs);
    });

    const result = await Promise.race([
      execution,
      timeoutPromise,
    ]);

    const serialized =
      typeof result === "string"
        ? result
        : JSON.stringify(result ?? null);

    return {
      ok: true,
      result: serialized.slice(0, definition.maxOutputChars),
      truncated: serialized.length > definition.maxOutputChars,
    };
  } catch (error) {
    const timedOut = error?.message === "TOOL_TIMEOUT";

    console.error(`Tool execution failed: ${name}`, {
      code: timedOut ? "TOOL_TIMEOUT" : "TOOL_EXECUTION_FAILED",
    });

    return {
      ok: false,
      error: {
        code: timedOut ? "TOOL_TIMEOUT" : "TOOL_EXECUTION_FAILED",
        message: timedOut
          ? "The tool exceeded its execution time limit."
          : "The tool could not complete the request.",
      },
    };
  } finally {
    clearTimeout(timeout);
  }
}
