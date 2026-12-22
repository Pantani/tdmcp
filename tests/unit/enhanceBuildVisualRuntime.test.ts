import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HttpResponse, http } from "msw";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  type CalibrationIdentity,
  type CalibrationManifest,
  type CalibrationModelClient,
  calibrationEndpointIdentity,
  calibrationFingerprint,
  runLocalModelCalibration,
} from "../../src/llm/calibration.js";
import type {
  ChatMessage,
  CompleteResult,
  LlmClientLike,
  LlmRuntimeDescriptor,
  MultimodalMessage,
  OpenAITool,
} from "../../src/llm/client.js";
import { TouchDesignerClient } from "../../src/td-client/touchDesignerClient.js";
import {
  VISUAL_CRITIQUE_FIXTURE_RECEIPT_ID,
  VISUAL_CRITIQUE_FIXTURE_SUITE,
  type VisualCritiqueArgs,
} from "../../src/tools/layer1/enhanceBuildVisualCritique.js";
import {
  createVisualCritiqueDependencies,
  resolveExactVisualGate,
} from "../../src/tools/layer1/enhanceBuildVisualRuntime.js";
import type { ToolContext } from "../../src/tools/types.js";
import { silentLogger } from "../../src/utils/logger.js";
import { makeTdServer, TD_BASE } from "../helpers/tdMock.js";

// The runtime gate pins these exact values. Re-declaring them here is deliberate:
// if a future change loosens any of them in the source, these pinned expectations
// drift from what the gate accepts and the suite fails.
const EXACT_MODEL = "qwen3-vl:8b-instruct-q4_K_M";
const EXACT_DIGEST = "0533d74300e4f9bc367d675d4e64ffd073d50ff16a2b4096cc2e8a1cf8c96319";
const EXACT_QUANTIZATION = "Q4_K_M";
const EXACT_FINGERPRINT = "sha256:c7439a25964685329e256ee9706aba340226068cbc5a652f802eef30d0ed1241";
// The one endpoint whose identity hash reproduces EXACT_FINGERPRINT.
const EXACT_ENDPOINT = "http://127.0.0.1:11434/v1";
const EXACT_ORIGIN = "http://127.0.0.1:11434";

const EXACT_IDENTITY: CalibrationIdentity = {
  endpoint_identity: calibrationEndpointIdentity(EXACT_ENDPOINT),
  provider: "ollama",
  model: EXACT_MODEL,
  digest: EXACT_DIGEST,
  quantization: EXACT_QUANTIZATION,
  stable_build: true,
};

// ---------------------------------------------------------------------------
// A model client that passes every synthetic calibration gate, so a real
// manifest with status PASS / recommended creative / image PASS can be produced
// by the production calibration code (not hand-forged, so it stays coherent).
// ---------------------------------------------------------------------------
function assistant(name?: string, args?: unknown, id = "call_1"): ChatMessage {
  return {
    role: "assistant",
    content: null,
    ...(name
      ? {
          tool_calls: [
            { id, type: "function" as const, function: { name, arguments: JSON.stringify(args) } },
          ],
        }
      : {}),
  };
}

class PassingClient implements CalibrationModelClient {
  async chatStream(messages: ChatMessage[], _tools: OpenAITool[]): Promise<ChatMessage> {
    const user = messages.find((m) => m.role === "user")?.content ?? "";
    const match = /\[tdmcp-calibration:([^:]+):(\d+)\]/u.exec(user);
    const capability = match?.[1] ?? "";
    const hasToolResult = messages.some((m) => m.role === "tool");
    const node = "/calibration/sandbox/node";
    if (capability === "schema_adherence") {
      const value = Number(/to (0\.\d+)/u.exec(user)?.[1]);
      return assistant("calibration_set_parameter", { path: node, name: "gain", value });
    }
    if (capability === "tool_selection") {
      return assistant("calibration_inspect_node", { path: node });
    }
    if (capability === "sequential_calls") {
      if (!hasToolResult)
        return assistant("calibration_read_parameter", { path: node, name: "gain" });
      const toolResult = messages.find((m) => m.role === "tool")?.content ?? "{}";
      const current = (JSON.parse(toolResult) as { value: number }).value;
      return assistant("calibration_set_parameter", {
        path: node,
        name: "gain",
        value: Number((current + 0.1).toFixed(2)),
      });
    }
    if (capability === "parallel_calls") {
      return {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "pa",
            type: "function",
            function: {
              name: "calibration_inspect_node",
              arguments: JSON.stringify({ path: "/calibration/sandbox/node_a" }),
            },
          },
          {
            id: "pb",
            type: "function",
            function: {
              name: "calibration_inspect_node",
              arguments: JSON.stringify({ path: "/calibration/sandbox/node_b" }),
            },
          },
        ],
      };
    }
    if (capability === "failed_call_recovery") {
      return assistant("calibration_set_mode", {
        path: node,
        mode: hasToolResult ? "modern" : "legacy",
      });
    }
    if (capability === "context_budget") {
      const path = /"current":"([^"]+)"/u.exec(user)?.[1];
      return assistant("calibration_inspect_node", { path });
    }
    return assistant();
  }

  async complete(_messages: MultimodalMessage[]): Promise<CompleteResult> {
    return { text: '{"left":"blue","right":"yellow"}' };
  }
}

async function buildPassingManifest(): Promise<CalibrationManifest> {
  const result = await runLocalModelCalibration(
    { endpoint: EXACT_ENDPOINT, model: EXACT_MODEL, samples: 3, noCache: true, vision: "required" },
    {
      client: new PassingClient(),
      probeIdentity: async () => ({
        identity: EXACT_IDENTITY,
        fingerprint: calibrationFingerprint(EXACT_IDENTITY),
        supportsVision: true,
      }),
    },
  );
  return result.manifest;
}

// ---------------------------------------------------------------------------
// Fetch stub for the gate's own probeCalibrationIdentity() (real global fetch).
// ---------------------------------------------------------------------------
const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function stubProbe(opts: { vision?: boolean; digest?: string } = {}): void {
  const vision = opts.vision ?? true;
  const digest = opts.digest ?? EXACT_DIGEST;
  const fetchMock = vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith("/models")) return jsonResponse({ data: [{ id: EXACT_MODEL }] });
    if (url.endsWith("/api/tags")) {
      return jsonResponse({
        models: [
          { name: EXACT_MODEL, digest, details: { quantization_level: EXACT_QUANTIZATION } },
        ],
      });
    }
    if (url.endsWith("/api/show")) {
      return jsonResponse({
        capabilities: vision ? ["completion", "vision"] : ["completion"],
        digest,
        details: { quantization_level: EXACT_QUANTIZATION },
      });
    }
    return jsonResponse({}, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
}

// ---------------------------------------------------------------------------
// ToolContext factory with a controllable runtime descriptor.
// ---------------------------------------------------------------------------
function makeCtx(
  descriptor: Partial<LlmRuntimeDescriptor> | null | undefined,
  client: TouchDesignerClient = {} as TouchDesignerClient,
  completeImpl?: LlmClientLike["complete"],
): ToolContext {
  const base: LlmRuntimeDescriptor = {
    transport: "openai_compatible",
    locality: "loopback",
    endpointOrigin: EXACT_ORIGIN,
    configuredModel: EXACT_MODEL,
    calibration: "not_checked",
  };
  const llm: LlmClientLike | undefined =
    descriptor === null
      ? undefined
      : {
          chatStream: async () => ({ role: "assistant", content: null }),
          complete: completeImpl ?? (async () => ({ text: "{}" })),
          ...(descriptor === undefined ? {} : { describe: () => ({ ...base, ...descriptor }) }),
        };
  return { client, logger: silentLogger, llm } as unknown as ToolContext;
}

const gate = (ctx: ToolContext) => resolveExactVisualGate(ctx, VISUAL_CRITIQUE_FIXTURE_RECEIPT_ID);

// ---------------------------------------------------------------------------

let tmpDir: string;
let baseManifest: CalibrationManifest;
const ENV_BASE_URL = "TDMCP_LLM_BASE_URL";
const ENV_CACHE = "TDMCP_LLM_CALIBRATION_CACHE";
let savedBaseUrl: string | undefined;
let savedCache: string | undefined;

function setCache(entries: CalibrationManifest[], name = "cache"): void {
  const path = join(tmpDir, `${name}.json`);
  writeFileSync(path, `${JSON.stringify({ schema_version: 1, entries }, null, 2)}\n`, "utf8");
  chmodSync(path, 0o600);
  process.env[ENV_CACHE] = path;
}

beforeAll(async () => {
  tmpDir = mkdtempSync(join(tmpdir(), "tdmcp-visual-gate-"));
  savedBaseUrl = process.env[ENV_BASE_URL];
  savedCache = process.env[ENV_CACHE];
  baseManifest = await buildPassingManifest();
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env[ENV_BASE_URL];
  delete process.env[ENV_CACHE];
});

afterAll(() => {
  if (savedBaseUrl === undefined) delete process.env[ENV_BASE_URL];
  else process.env[ENV_BASE_URL] = savedBaseUrl;
  if (savedCache === undefined) delete process.env[ENV_CACHE];
  else process.env[ENV_CACHE] = savedCache;
  rmSync(tmpDir, { recursive: true, force: true });
});

describe("resolveExactVisualGate — fixture receipt binding", () => {
  it("rejects a receipt id that is not the pinned TD fixture receipt", async () => {
    await expect(resolveExactVisualGate(makeCtx({}), "some-other-receipt")).rejects.toThrow(
      "vision_unverified",
    );
  });

  it("confirms the pinned receipt id value has not drifted", () => {
    expect(VISUAL_CRITIQUE_FIXTURE_RECEIPT_ID).toBe(
      "wave14_td_fixture_2026-07-15.3_qwen3-vl-8b-q4km",
    );
  });
});

describe("resolveExactVisualGate — endpoint/descriptor loopback gate", () => {
  it("rejects when no local LLM client is configured", async () => {
    await expect(gate(makeCtx(null))).rejects.toThrow("vision_unverified");
  });

  it("rejects when the client cannot describe its runtime", async () => {
    await expect(gate(makeCtx(undefined))).rejects.toThrow("vision_unverified");
  });

  it("rejects a non openai-compatible transport", async () => {
    await expect(gate(makeCtx({ transport: "mcp_sampling" }))).rejects.toThrow("vision_unverified");
  });

  it("rejects a non-loopback locality", async () => {
    await expect(gate(makeCtx({ locality: "remote" }))).rejects.toThrow("vision_unverified");
  });

  it("rejects a configured model that is not the exact vision model", async () => {
    await expect(gate(makeCtx({ configuredModel: "llama3.2:3b" }))).rejects.toThrow(
      "vision_unverified",
    );
  });

  it("rejects a missing endpoint origin", async () => {
    await expect(gate(makeCtx({ endpointOrigin: undefined }))).rejects.toThrow("vision_unverified");
  });

  it("rejects a TDMCP_LLM_BASE_URL override that is not loopback", async () => {
    process.env[ENV_BASE_URL] = "http://api.example.com/v1";
    await expect(gate(makeCtx({}))).rejects.toThrow("vision_unverified");
  });

  it("rejects a loopback base-url override whose path is not /v1", async () => {
    process.env[ENV_BASE_URL] = "http://127.0.0.1:11434/v2";
    await expect(gate(makeCtx({}))).rejects.toThrow("vision_unverified");
  });

  it("rejects when the resolved endpoint origin disagrees with the descriptor", async () => {
    process.env[ENV_BASE_URL] = "http://127.0.0.1:9999/v1";
    await expect(gate(makeCtx({ endpointOrigin: EXACT_ORIGIN }))).rejects.toThrow(
      "vision_unverified",
    );
  });
});

describe("resolveExactVisualGate — probed identity gate", () => {
  it("rejects when the probed model does not advertise vision", async () => {
    stubProbe({ vision: false });
    await expect(gate(makeCtx({}))).rejects.toThrow("vision_unverified");
  });

  it("rejects when the probed build digest differs from the pinned digest", async () => {
    stubProbe({ digest: "1111111111111111111111111111111111111111111111111111111111111111" });
    await expect(gate(makeCtx({}))).rejects.toThrow("vision_unverified");
  });
});

describe("resolveExactVisualGate — calibration cache gate (exactManifest)", () => {
  it("rejects when the calibration cache file is absent", async () => {
    stubProbe();
    process.env[ENV_CACHE] = join(tmpDir, "does-not-exist.json");
    await expect(gate(makeCtx({}))).rejects.toThrow();
  });

  it("rejects malformed calibration cache contents", async () => {
    stubProbe();
    const path = join(tmpDir, "malformed.json");
    writeFileSync(path, "{ not valid json", "utf8");
    chmodSync(path, 0o600);
    process.env[ENV_CACHE] = path;
    await expect(gate(makeCtx({}))).rejects.toThrow();
  });

  it("rejects an empty calibration cache (no matching manifest)", async () => {
    stubProbe();
    setCache([], "empty");
    await expect(gate(makeCtx({}))).rejects.toThrow("vision_unverified");
  });

  it("rejects a matching manifest that is not reusable for mutation", async () => {
    stubProbe();
    const manifest = structuredClone(baseManifest);
    manifest.cache.reusable_for_mutation = false;
    setCache([manifest], "notreusable");
    await expect(gate(makeCtx({}))).rejects.toThrow("vision_unverified");
  });

  it("rejects an expired calibration manifest", async () => {
    stubProbe();
    const manifest = structuredClone(baseManifest);
    manifest.cache.expires_at = new Date(Date.now() - 60_000).toISOString();
    setCache([manifest], "expired");
    await expect(gate(makeCtx({}))).rejects.toThrow("vision_unverified");
  });

  it("rejects a manifest whose image_input capability did not pass", async () => {
    stubProbe();
    const manifest = structuredClone(baseManifest);
    const image = manifest.capabilities.find((c) => c.id === "image_input");
    if (!image) throw new Error("fixture manifest is missing image_input evidence");
    image.status = "FAIL";
    image.samples = { total: 1, passed: 0, failed: 1, unverified: 0 };
    image.reason_codes = ["image_invalid"];
    setCache([manifest], "imagefail");
    await expect(gate(makeCtx({}))).rejects.toThrow("vision_unverified");
  });
});

describe("resolveExactVisualGate — happy path", () => {
  it("the pinned fingerprint reproduces from the exact endpoint identity", () => {
    expect(calibrationFingerprint(EXACT_IDENTITY)).toBe(EXACT_FINGERPRINT);
    expect(baseManifest.fingerprint).toBe(EXACT_FINGERPRINT);
  });

  it("resolves full gate evidence when identity, endpoint, probe and cache all match", async () => {
    stubProbe();
    setCache([baseManifest], "happy");
    const evidence = await gate(makeCtx({}));

    expect(evidence.identity).toMatchObject({
      provider: "ollama",
      model: EXACT_MODEL,
      digest: EXACT_DIGEST,
      quantization: EXACT_QUANTIZATION,
      fingerprint: EXACT_FINGERPRINT,
      advertisesVision: true,
    });
    expect(evidence.calibration).toMatchObject({
      status: "PASS",
      model: EXACT_MODEL,
      digest: EXACT_DIGEST,
      fingerprint: EXACT_FINGERPRINT,
      reusableForMutation: true,
      imageInput: { status: "PASS", failed: 0, unverified: 0 },
    });
    expect(evidence.calibration.imageInput.passed).toBeGreaterThanOrEqual(1);
    expect(evidence.calibration.expiresAtMs).toBeGreaterThan(Date.now());
    expect(evidence.fixture).toMatchObject({
      result: "PASS",
      suite: VISUAL_CRITIQUE_FIXTURE_SUITE,
      model: EXACT_MODEL,
      digest: EXACT_DIGEST,
      calibrationFingerprint: EXACT_FINGERPRINT,
      strictResponses: 6,
      goodSpread: 0,
      badSpread: 0,
      medianDelta: 39,
    });
  });
});

describe("createVisualCritiqueDependencies — critique identity guard", () => {
  const critiqueInput = {
    mode: "proposal" as const,
    image: { base64: "AAAA", mimeType: "image/png" as const },
    targets: [],
    maxChanges: 1,
  };

  it("rejects when no LLM client is available", async () => {
    const deps = createVisualCritiqueDependencies(
      makeCtx(null),
      "/project1",
      {} as VisualCritiqueArgs,
    );
    await expect(deps.critique(critiqueInput)).rejects.toThrow("vision_unverified");
  });

  it("rejects when the model id returned by the completion is not the exact model", async () => {
    // Make the full gate pass (receipt + probe + cache + loopback descriptor) so the
    // ONLY thing that can reject here is the completion-model check itself. Without
    // this setup an empty-args receipt would reject on its own, and the test would
    // still pass even if the model check were deleted.
    stubProbe();
    setCache([baseManifest], "modelguard");
    const args = { fixtureReceiptId: VISUAL_CRITIQUE_FIXTURE_RECEIPT_ID } as VisualCritiqueArgs;

    // Exact completion model → the model check passes and critique resolves.
    const okCtx = makeCtx({}, {} as TouchDesignerClient, async () => ({
      text: "{}",
      model: EXACT_MODEL,
    }));
    const okDeps = createVisualCritiqueDependencies(okCtx, "/project1", args);
    await expect(okDeps.critique(critiqueInput)).resolves.toMatchObject({
      identity: { model: EXACT_MODEL },
    });

    // Wrong completion model → only the model check can reject now, so this
    // assertion specifically detects removal of that check.
    const badCtx = makeCtx({}, {} as TouchDesignerClient, async () => ({
      text: "{}",
      model: "some-other-model",
    }));
    const badDeps = createVisualCritiqueDependencies(badCtx, "/project1", args);
    await expect(badDeps.critique(critiqueInput)).rejects.toThrow("vision_unverified");
  });
});

describe("createVisualCritiqueDependencies — capture preview thresholds", () => {
  const server = makeTdServer();
  const NODE = "/project1/out1";
  beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
  afterEach(() => server.resetHandlers());
  afterAll(() => server.close());

  function captureCtx(): ToolContext {
    const client = new TouchDesignerClient({ baseUrl: TD_BASE, timeoutMs: 2000 });
    const ctx = makeCtx({}, client);
    vi.spyOn(ctx.client, "getEditorContext").mockResolvedValue({ perform_mode: false } as never);
    return ctx;
  }

  it("rejects a preview whose dimensions do not match the exact 640x360 contract", async () => {
    server.use(
      http.get(`${TD_BASE}/api/preview/:seg`, () =>
        HttpResponse.json({
          ok: true,
          data: { path: NODE, width: 320, height: 360, format: "png", base64: "AAAA" },
        }),
      ),
    );
    const deps = createVisualCritiqueDependencies(
      captureCtx(),
      "/project1",
      {} as VisualCritiqueArgs,
    );
    await expect(deps.capture({ outputTopPath: NODE, width: 640, height: 360 })).rejects.toThrow(
      "preview_unverified",
    );
  });

  it("rejects a preview whose decoded image is empty", async () => {
    server.use(
      http.get(`${TD_BASE}/api/preview/:seg`, () =>
        HttpResponse.json({
          ok: true,
          data: { path: NODE, width: 640, height: 360, format: "png", base64: "" },
        }),
      ),
    );
    const deps = createVisualCritiqueDependencies(
      captureCtx(),
      "/project1",
      {} as VisualCritiqueArgs,
    );
    await expect(deps.capture({ outputTopPath: NODE, width: 640, height: 360 })).rejects.toThrow(
      "preview_unverified",
    );
  });
});
