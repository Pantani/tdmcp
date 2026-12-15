import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";

export const TD_BASE = "http://127.0.0.1:9980";

const ok = (data: unknown) => HttpResponse.json({ ok: true, data });

function resolvedInteraction(kind: "delete_node" | "save_overwrite", requestId = "test-ticket") {
  const choice = kind === "delete_node" ? "Delete" : "Overwrite";
  return {
    request_id: requestId,
    kind,
    state: "resolved",
    choices: kind === "delete_node" ? ["Delete", "Bypass", "Keep"] : ["Overwrite", "Keep"],
    created_at: 1,
    expires_at: 31,
    consumed: false,
    result: { choice, reason: "user_choice", at: 2 },
  };
}

/**
 * Default 404 for the v0.6.0 first-class endpoints (connect/disconnect, param-mode,
 * DAT-text, logs). The rewired tools try these FIRST and, on a 404 (→ TdApiError),
 * fall back to the legacy `/api/exec` path that the existing tests already mock.
 * Returning 404 here keeps every legacy test exercising its original exec path with
 * no per-test changes; tests that want to assert the endpoint path override these.
 */
const notFound = () =>
  HttpResponse.json(
    { ok: false, error: { message: "endpoint not supported (older bridge)" } },
    { status: 404 },
  );

function seg(params: { seg?: string | readonly string[] }): string {
  const raw = params.seg;
  if (raw === undefined) return "";
  return decodeURIComponent(Array.isArray(raw) ? (raw[0] ?? "") : String(raw));
}

/**
 * v0.6.0+ first-class endpoints — default to 404 so the rewired tools fall back to
 * the legacy /api/exec path (which the existing tests mock). Tests asserting the
 * endpoint path override these per-test. Exported so a mock of a CURRENT bridge
 * (`execOffBridge.ts`) can drop them.
 */
export const olderBridgeNotFoundHandlers = [
  http.get(`${TD_BASE}/api/nodes/:seg/params`, notFound),
  http.patch(`${TD_BASE}/api/nodes/:seg/params/:param/mode`, notFound),
  http.get(`${TD_BASE}/api/nodes/:seg/text`, notFound),
  http.put(`${TD_BASE}/api/nodes/:seg/text`, notFound),
  http.post(`${TD_BASE}/api/connect`, notFound),
  http.post(`${TD_BASE}/api/layout`, notFound),
  http.post(`${TD_BASE}/api/disconnect`, notFound),
  http.get(`${TD_BASE}/api/logs`, notFound),
  http.post(`${TD_BASE}/api/transport`, notFound),
  // capturePreview's guard reads this section and treats a state it can't read as a
  // refusal, so default to "not performing" rather than making every preview test mock it.
  http.get(`${TD_BASE}/api/system`, ({ request }) =>
    new URL(request.url).searchParams.get("include") === "storedPerformMode"
      ? ok({ storedPerformMode: false })
      : notFound(),
  ),
  http.get(`${TD_BASE}/api/projects/:seg/analysis`, notFound),
  http.post(`${TD_BASE}/api/project/load`, notFound),
  http.get(`${TD_BASE}/api/nodes/:seg/custom_params`, notFound),
  http.post(`${TD_BASE}/api/param_modes/batch`, notFound),
  // Roadmap Wave 2 first-class endpoints — same 404-then-fallback default.
  http.post(`${TD_BASE}/api/nodes/:seg/save`, notFound),
  http.post(`${TD_BASE}/api/nodes/:seg/control_panel`, notFound),
  http.post(`${TD_BASE}/api/duplicate`, notFound),
  http.get(`${TD_BASE}/api/optypes`, notFound),
  http.get(`${TD_BASE}/api/nodes/search`, notFound),
  http.post(`${TD_BASE}/api/params/search`, notFound),
  http.post(`${TD_BASE}/api/code/search`, notFound),
  http.post(`${TD_BASE}/api/params/watch`, notFound),
  http.delete(`${TD_BASE}/api/params/watch`, notFound),
  http.get(`${TD_BASE}/api/params/watch`, notFound),
];

/** Default happy-path handlers mirroring the TD bridge REST contract. */
export const tdHandlers = [
  http.get(`${TD_BASE}/api/info`, () =>
    ok({
      td_version: "2023.12000",
      python_version: "3.11.1",
      bridge_version: "0.3.0",
      build: "2023.12000",
    }),
  ),

  http.post(`${TD_BASE}/api/nodes`, async ({ request }) => {
    const body = (await request.json()) as {
      parent_path: string;
      type: string;
      name?: string;
      node_x?: number;
      node_y?: number;
      placement?: string;
    };
    // The real bridge allocates a free cell and reports it back for placement: "auto".
    const autoCell = body.placement === "auto" ? 0 : undefined;
    const name = body.name ?? `${body.type.replace(/[^a-zA-Z0-9]/g, "").toLowerCase()}1`;
    return ok({
      path: `${body.parent_path}/${name}`,
      type: body.type,
      name,
      nodeX: body.node_x ?? autoCell,
      nodeY: body.node_y ?? autoCell,
    });
  }),

  http.post(`${TD_BASE}/api/interactions`, async ({ request }) => {
    const body = (await request.json()) as { kind: "delete_node" | "save_overwrite" };
    return ok(resolvedInteraction(body.kind));
  }),
  http.get(`${TD_BASE}/api/interactions/:id`, ({ params }) =>
    ok(resolvedInteraction("delete_node", String(params.id))),
  ),
  http.post(`${TD_BASE}/api/interactions/:id/cancel`, ({ params }) =>
    ok({
      ...resolvedInteraction("delete_node", String(params.id)),
      state: "cancelled",
      result: { choice: "Keep", reason: "client_cancelled", at: 2 },
    }),
  ),

  http.get(`${TD_BASE}/api/nodes`, ({ request }) => {
    const parent = new URL(request.url).searchParams.get("parent") ?? "/project1";
    return ok({
      nodes: [
        { path: `${parent}/noise1`, type: "noiseTOP", name: "noise1" },
        { path: `${parent}/null1`, type: "nullTOP", name: "null1" },
      ],
    });
  }),

  http.get(`${TD_BASE}/api/nodes/:seg/errors`, ({ params }) =>
    ok({ errors: [], _path: seg(params) }),
  ),

  ...olderBridgeNotFoundHandlers,

  http.post(`${TD_BASE}/api/nodes/:seg/method`, () => ok({ result: "ok" })),

  http.get(`${TD_BASE}/api/nodes/:seg`, ({ params }) =>
    ok({
      path: seg(params),
      type: "noiseTOP",
      name: "noise1",
      parameters: { period: 1, amplitude: 1 },
      inputs: [],
      outputs: [],
    }),
  ),

  http.patch(`${TD_BASE}/api/nodes/:seg`, async ({ params, request }) => {
    const body = (await request.json()) as { parameters: Record<string, unknown> };
    return ok({
      path: seg(params),
      type: "noiseTOP",
      name: "noise1",
      parameters: body.parameters,
    });
  }),

  http.delete(`${TD_BASE}/api/nodes/:seg`, ({ params, request }) => {
    const mode = new URL(request.url).searchParams.get("mode") ?? "delete";
    const path = seg(params);
    const policy = new URL(request.url).searchParams.get("confirmation_policy") ?? "native";
    if (mode === "bypass") {
      return ok({
        bypassed: path,
        mode: "bypass",
        decision: "Bypass",
        original_path: path,
        final_path: path,
        action_applied: "bypass",
        applied: true,
        confirmation_policy: policy === "explicit_mode" ? "explicit_mode" : "native",
      });
    }
    return ok({
      deleted: path,
      mode: "delete",
      decision: "Delete",
      original_path: path,
      final_path: null,
      action_applied: "delete",
      applied: true,
      confirmation_policy: policy === "yolo" ? "yolo" : "native",
    });
  }),

  http.post(`${TD_BASE}/api/exec`, () => ok({ result: null, stdout: "" })),

  http.get(`${TD_BASE}/api/preview/:seg`, ({ params, request }) => {
    const url = new URL(request.url);
    const gridParam = url.searchParams.get("sample_grid");
    if (gridParam) {
      const n = Number(gridParam);
      const row = Array.from({ length: n }, () => [0.5, 0.25, 0.75, 1]);
      return ok({
        path: seg(params),
        width: 128,
        height: 72,
        grid: n,
        samples: Array.from({ length: n }, () => row.map((c) => [...c])),
        stats: {
          r: { min: 0.5, max: 0.5, mean: 0.5 },
          g: { min: 0.25, max: 0.25, mean: 0.25 },
          b: { min: 0.75, max: 0.75, mean: 0.75 },
          a: { min: 1, max: 1, mean: 1 },
        },
      });
    }
    return ok({
      path: seg(params),
      width: Number(url.searchParams.get("width") ?? 640),
      height: Number(url.searchParams.get("height") ?? 360),
      format: "png",
      base64:
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    });
  }),

  http.post(`${TD_BASE}/api/preview/:seg`, async ({ params, request }) => {
    const body = (await request.json()) as {
      delay_frames?: number;
      sample_grid?: number;
      width?: number;
      height?: number;
    };
    if (body.delay_frames) {
      return ok({
        status: "capturing",
        job_id: "job-1",
        delay_frames: body.delay_frames,
        wait_ms: 100,
        requested_width: body.width ?? 640,
        requested_height: body.height ?? 360,
      });
    }
    return ok({
      path: seg(params),
      width: 320,
      height: 180,
      format: "png",
      base64:
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    });
  }),

  http.get(`${TD_BASE}/api/preview_job/:seg`, ({ params }) =>
    ok({
      status: "ready",
      job_id: seg(params),
      requested_width: 320,
      requested_height: 180,
      preview: {
        path: "/project1/out1",
        width: 320,
        height: 180,
        format: "png",
        base64:
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      },
    }),
  ),

  http.post(`${TD_BASE}/api/editor/focus`, async ({ request }) => {
    const body = (await request.json()) as {
      paths: string[];
      animate?: boolean;
      action?: string;
      framing?: string;
    };
    return ok({
      operation_id: "mock_focus_operation",
      status: "applied",
      action: body.action ?? "view",
      requested_paths: body.paths,
      resolved_paths: body.paths,
      missing_paths: [],
      focused: body.paths,
      pane: "pane1",
      pane_strategy: "owner_active",
      animate: body.animate ?? true,
      framing: {
        requested: body.framing ?? "auto",
        applied: "selection",
        animation: body.animate === false ? "instant" : "none",
      },
      previous: null,
      final: {
        owner: "/project1",
        current: body.paths[0] ?? null,
        selected: body.paths,
        viewport: { x: 0, y: 0, zoom: 1 },
      },
      suppression_reason: null,
      warnings: [],
      undo_label: null,
    });
  }),

  http.post(`${TD_BASE}/api/batch`, async ({ request }) => {
    const body = (await request.json()) as { operations: Array<{ action: string }> };
    return ok({ results: body.operations.map((op) => ({ action: op.action, ok: true })) });
  }),

  http.get(`${TD_BASE}/api/network/:seg/errors`, () => ok({ errors: [] })),
  http.get(`${TD_BASE}/api/network/:seg/topology`, ({ params }) =>
    ok({
      nodes: [{ path: `${seg(params)}/noise1`, type: "noiseTOP", name: "noise1" }],
      connections: [],
    }),
  ),
  http.get(`${TD_BASE}/api/network/:seg/performance`, () =>
    ok({ nodes: [{ path: "/project1/noise1", cook_time_ms: 0.5 }], total_cook_time_ms: 0.5 }),
  ),
];

export function makeTdServer() {
  return setupServer(...tdHandlers);
}

/** A handler that simulates TD being offline (network failure) for `/api/info`. */
export const offlineInfoHandler = http.get(`${TD_BASE}/api/info`, () => HttpResponse.error());
