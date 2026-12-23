import type { TouchDesignerClient } from "../td-client/touchDesignerClient.js";
import type { TdNodeError } from "../td-client/types.js";

export interface ErrorReport {
  path: string;
  hasErrors: boolean;
  errors: TdNodeError[];
}

/**
 * True for a recorded callback/extension exception. TouchDesigner keeps these after the code
 * is fixed, until clearScriptErrors(), so one is not proof that anything is failing now.
 */
export function isScriptError(error: unknown): boolean {
  return (error as { source?: unknown } | null | undefined)?.source === "script";
}

/** Checks a node (or its whole sub-network) for errors after building. */
export async function checkErrors(
  client: TouchDesignerClient,
  path: string,
  recursive = true,
): Promise<ErrorReport> {
  const result = recursive ? await client.getNetworkErrors(path) : await client.getNodeErrors(path);
  return { path, hasErrors: result.errors.length > 0, errors: result.errors };
}
