import { spawnSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { getNodeStateRuntimeImpl } from "../../src/tools/layer3/getNodeStateRuntime.js";
import { buildOptimizeScript } from "../../src/tools/layer3/optimizePerformance.js";
import type { ToolContext } from "../../src/tools/types.js";
import { silentLogger } from "../../src/utils/logger.js";

/** Runs an embedded TouchDesigner script against fake operators and parses its report. */
function runScript(prelude: string, script: string) {
  const run = spawnSync("python3", ["-c", `${prelude}\n${script}`], { encoding: "utf8" });
  expect(run.stderr).toBe("");
  return JSON.parse(run.stdout.trim().split("\n").at(-1) ?? "");
}

const FAKES = `
from types import SimpleNamespace as NS
absTime = NS(frame=1000)
def top(path, frame, cpu, gpu):
    par = NS(resolutionw=NS(val=0), resolutionh=NS(val=0), outputresolution=NS(val=""))
    return NS(path=path, OPType="blurTOP", type="blur", family="TOP", width=1920, height=1080,
              cookAbsFrame=frame, cpuCookTime=cpu, gpuCookTime=gpu, cookTime=cpu, totalCooks=7,
              par=par, errors=lambda recurse=False: "", warnings=lambda recurse=False: "")
`;

describe("embedded cook-metric scripts", () => {
  it("optimize_performance shrinks a GPU-heavy TOP but not one that stopped cooking", () => {
    const report = runScript(
      `${FAKES}
_nodes = [top("/p/gpu", 999, 0.5, 6.0), top("/p/idle", 3, 50.0, 50.0)]
op = lambda path: NS(findChildren=lambda: _nodes)`,
      buildOptimizeScript({ path: "/p", threshold: 2, apply: true, scale: 0.5 }),
    );
    expect(report.fatal).toBeUndefined();
    expect(report.slow).toEqual([{ path: "/p/gpu", type: "blurTOP", cook_ms: 6.5 }]);
    expect(report.optimized).toEqual([{ path: "/p/gpu", from: [1920, 1080], to: [960, 540] }]);
  });

  it("get_node_state_runtime reports milliseconds unchanged and totalCooks", async () => {
    const executePythonScript = vi.fn(async (_script: string) => ({ stdout: "{}" }));
    const ctx = { client: { executePythonScript }, logger: silentLogger };
    await getNodeStateRuntimeImpl(
      ctx as unknown as ToolContext,
      {
        path: "/p/a",
        include_info_chop: false,
      } as Parameters<typeof getNodeStateRuntimeImpl>[1],
    );
    const script = executePythonScript.mock.calls[0]?.[0] ?? "";
    const report = runScript(`${FAKES}\nop = lambda path: top(path, 999, 1.25, 0.0)`, script);
    expect(report).toMatchObject({ cook_time_ms: 1.25, cook_count: 7, last_cook_frame: 999 });
  });
});
