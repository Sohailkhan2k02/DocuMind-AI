
import { tool } from "@langchain/core/tools";
import { executeTool, listTools, getToolDefinition } from "./toolRegistry.js";

export function createLangChainTool(name) {
  const definition = getToolDefinition(name);

  if (!definition) {
    throw new Error(`Cannot create adapter for unknown tool: ${name}`);
  }

  return tool(
    async (input) => {
      const outcome = await executeTool(name, input);
      return JSON.stringify(outcome);
    },
    {
      name: definition.name,
      description: definition.description,
      schema: definition.schema,
    }
  );
}

export function createAllLangChainTools() {
  return listTools().map(({ name }) => createLangChainTool(name));
}
