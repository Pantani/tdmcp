import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { TouchDesignerClient } from "../../src/td-client/touchDesignerClient.js";
import { TdApiError, TdTimeoutError } from "../../src/td-client/types.js";
import { applyControlPanel } from "../../src/tools/layer2/createControlPanel.js";
import { applyPositions, placeInGrid } from "../../src/tools/layout.js";
import type { ToolContext } from "../../src/tools/types.js";
import { silentLogger } from "../../src/utils/logger.js";
import { TD_BASE } from "../helpers/tdMock.js";

const PANEL_URL = `${TD_BASE}/api/nodes/:seg/control_panel`;
const LAYOUT_URL = `${TD_BASE}/api/layout`;
const REPORT = {
  comp: "/project1/sys",
  page: "Controls",
  created: [{ control: "Blur", name: "Blur", type: "float", pars: ["Blur"], value: 4 }],
  bound: [{ control: "Blur", target: "/project1/sys/blur1.size" }],
  warnings: [],
};
const CONTROLS = [{ name: "Blur", type: "float" as const, bind_to: ["/project1/sys/blur1.size"] }];

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const client = () =>
  new TouchDesignerClient({ baseUrl: TD_BASE, timeoutMs: 300, logger: silentLogger });
const panel = () =>
  applyControlPanel({ client: client() } as ToolContext, "/project1/sys", "Controls", CONTROLS);

const ok = (data: unknown) => HttpResponse.json({ ok: true, data });
const fail = (message: string, status = 400) =>
  HttpResponse.json({ ok: false, error: { code: "bridge_error", message } }, { status });

/** Records exec scripts, so a test can assert the fallback ran or did not. */
function captureExec(stdout = "") {
  const scripts: string[] = [];
  server.use(
    http.post(`${TD_BASE}/api/exec`, async ({ request }) => {
      scripts.push(((await request.json()) as { script: string }).script);
      return ok({ result: null, stdout });
    }),
  );
  return scripts;
}

describe("applyControlPanel", () => {
  it("posts the specs to the first-class route without exec", async () => {
    const scripts = captureExec();
    let body: unknown;
    server.use(
      http.post(PANEL_URL, async ({ request }) => {
        body = await request.json();
        return ok(REPORT);
      }),
    );
    await expect(panel()).resolves.toEqual(REPORT);
    expect(body).toEqual({ page: "Controls", controls: CONTROLS });
    expect(scripts).toEqual([]);
  });

  it.each([
    ["404", () => fail("Not found", 404)],
    ["unsupported route", () => fail("Unsupported POST /api/nodes/project1/sys/control_panel")],
  ])("falls back to the script on an older bridge (%s)", async (_label, respond) => {
    const scripts = captureExec(JSON.stringify(REPORT));
    server.use(http.post(PANEL_URL, respond));
    await expect(panel()).resolves.toEqual(REPORT);
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).toContain("appendCustomPage");
  });

  it("surfaces a current bridge's rejection instead of retrying through exec", async () => {
    const scripts = captureExec();
    server.use(http.post(PANEL_URL, () => fail("control_panel: 'controls' must be a list")));
    await expect(panel()).rejects.toBeInstanceOf(TdApiError);
    expect(scripts).toEqual([]);
  });

  it("reports a timeout as TdTimeoutError", async () => {
    server.use(http.post(PANEL_URL, () => new Promise<never>(() => undefined)));
    await expect(panel()).rejects.toBeInstanceOf(TdTimeoutError);
  });
});

describe("node placement", () => {
  it("sends positions and the auto-grid request to the first-class route", async () => {
    const scripts = captureExec();
    const bodies: unknown[] = [];
    server.use(
      http.post(LAYOUT_URL, async ({ request }) => {
        bodies.push(await request.json());
        return ok({ moved: ["/a"], missing: [] });
      }),
    );
    await applyPositions(client(), { "/a": [200, -140] });
    await placeInGrid(client(), "/", "/a");
    expect(bodies).toEqual([
      { positions: { "/a": [200, -140] }, include_docked: true },
      { positions: { "/a": "auto" }, include_docked: false },
    ]);
    expect(scripts).toEqual([]);
  });

  it("falls back to the scripts on an older bridge", async () => {
    const scripts = captureExec();
    server.use(http.post(LAYOUT_URL, () => fail("Unsupported POST /api/layout")));
    await applyPositions(client(), { "/a": [200, -140] });
    await placeInGrid(client(), "/", "/a");
    expect(scripts[0]).toContain("_pos = ");
    expect(scripts[1]).toContain("_parent = op(");
  });
});
