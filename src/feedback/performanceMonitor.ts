import type { TouchDesignerClient } from "../td-client/touchDesignerClient.js";

export interface CookNode {
  path: string;
  /** CPU + GPU duration of the last cook, in milliseconds. */
  cook_time_ms: number;
  cpu_cook_time_ms?: number;
  gpu_cook_time_ms?: number;
  cook_count?: number;
  frames_since_cook?: number;
  /** True when the node is not cooking now, so its last cook time costs nothing. */
  stale?: boolean;
}

/** Orders cooking nodes slowest-first, then the stale ones. */
export function compareCookCost(a: CookNode, b: CookNode): number {
  return Number(a.stale ?? false) - Number(b.stale ?? false) || b.cook_time_ms - a.cook_time_ms;
}

export interface PerformanceReport {
  path: string;
  targetFps: number;
  frameBudgetMs: number;
  totalCookMs: number;
  staleCount: number;
  nodes: CookNode[];
  warnings: string[];
}

/**
 * Reports cook times against the frame budget implied by `targetFps`. `recursive`
 * measures every descendant (so cook time inside generated containers is counted, not
 * just the root's direct children). Nodes are returned slowest-first, with nodes that are
 * no longer cooking (`stale`) last and left out of the total and the warnings.
 */
export async function checkPerformance(
  client: TouchDesignerClient,
  path: string,
  targetFps = 60,
  recursive = true,
): Promise<PerformanceReport> {
  const perf = await client.getNetworkPerformance(path, recursive);
  const frameBudgetMs = 1000 / targetFps;
  const warnings: string[] = [];

  const active = perf.nodes.filter((node) => !node.stale);

  for (const node of active) {
    if (node.cook_time_ms > frameBudgetMs) {
      warnings.push(
        `${node.path} cooks in ${node.cook_time_ms.toFixed(2)}ms, exceeding the ${frameBudgetMs.toFixed(2)}ms budget at ${targetFps}fps.`,
      );
    }
  }

  const totalCookMs =
    perf.total_cook_time_ms ?? active.reduce((sum, node) => sum + node.cook_time_ms, 0);
  if (totalCookMs > frameBudgetMs) {
    warnings.push(
      `Total cook time ${totalCookMs.toFixed(2)}ms exceeds the ${frameBudgetMs.toFixed(2)}ms budget at ${targetFps}fps.`,
    );
  }

  // Surface the slowest nodes first so the real bottlenecks are obvious.
  const nodes = [...perf.nodes].sort(compareCookCost);
  const staleCount = perf.nodes.length - active.length;
  return { path, targetFps, frameBudgetMs, totalCookMs, staleCount, nodes, warnings };
}
