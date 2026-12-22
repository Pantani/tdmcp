import { existsSync, lstatSync, readFileSync } from "node:fs";
import { isIP } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

const LLM_TIER_VALUES = ["standard", "safe", "creative"] as const;

export type LlmTier = (typeof LLM_TIER_VALUES)[number];

export const DEFAULT_LLM_TIER: LlmTier = "standard";
export const DEFAULT_TELEGRAM_LLM_TIER: LlmTier = "safe";
export const DEFAULT_LLM_MAX_STEPS = 8;
export const DEFAULT_LLM_TEMPERATURE = 0.4;
export const DEFAULT_LLM_CALIBRATION_MODE = "recommend" as const;
export const DEFAULT_LLM_CALIBRATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_LLM_MAX_STEPS = 32;
const MAX_LLM_TEMPERATURE = 2;

function sanitizeLlmTier(value: unknown): LlmTier | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") return DEFAULT_LLM_TIER;
  const normalized = value.trim().toLowerCase();
  return LLM_TIER_VALUES.includes(normalized as LlmTier)
    ? (normalized as LlmTier)
    : DEFAULT_LLM_TIER;
}

function sanitizeBoundedNumber(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
  integer: boolean,
): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "string" && value.trim() === "") return undefined;
  const parsed = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isFinite(parsed)) return fallback;
  const bounded = Math.min(max, Math.max(min, parsed));
  return integer ? Math.trunc(bounded) : bounded;
}

const LlmTierSchema = z.preprocess(
  sanitizeLlmTier,
  z.enum(LLM_TIER_VALUES).default(DEFAULT_LLM_TIER),
);

const LlmMaxStepsSchema = z.preprocess(
  (value) => sanitizeBoundedNumber(value, DEFAULT_LLM_MAX_STEPS, 1, MAX_LLM_MAX_STEPS, true),
  z.number().int().min(1).max(MAX_LLM_MAX_STEPS).default(DEFAULT_LLM_MAX_STEPS),
);

const LlmTemperatureSchema = z.preprocess(
  (value) => sanitizeBoundedNumber(value, DEFAULT_LLM_TEMPERATURE, 0, MAX_LLM_TEMPERATURE, false),
  z.number().min(0).max(MAX_LLM_TEMPERATURE).default(DEFAULT_LLM_TEMPERATURE),
);

const LlmCalibrationModeSchema = z.preprocess(
  (value) => {
    if (value === undefined || value === null || value === "") return undefined;
    if (typeof value !== "string") return DEFAULT_LLM_CALIBRATION_MODE;
    const normalized = value.trim().toLowerCase();
    return normalized === "enforce" ? "enforce" : DEFAULT_LLM_CALIBRATION_MODE;
  },
  z.enum(["recommend", "enforce"]).default(DEFAULT_LLM_CALIBRATION_MODE),
);

const LlmCalibrationTtlSchema = z.preprocess(
  (value) =>
    sanitizeBoundedNumber(value, DEFAULT_LLM_CALIBRATION_TTL_MS, 1, 30 * 24 * 60 * 60 * 1000, true),
  z
    .number()
    .int()
    .min(1)
    .max(30 * 24 * 60 * 60 * 1000)
    .default(DEFAULT_LLM_CALIBRATION_TTL_MS),
);

const CopilotReceiptsSchema = z.preprocess(
  (value) =>
    typeof value === "string" && value.trim().toLowerCase() === "persist" ? "persist" : undefined,
  z.enum(["off", "persist"]).default("off"),
);

function csvList(value: unknown): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (Array.isArray(value))
    return value
      .map(String)
      .map((v) => v.trim())
      .filter(Boolean);
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

const CsvListSchema = z.preprocess(csvList, z.array(z.string()).default([]));

const MAX_OAUTH_TRUSTED_PROXY_HOPS = 8;

function oauthTrustedProxyHops(value: unknown): string[] | undefined {
  return csvList(value)?.map((raw) => {
    const normalized = raw.startsWith("::ffff:") ? raw.slice("::ffff:".length) : raw;
    return normalized.toLowerCase();
  });
}

const OAuthTrustedProxyHopsSchema = z.preprocess(
  oauthTrustedProxyHops,
  z
    .array(
      z.string().refine((value) => isIP(value) !== 0, {
        message: "OAuth trusted proxy hops must be numeric IP addresses",
      }),
    )
    .max(MAX_OAUTH_TRUSTED_PROXY_HOPS)
    .refine((values) => new Set(values).size === values.length, {
      message: "OAuth trusted proxy hops must be unique",
    })
    .default([]),
);

const HttpAuthModeSchema = z.preprocess(
  (value) => {
    if (value === undefined || value === null || value === "") return undefined;
    return typeof value === "string" ? value.trim().toLowerCase() : value;
  },
  z.enum(["auto", "none", "static", "oauth", "hybrid"]).default("auto"),
);

const HttpBodyMaxBytesSchema = z.preprocess(
  (value) => sanitizeBoundedNumber(value, 1_048_576, 1_024, 4_194_304, true),
  z.number().int().min(1_024).max(4_194_304).default(1_048_576),
);

const OAuthAccessTtlSchema = z.preprocess(
  (value) => sanitizeBoundedNumber(value, 900, 60, 3_600, true),
  z.number().int().min(60).max(3_600).default(900),
);

const OAuthRefreshTtlSchema = z.preprocess(
  (value) => sanitizeBoundedNumber(value, 2_592_000, 3_600, 7_776_000, true),
  z.number().int().min(3_600).max(7_776_000).default(2_592_000),
);

const OAuthConsentTtlSchema = z.preprocess(
  (value) => sanitizeBoundedNumber(value, 60, 5, 120, true),
  z.number().int().min(5).max(120).default(60),
);

/** Coerces an env/file boolean-ish value: "1"/"true" (any case) → true, else → false. */
function ragEnabledFlag(value: unknown): boolean | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase();
  if (normalized === "") return false;
  return normalized === "1" || normalized === "true";
}

const RagEnabledSchema = z.preprocess(ragEnabledFlag, z.boolean().default(false));

/**
 * Centralized "boolean-ish env" parser for Creative RAG feature flags. Both
 * config.ts (parsed config) and call sites that read env BEFORE config is built
 * (tool registration, Layer 2 index) must agree on what counts as enabled —
 * accept "1" or "true" (case-insensitive), trim whitespace. Anything else →
 * disabled. Keep this in sync with `ragEnabledFlag` above.
 */
export function isRagFeatureFlagEnabled(value: string | undefined): boolean {
  if (value === undefined || value === null) return false;
  const normalized = String(value).trim().toLowerCase();
  return normalized === "1" || normalized === "true";
}

/**
 * Centralized "boolean-ish env" parser for the ACE-Step feature flag. Mirrors
 * {@link isRagFeatureFlagEnabled}: config.ts (parsed config) and call sites that
 * read env BEFORE config is built (tool registration, layer index, CLI) must
 * agree on what counts as enabled — accept "1"/"true" (case-insensitive),
 * trim whitespace; anything else → disabled.
 */
export function isAceFeatureFlagEnabled(value: string | undefined): boolean {
  if (value === undefined || value === null) return false;
  const normalized = String(value).trim().toLowerCase();
  return normalized === "1" || normalized === "true";
}

const RAG_INJECT_K_DEFAULT = 3;
const RAG_INJECT_K_MAX = 5;
const RAG_INJECT_TIMEOUT_MS_DEFAULT = 3000;
const RAG_PROBE_TIMEOUT_MS_DEFAULT = 3000;
const RAG_FUSION_K_DEFAULT = 60;
const RAG_FUSION_K_MAX = 1000;

const RagApplyCardSchema = z.preprocess(ragEnabledFlag, z.boolean().default(false));
const RagInjectAskSchema = z.preprocess(ragEnabledFlag, z.boolean().default(false));
const RagInjectKSchema = z.preprocess(
  (value) => sanitizeBoundedNumber(value, RAG_INJECT_K_DEFAULT, 1, RAG_INJECT_K_MAX, true),
  z.number().int().min(1).max(RAG_INJECT_K_MAX).default(RAG_INJECT_K_DEFAULT),
);
const RagInjectTimeoutMsSchema = z.preprocess(
  (value) =>
    sanitizeBoundedNumber(value, RAG_INJECT_TIMEOUT_MS_DEFAULT, 1, Number.MAX_SAFE_INTEGER, true),
  z.number().int().min(1).default(RAG_INJECT_TIMEOUT_MS_DEFAULT),
);
const RagProbeTimeoutMsSchema = z.preprocess(
  (value) =>
    sanitizeBoundedNumber(value, RAG_PROBE_TIMEOUT_MS_DEFAULT, 1, Number.MAX_SAFE_INTEGER, true),
  z.number().int().min(1).default(RAG_PROBE_TIMEOUT_MS_DEFAULT),
);
const RagFusionSchema = z.preprocess(ragEnabledFlag, z.boolean().default(false));
const RagFusionKSchema = z.preprocess(
  (value) => sanitizeBoundedNumber(value, RAG_FUSION_K_DEFAULT, 1, RAG_FUSION_K_MAX, true),
  z.number().int().min(1).max(RAG_FUSION_K_MAX).default(RAG_FUSION_K_DEFAULT),
);

/**
 * Project RAG composite-score weights schema (technical:license:freshness:reliability).
 * Accepts either a 4-number object or a "0.45:0.25:0.15:0.15" colon CSV from env.
 */
const ScoreWeightsSchema = z.object({
  technical: z.number().min(0).max(1),
  license: z.number().min(0).max(1),
  freshness: z.number().min(0).max(1),
  reliability: z.number().min(0).max(1),
});

function parseScoreWeights(value: unknown): unknown {
  if (value === undefined || value === null) return undefined;
  if (typeof value === "object") return value;
  if (typeof value !== "string") return undefined;
  const parts = value
    .split(":")
    .map((p) => p.trim())
    .filter(Boolean)
    .map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return undefined;
  const [technical, license, freshness, reliability] = parts as [number, number, number, number];
  return { technical, license, freshness, reliability };
}

function sanitizeTelegramTier(value: unknown): LlmTier | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase();
  return LLM_TIER_VALUES.includes(normalized as LlmTier) ? (normalized as LlmTier) : undefined;
}

const TelegramTierSchema = z.preprocess(
  sanitizeTelegramTier,
  z.enum(LLM_TIER_VALUES).default(DEFAULT_TELEGRAM_LLM_TIER),
);

export const ConfigSchema = z.object({
  /** TouchDesigner bridge host. */
  tdHost: z.string().min(1).default("127.0.0.1"),
  /** TouchDesigner bridge port (WebServer DAT). */
  tdPort: z.coerce.number().int().positive().max(65535).default(9980),
  /** MCP transport: `stdio` (default, for local clients) or `http` (Streamable HTTP, loopback-only). */
  transport: z.enum(["stdio", "http"]).default("stdio"),
  /** Log verbosity (written to stderr). */
  logLevel: z.enum(["debug", "info", "warn", "error", "silent"]).default("info"),
  /** Per-request timeout against the TD bridge, in milliseconds. */
  requestTimeoutMs: z.coerce.number().int().positive().default(10000),
  /** HTTP transport port (only used when transport=http). */
  httpPort: z.coerce.number().int().positive().max(65535).default(3939),
  /** HTTP bind host. Unset binds loopback; containers opt into 0.0.0.0 explicitly. */
  httpHost: z.string().min(1).optional(),
  /** Explicit HTTP authorization policy. `auto` preserves the legacy static-token behavior. */
  httpAuthMode: HttpAuthModeSchema,
  /** Maximum accepted Streamable HTTP JSON body size. */
  httpBodyMaxBytes: HttpBodyMaxBytesSchema,
  /** Subscribe to TD WebSocket events and forward them as MCP logging notifications. */
  events: z.enum(["on", "off"]).default("on"),
  /**
   * Raw Python escape-hatch tools (`execute_python_script`, `exec_node_method`,
   * `create_python_script`, `author_script_operator`).
   * Set to "off" to lock them out for restricted setups; on by default.
   */
  rawPython: z.enum(["on", "off"]).default("on"),
  /**
   * "YOLO" mode (`TDMCP_YOLO=1`): skip any interactive confirmation the bridge may
   * add for destructive actions. No native dialogs exist yet, so today this only
   * flows into result reporting; off by default so nothing is silently skipped.
   */
  yolo: z.preprocess(ragEnabledFlag, z.boolean().default(false)),
  /**
   * Tool exposure profile. `full` (default) registers every tool; `safe`
   * additionally hides the destructive/raw-code tools (a superset of
   * TDMCP_RAW_PYTHON=off) so an autonomous in-TD agent (e.g. via LOPs) gets a
   * curated, non-destructive surface; `directory` exposes only a compact
   * registry-facing build/inspect set; `core` lists a small everyday set and keeps
   * the rest reachable through `find_tool` (a context saving, not a security
   * boundary). Default `full` keeps existing clients unaffected.
   */
  toolProfile: z.enum(["full", "safe", "directory", "core"]).default("full"),
  /** Local record of finished builds, read back by project retrieval. `off` disables it. */
  buildLog: z.enum(["on", "off"]).default("on"),
  /** Build log directory. Defaults to `~/.tdmcp/builds`. */
  buildLogDir: z.string().min(1).optional(),
  /** Newest build records to keep; older records and their previews are deleted. */
  buildLogMaxRecords: z.coerce.number().int().min(1).max(100_000).default(1000),
  /**
   * Optional shared bearer token for the TD bridge. When set, the server sends it
   * as `Authorization: Bearer <token>` and the bridge requires a match. Leave unset
   * (default) for the zero-config local flow. Set the SAME value in TouchDesigner's
   * environment (`TDMCP_BRIDGE_TOKEN`) to turn enforcement on.
   */
  bridgeToken: z.string().min(1).optional(),
  /**
   * Legacy pre-shared bearer for Streamable HTTP `static` or explicit `hybrid`
   * authentication. This is not OAuth. Pure OAuth mode refuses it instead of
   * silently downgrading; unset keeps the compatibility `auto` mode open locally.
   */
  httpAuthToken: z.string().min(1).optional(),
  /** Canonical externally visible origin for the opt-in OAuth AS/RS. */
  publicBaseUrl: z.string().min(1).optional(),
  /** Development-only permission for a numeric-loopback HTTP OAuth origin. */
  oauthAllowInsecureLoopback: z.preprocess(ragEnabledFlag, z.boolean().default(false)),
  /** Exact HTTPS origins allowed for non-loopback OAuth redirect URIs. */
  oauthRedirectOrigins: CsvListSchema,
  /**
   * Exact numeric addresses of trusted reverse-proxy hops, nearest hop included.
   * Empty by default: forwarding headers then fail closed instead of becoming
   * source identity. Bounded to eight unique entries.
   */
  oauthTrustedProxyHops: OAuthTrustedProxyHopsSchema,
  /** Owner-private OAuth persistence directory outside TouchDesigner projects. */
  oauthStateDir: z.string().min(1).optional(),
  /** Lifetime of newly issued OAuth access tokens. */
  oauthAccessTtlSeconds: OAuthAccessTtlSchema,
  /** Lifetime of newly issued rotating OAuth refresh-token families. */
  oauthRefreshTtlSeconds: OAuthRefreshTtlSchema,
  /** Lifetime of one TD-native OAuth consent transaction. */
  oauthConsentTtlSeconds: OAuthConsentTtlSchema,
  /**
   * Base URL of an OpenAI-compatible chat endpoint used by `tdmcp chat` (the local
   * LLM copilot). Defaults to Ollama's local server. Point it at LM Studio, a cloud
   * GPU, or any OpenAI-compatible API to swap the model without code changes.
   */
  llmBaseUrl: z.string().min(1).default("http://127.0.0.1:11434/v1"),
  /**
   * Model id the local copilot asks for (must be pulled in the backend, e.g.
   * `ollama pull qwen2.5:3b`). Default is `qwen2.5:3b`: in benchmarking it matched
   * the 7B/14B at 100% tool-calling on the copilot's simple-task workload while being
   * ~2x faster and <half the size — the sweet spot for the artist audience. Bump to
   * `qwen2.5:7b` for more answer-quality headroom; avoid sub-3B (flaky at tool use).
   */
  llmModel: z.string().min(1).default("qwen2.5:3b"),
  /** Optional bearer token for the LLM endpoint (ignored by local Ollama; needed for paid/cloud APIs). */
  llmApiKey: z.string().min(1).optional(),
  /**
   * Default tool tier for `tdmcp chat`: `standard` (inspection + simple CRUD),
   * `safe` (read-only), or `creative` (standard + curated generators).
   */
  llmTier: LlmTierSchema,
  /** Maximum model/tool loop iterations for one local copilot turn. */
  llmMaxSteps: LlmMaxStepsSchema,
  /** Sampling temperature for the local copilot's streaming chat calls. */
  llmTemperature: LlmTemperatureSchema,
  /** Calibration is advisory by default; enforce clamps unverified model builds to safe. */
  llmCalibrationMode: LlmCalibrationModeSchema,
  /** Optional owner-controlled calibration cache path outside project data. */
  llmCalibrationCachePath: z.string().min(1).optional(),
  /** Maximum age of a reusable calibration manifest (bounded to 30 days). */
  llmCalibrationTtlMs: LlmCalibrationTtlSchema,
  /** Explicit project root used for project-owned local-copilot context. */
  projectRoot: z.string().min(1).optional(),
  /** Opt-in persistence for bounded local-copilot turn receipts. */
  copilotReceipts: CopilotReceiptsSchema,
  /** Optional absolute path for the private bounded receipt store. */
  copilotReceiptsPath: z.string().min(1).optional(),
  /** Loopback port the `tdmcp chat` web UI binds to. */
  chatPort: z.coerce.number().int().positive().max(65535).default(4141),
  /** Telegram Bot API token for `tdmcp telegram`. Keep in env/config, never CLI args. */
  telegramBotToken: z.string().min(1).optional(),
  /** Comma-separated Telegram chat ids allowed to reach the local copilot. */
  telegramAllowedChats: CsvListSchema,
  /** Optional comma-separated Telegram user ids allowed to reach the local copilot. */
  telegramAllowedUsers: CsvListSchema,
  /**
   * Default Telegram copilot tier. Unlike browser chat, Telegram defaults to `safe`
   * because messages arrive through an external network service.
   */
  telegramDefaultTier: TelegramTierSchema,
  /** Long-poll timeout for Telegram getUpdates, in seconds. */
  telegramPollTimeoutSec: z.coerce.number().int().min(1).max(60).default(30),
  /** Expiry for a pending non-safe Telegram prompt awaiting /approve. */
  telegramConfirmTimeoutMs: z.coerce.number().int().min(1000).default(60000),
  /**
   * Absolute path to an Obsidian vault (a folder of markdown notes) that backs
   * the vault integration tools. A leading `~/` is expanded to the home dir.
   * Leave unset (default) to disable those tools.
   */
  vaultPath: z.string().min(1).optional(),
  /**
   * Opt-in switch for the local Creative RAG repertoire feature
   * (`tdmcp creative-rag` + `tdmcp://creative/*` resources). Off by default;
   * accepts "1"/"true" (case-insensitive) as true, "0"/"false"/"" as false.
   */
  ragEnabled: RagEnabledSchema,
  /** Local data dir for Creative RAG cards, binaries and the JSONL index. */
  ragDataDir: z.string().min(1).default(".tdmcp/creative-rag"),
  /** Ollama base URL used for Creative RAG embeddings. */
  ragOllamaUrl: z.string().min(1).default("http://127.0.0.1:11434"),
  /** Embedding model id pulled in Ollama (e.g. `ollama pull nomic-embed-text`). */
  ragEmbedModel: z.string().min(1).default("nomic-embed-text"),
  /** Licenses whose binaries Creative RAG may download/store locally. */
  ragLicenseAllowlist: CsvListSchema.default(["CC0", "PublicDomain"]),
  /** Inputs per Ollama embed POST (batched). */
  ragEmbedBatch: z.coerce.number().int().min(1).max(512).default(64),
  /** Index backend: in-memory JSONL (default) or LanceDB (optional dep). */
  ragBackend: z.enum(["jsonl", "lancedb"]).default("jsonl"),
  /** Smithsonian Open Access API key (read in-source by the adapter; never threaded through CreativeRagConfig). */
  ragSmithsonianKey: z.string().optional(),
  /** Europeana Search API key (read in-source by the adapter; never threaded through CreativeRagConfig). */
  ragEuropeanaKey: z.string().optional(),
  /**
   * Gate the `apply_creative_card` MCP tool / CLI verb. Off by default so the
   * inspiration→execution loop only registers when explicitly enabled. Note:
   * tool registration runs BEFORE the parsed config is available, so the tool
   * index and CLI registry still read `process.env.TDMCP_RAG_APPLY_CARD` via the
   * shared `isRagFeatureFlagEnabled` helper. This field is the source of truth
   * everywhere else.
   */
  ragApplyCard: RagApplyCardSchema,
  /** Auto-inject creative cards into `tdmcp ask` prompts (mirrors --with-creative). */
  ragInjectAsk: RagInjectAskSchema,
  /** How many cards to inject into `tdmcp ask` context (1–5). */
  ragInjectK: RagInjectKSchema,
  /** Wall-clock timeout (ms) for the creative-context search during `tdmcp ask`. */
  ragInjectTimeoutMs: RagInjectTimeoutMsSchema,
  /** Wall-clock timeout (ms) for the doctor's Ollama probe. */
  ragProbeTimeoutMs: RagProbeTimeoutMsSchema,
  /**
   * Cross-RAG ranking: fuse Creative RAG + Project RAG results into one ranked
   * list via Reciprocal Rank Fusion. Off by default; active only when
   * `ragEnabled && projectRagEnabled && ragFusion` and both services exist.
   */
  ragFusion: RagFusionSchema,
  /** RRF k constant for cross-RAG fusion (positive int 1..1000, default 60). */
  ragFusionK: RagFusionKSchema,
  /**
   * Opt-in switch for the Project RAG repertoire feature
   * (`tdmcp project-rag` + `tdmcp://project/*` resources). Default ON when
   * `ragEnabled` is on; the AND of both gates controls activation. Accepts
   * "1"/"true" (case-insensitive) as true, "0"/"false"/"" as false.
   */
  projectRagEnabled: z.preprocess(ragEnabledFlag, z.boolean().default(true)),
  /**
   * Opt-in bridge-quarantine analysis (F3) for `.toe`/`.tox` cards. OFF by
   * default; when ON, Project RAG uses a SEPARATE TouchDesignerClient on
   * {@link ConfigSchema.shape.projectRagBridgePort} — never the default 9980.
   */
  projectRagBridgeAnalysis: z.preprocess(ragEnabledFlag, z.boolean().default(false)),
  /** Dedicated TD bridge port for the F3 quarantine analyzer (must differ from `tdPort`). */
  projectRagBridgePort: z.coerce.number().int().positive().max(65535).default(9981),
  /** Optional GitHub API token for higher rate limits on `github-repo`/`github-topic` sources. */
  projectRagGhToken: z.string().min(1).optional(),
  /**
   * Comma-separated list of GitHub repos for the `github-repo` source, each as
   * `owner/repo[@ref]`. When unset, defaults to the F1 seed
   * `torinmb/mediapipe-touchdesigner` (MIT). Free-form string — parsed by
   * `parseRepoListEnv` in `src/projectRag/sources/githubRepo.ts`.
   */
  projectRagGithubRepos: z.string().optional(),
  /**
   * CSV of GitHub topics for the `github-topic` scanner. Pass the literal `off`
   * to disable the scanner entirely. When unset the scanner runs with the
   * default TouchDesigner topic list.
   */
  projectRagGithubTopics: z.string().optional(),
  /** Per-sync hard cap for the topic scanner (default 25). */
  projectRagTopicCap: z.coerce.number().int().positive().max(500).default(25),
  /**
   * Explicit override for the `derivative-local` source's TouchDesigner install
   * root (the directory containing the Palette / OP Snippets samples). When
   * unset, the source probes OS-default install locations; when nothing is found
   * the source is skipped (never errors the sync). Local-only enumeration —
   * Derivative-EULA bytes are never downloaded or redistributed.
   */
  projectRagDerivativeRoot: z.string().min(1).optional(),
  /**
   * Opt-in switch for the Interactive & Immersive HQ markdown source (`iihq`).
   * OFF by default: the IIHQ "Introduction to TouchDesigner" manual is
   * CC-BY-NC-SA (non-commercial), so it is enabled explicitly via
   * `TDMCP_PROJECT_RAG_IIHQ=1`. When ON it ingests markdown TEXT only — never
   * binaries — tagged `tutorial`, and every result carries a license banner.
   */
  projectRagIihq: z.preprocess(ragEnabledFlag, z.boolean().default(false)),
  /** Branch/tag/SHA override for the `iihq` source (default `master`). */
  projectRagIihqRef: z.string().min(1).optional(),
  /** Static `.toe`/`.tox` analyzer subprocess timeout (ms). */
  projectRagAnalyzeTimeoutMs: z.coerce.number().int().positive().default(30000),
  /**
   * Licenses whose `.tox`/`.toe` binaries Project RAG may store locally. Default
   * is the SPDX-permissive set; users opt into GPL/CC-BY/EULA explicitly.
   */
  projectRagLicenseAllowlist: CsvListSchema.default([
    "CC0",
    "PublicDomain",
    "MIT",
    "Apache-2.0",
    "BSD-2-Clause",
    "BSD-3-Clause",
    "ISC",
    "MPL-2.0",
  ]),
  /**
   * Composite scoring weights (technical:license:freshness:reliability).
   * Sum is not required to be 1.0; the composite formula uses them as-is.
   * Pre-parsed from a CSV env so it stays one-line in profiles.
   */
  projectRagScoreWeights: z
    .preprocess(parseScoreWeights, ScoreWeightsSchema)
    .default({ technical: 0.45, license: 0.25, freshness: 0.15, reliability: 0.15 }),
  /**
   * Hosted image-generation provider for the AI-texture lane
   * (`create_ai_texture` / `create_ai_backdrop`). `none` (default) leaves the
   * feature off; `fal` uses fal.ai (requires `TDMCP_FAL_KEY`); `replicate` is a P1
   * seam only (not yet implemented). Keys stay Node-only, never threaded to the TD
   * bridge.
   */
  imageGenProvider: z.enum(["fal", "replicate", "none"]).default("none"),
  /** fal.ai API key (`Authorization: Key <key>`). Node-only secret; masked by describeConfig. */
  falKey: z.string().min(1).optional(),
  /** Replicate API token (P1 seam only). Node-only secret; masked by describeConfig. */
  replicateKey: z.string().min(1).optional(),
  /**
   * Override the provider's default image model slug (e.g. a WAN 2.5 queue model).
   * When unset, the provider default is used (fal → `fal-ai/flux/schnell`).
   */
  imageGenModel: z.string().optional(),
  /**
   * Local cache dir for generated images. The generation helper writes each image
   * here (absolute path) BEFORE any TD call, then points a Movie File In TOP at it.
   * Dot-dir, gitignored, user-clearable (mirrors `ragDataDir`).
   */
  imageCacheDir: z.string().min(1).default(".tdmcp/image-gen"),
  /**
   * Hosted/local video-generation provider for the AI-video lane
   * (`create_ai_video` / `create_ai_video_backdrop`). `none` (default) leaves the
   * feature off; `fal` uses fal.ai (reuses `TDMCP_FAL_KEY` — no separate key);
   * `comfyui` drives a local headless ComfyUI REST server. Keys stay Node-only,
   * never threaded to the TD bridge.
   */
  videoGenProvider: z.enum(["fal", "comfyui", "none"]).default("none"),
  /** Override the provider's default video model slug (e.g. an ltx-2 queue model). */
  videoGenModel: z.string().optional(),
  /**
   * Local cache dir for generated clips. The generation helper writes each clip
   * here (absolute path) BEFORE any TD call, then points a Movie File In TOP at it.
   * Dot-dir, gitignored, user-clearable (mirrors `imageCacheDir`).
   */
  videoCacheDir: z.string().min(1).default(".tdmcp/video-gen"),
  /** ComfyUI REST server URL for the headless video provider (not the TD streaming bridge). */
  comfyuiUrl: z.string().url().default("http://127.0.0.1:8188"),
  /** Absolute path to a ComfyUI API-format workflow JSON (required for the comfyui video provider). */
  comfyuiVideoWorkflow: z.string().optional(),
  /** Optional override for the video generation timeout (ms); provider default is 10 min. */
  videoGenTimeoutMs: z.coerce.number().int().positive().optional(),
  /**
   * Opt-in switch for the ACE-Step 1.5 music-generation feature (`generate_music`
   * tools + `music` CLI verbs). Off by default; accepts "1"/"true"
   * (case-insensitive) as true, "0"/"false"/"" as false. Tools register only when
   * the built context has an ACE client, so env and config-file enablement match.
   */
  aceEnabled: z.preprocess(ragEnabledFlag, z.boolean().default(false)),
  /** Host of the local ACE-Step 1.5 API server (`acestep-api`). */
  aceHost: z.string().min(1).default("127.0.0.1"),
  /** Port of the local ACE-Step 1.5 API server (upstream default 8001). */
  acePort: z.coerce.number().int().positive().max(65535).default(8001),
  /** Directory finished audio is downloaded into. Use an absolute path TD can read. */
  aceOutputDir: z.string().min(1).default(".tdmcp/ace-output"),
  /** Optional API key (upstream `ACESTEP_API_KEY`), sent as `Authorization: Bearer <token>`. */
  aceToken: z.string().min(1).optional(),
  /** Per-request timeout and blocking-generation deadline (ms); default 10 min. */
  aceTimeoutMs: z.coerce.number().int().positive().default(600000),
  /** Steps sent when the caller omits `inference_steps`. 8 suits turbo; base models want 32-64. */
  aceDefaultSteps: z.coerce.number().int().positive().default(8),
  /**
   * In `mode:"auto"`, an estimated generation longer than this
   * hands off to a background job instead of blocking the tool call.
   */
  aceSyncMaxSeconds: z.coerce.number().int().positive().default(120),
  /**
   * Real-time factor: wall-clock seconds of compute per second of audio, at
   * `aceDefaultSteps`. **Operator-calibrated, no default** — run one
   * `generate_music` and read `observed_rtf` off the result, then set this.
   * Unset ⇒ no estimate ⇒ `mode:"auto"` stays sync (today's behavior).
   */
  aceRtf: z.coerce.number().positive().optional(),
  /** Job-poll and progress-notification cadence (ms). */
  acePollMs: z.coerce.number().int().positive().default(2000),
});

type ParsedConfig = z.infer<typeof ConfigSchema>;

export type LlmRuntimeConfig = Pick<ParsedConfig, "llmTier" | "llmMaxSteps" | "llmTemperature">;

export type TdmcpConfig = ParsedConfig;
export type LoadedTdmcpConfig = ParsedConfig;
export type HttpAuthMode = "none" | "static" | "oauth" | "hybrid";

/** Resolve the explicit HTTP auth policy while preserving the legacy token default. */
export function resolveHttpAuthMode(
  config: Pick<TdmcpConfig, "httpAuthMode" | "httpAuthToken">,
): HttpAuthMode {
  if (config.httpAuthMode !== "auto") return config.httpAuthMode;
  return config.httpAuthToken ? "static" : "none";
}

/** Options for {@link loadConfig}. File loading is opt-in (entry points pass `useFiles`). */
export interface LoadConfigOptions {
  /** Read a `tdmcp.json` / `.tdmcprc` / global config file (off by default so unit tests stay env-pure). */
  useFiles?: boolean;
  /** Select a named profile from the config file's `profiles` map (errors if missing). */
  profile?: string;
  /** Explicit config file path; overrides the search order when set. */
  configPath?: string;
  /** Per-invocation overrides (CLI flags) — highest precedence. Undefined keys are ignored. */
  overrides?: Partial<Record<keyof LoadedTdmcpConfig, unknown>>;
  /** Directory to search for cwd config files (defaults to process.cwd()). */
  cwd?: string;
}

export interface ConfigProfileSummary {
  name: string;
  keys: string[];
}

export interface ConfigProfileList {
  source?: string;
  profiles: ConfigProfileSummary[];
}

/** A loaded config file: the base settings, any named profiles, and where it came from. */
interface ConfigFile {
  base: Record<string, unknown>;
  profiles: Record<string, Record<string, unknown>>;
  source?: string;
}

export type RuntimeConfigInspection =
  | {
      state: "available";
      config: LoadedTdmcpConfig;
      profile: string | null;
      sourceKind: "explicit" | "workspace" | "user" | "defaults";
    }
  | {
      state: "unavailable";
      reason: "config_invalid" | "config_missing_explicit" | "profile_missing";
      profile: string | null;
    };

/** Maps env vars to config keys (values may be undefined; pruned before merge). */
function envValues(env: NodeJS.ProcessEnv): Record<string, unknown> {
  return {
    tdHost: env.TDMCP_TD_HOST,
    tdPort: env.TDMCP_TD_PORT,
    transport: env.TDMCP_TRANSPORT,
    logLevel: env.TDMCP_LOG_LEVEL,
    requestTimeoutMs: env.TDMCP_REQUEST_TIMEOUT_MS,
    httpPort: env.TDMCP_HTTP_PORT,
    httpHost: env.TDMCP_HTTP_HOST,
    httpAuthMode: env.TDMCP_HTTP_AUTH_MODE,
    httpBodyMaxBytes: env.TDMCP_HTTP_MAX_BODY_BYTES,
    events: env.TDMCP_EVENTS,
    rawPython: env.TDMCP_RAW_PYTHON,
    yolo: env.TDMCP_YOLO,
    toolProfile: env.TDMCP_TOOL_PROFILE,
    buildLog: env.TDMCP_BUILD_LOG || undefined,
    buildLogDir: env.TDMCP_BUILD_LOG_DIR || undefined,
    buildLogMaxRecords: env.TDMCP_BUILD_LOG_MAX_RECORDS || undefined,
    bridgeToken: env.TDMCP_BRIDGE_TOKEN || undefined,
    httpAuthToken: env.TDMCP_HTTP_AUTH_TOKEN || undefined,
    publicBaseUrl: env.TDMCP_PUBLIC_BASE_URL || undefined,
    oauthAllowInsecureLoopback: env.TDMCP_OAUTH_ALLOW_INSECURE_LOOPBACK,
    oauthRedirectOrigins: env.TDMCP_OAUTH_REDIRECT_ORIGINS,
    oauthTrustedProxyHops: env.TDMCP_OAUTH_TRUSTED_PROXY_HOPS,
    oauthStateDir: env.TDMCP_OAUTH_STATE_DIR || undefined,
    oauthAccessTtlSeconds: env.TDMCP_OAUTH_ACCESS_TTL_SECONDS,
    oauthRefreshTtlSeconds: env.TDMCP_OAUTH_REFRESH_TTL_SECONDS,
    oauthConsentTtlSeconds: env.TDMCP_OAUTH_CONSENT_TTL_SECONDS,
    llmBaseUrl: env.TDMCP_LLM_BASE_URL,
    llmModel: env.TDMCP_LLM_MODEL,
    llmApiKey: env.TDMCP_LLM_API_KEY || undefined,
    llmTier: env.TDMCP_LLM_TIER || undefined,
    llmMaxSteps: env.TDMCP_LLM_MAX_STEPS || undefined,
    llmTemperature: env.TDMCP_LLM_TEMPERATURE || undefined,
    llmCalibrationMode: env.TDMCP_LLM_CALIBRATION_MODE || undefined,
    llmCalibrationCachePath: env.TDMCP_LLM_CALIBRATION_CACHE || undefined,
    llmCalibrationTtlMs: env.TDMCP_LLM_CALIBRATION_TTL_MS || undefined,
    projectRoot: env.TDMCP_PROJECT_ROOT || undefined,
    copilotReceipts: env.TDMCP_COPILOT_RECEIPTS || undefined,
    copilotReceiptsPath: env.TDMCP_COPILOT_RECEIPTS_PATH || undefined,
    chatPort: env.TDMCP_CHAT_PORT,
    telegramBotToken: env.TDMCP_TELEGRAM_BOT_TOKEN || undefined,
    telegramAllowedChats: env.TDMCP_TELEGRAM_ALLOWED_CHATS || undefined,
    telegramAllowedUsers: env.TDMCP_TELEGRAM_ALLOWED_USERS || undefined,
    telegramDefaultTier: env.TDMCP_TELEGRAM_DEFAULT_TIER || undefined,
    telegramPollTimeoutSec: env.TDMCP_TELEGRAM_POLL_TIMEOUT_SEC || undefined,
    telegramConfirmTimeoutMs: env.TDMCP_TELEGRAM_CONFIRM_TIMEOUT_MS || undefined,
    vaultPath: env.TDMCP_VAULT_PATH || undefined,
    ragEnabled: env.TDMCP_RAG_ENABLED,
    ragDataDir: env.TDMCP_RAG_DATA_DIR || undefined,
    ragOllamaUrl: env.TDMCP_RAG_OLLAMA_URL || undefined,
    ragEmbedModel: env.TDMCP_RAG_EMBED_MODEL || undefined,
    ragLicenseAllowlist: env.TDMCP_RAG_LICENSE_ALLOWLIST || undefined,
    ragEmbedBatch: env.TDMCP_RAG_EMBED_BATCH || undefined,
    ragBackend: env.TDMCP_RAG_BACKEND || undefined,
    ragSmithsonianKey: env.TDMCP_RAG_SMITHSONIAN_KEY || undefined,
    ragEuropeanaKey: env.TDMCP_RAG_EUROPEANA_KEY || undefined,
    ragApplyCard: env.TDMCP_RAG_APPLY_CARD,
    ragInjectAsk: env.TDMCP_RAG_INJECT_ASK,
    ragInjectK: env.TDMCP_RAG_INJECT_K || undefined,
    ragInjectTimeoutMs: env.TDMCP_RAG_INJECT_TIMEOUT_MS || undefined,
    ragProbeTimeoutMs: env.TDMCP_RAG_PROBE_TIMEOUT_MS || undefined,
    ragFusion: env.TDMCP_RAG_FUSION,
    ragFusionK: env.TDMCP_RAG_FUSION_K || undefined,
    projectRagEnabled: env.TDMCP_PROJECT_RAG_ENABLED,
    projectRagBridgeAnalysis: env.TDMCP_PROJECT_RAG_BRIDGE_ANALYSIS,
    projectRagBridgePort: env.TDMCP_PROJECT_RAG_BRIDGE_PORT || undefined,
    projectRagGhToken: env.TDMCP_PROJECT_RAG_GH_TOKEN || undefined,
    projectRagGithubRepos: env.TDMCP_PROJECT_RAG_GITHUB_REPOS || undefined,
    projectRagGithubTopics: env.TDMCP_PROJECT_RAG_GITHUB_TOPICS || undefined,
    projectRagTopicCap: env.TDMCP_PROJECT_RAG_TOPIC_CAP || undefined,
    projectRagDerivativeRoot: env.TDMCP_PROJECT_RAG_DERIVATIVE_ROOT || undefined,
    projectRagIihq: env.TDMCP_PROJECT_RAG_IIHQ,
    projectRagIihqRef: env.TDMCP_PROJECT_RAG_IIHQ_REF || undefined,
    projectRagAnalyzeTimeoutMs: env.TDMCP_PROJECT_RAG_ANALYZE_TIMEOUT_MS || undefined,
    projectRagLicenseAllowlist: env.TDMCP_PROJECT_RAG_LICENSE_ALLOWLIST || undefined,
    projectRagScoreWeights: env.TDMCP_PROJECT_RAG_SCORE_WEIGHTS || undefined,
    falKey: env.TDMCP_FAL_KEY || undefined,
    replicateKey: env.TDMCP_REPLICATE_KEY || undefined,
    imageGenProvider: env.TDMCP_IMAGE_GEN_PROVIDER,
    imageGenModel: env.TDMCP_IMAGE_GEN_MODEL || undefined,
    imageCacheDir: env.TDMCP_IMAGE_CACHE_DIR || undefined,
    videoGenProvider: env.TDMCP_VIDEO_GEN_PROVIDER,
    videoGenModel: env.TDMCP_VIDEO_GEN_MODEL || undefined,
    videoCacheDir: env.TDMCP_VIDEO_CACHE_DIR || undefined,
    comfyuiUrl: env.TDMCP_COMFYUI_URL || undefined,
    comfyuiVideoWorkflow: env.TDMCP_COMFYUI_VIDEO_WORKFLOW || undefined,
    videoGenTimeoutMs: env.TDMCP_VIDEO_GEN_TIMEOUT_MS || undefined,
    aceEnabled: env.TDMCP_ACE_ENABLED,
    aceHost: env.TDMCP_ACE_HOST || undefined,
    acePort: env.TDMCP_ACE_PORT || undefined,
    aceOutputDir: env.TDMCP_ACE_OUTPUT_DIR || undefined,
    aceToken: env.TDMCP_ACE_TOKEN || undefined,
    aceTimeoutMs: env.TDMCP_ACE_TIMEOUT_MS || undefined,
    aceDefaultSteps: env.TDMCP_ACE_DEFAULT_STEPS || undefined,
    aceSyncMaxSeconds: env.TDMCP_ACE_SYNC_MAX_SECONDS || undefined,
    aceRtf: env.TDMCP_ACE_RTF || undefined,
    acePollMs: env.TDMCP_ACE_POLL_MS || undefined,
  };
}

/** Drop keys whose value is `undefined` so they don't clobber a lower-precedence layer. */
function pruneUndefined(obj: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));
}

/** Candidate config-file paths in precedence order (first existing wins). */
function configSearchPaths(env: NodeJS.ProcessEnv, cwd: string): string[] {
  const explicit = env.TDMCP_CONFIG_FILE?.trim();
  if (explicit) return [explicit];
  const globalDir = env.XDG_CONFIG_HOME?.trim() || join(homedir(), ".config");
  return [join(cwd, "tdmcp.json"), join(cwd, ".tdmcprc"), join(globalDir, "tdmcp", "config.json")];
}

interface RuntimeConfigCandidate {
  path: string;
  kind: "explicit" | "workspace" | "user";
}

type RuntimeConfigFileRead =
  | {
      ok: true;
      base: Record<string, unknown>;
      profiles: Record<string, Record<string, unknown>>;
    }
  | { ok: false };

function runtimeConfigCandidates(
  env: NodeJS.ProcessEnv,
  cwd: string,
  explicitPath: string | undefined,
): RuntimeConfigCandidate[] {
  if (explicitPath) return [{ path: explicitPath, kind: "explicit" }];
  const globalDir = env.XDG_CONFIG_HOME?.trim() || join(homedir(), ".config");
  return [
    { path: join(cwd, "tdmcp.json"), kind: "workspace" },
    { path: join(cwd, ".tdmcprc"), kind: "workspace" },
    { path: join(globalDir, "tdmcp", "config.json"), kind: "user" },
  ];
}

function runtimeProfiles(value: unknown): Record<string, Record<string, unknown>> | null {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const profiles: Record<string, Record<string, unknown>> = {};
  for (const [name, settings] of Object.entries(value)) {
    if (!settings || typeof settings !== "object" || Array.isArray(settings)) return null;
    profiles[name] = settings as Record<string, unknown>;
  }
  return profiles;
}

function readRuntimeConfigFile(candidate: RuntimeConfigCandidate): RuntimeConfigFileRead {
  try {
    const info = lstatSync(candidate.path);
    if (info.isSymbolicLink() || !info.isFile() || info.size > 1024 * 1024) return { ok: false };
    const parsed = JSON.parse(readFileSync(candidate.path, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ok: false };
    const raw = parsed as Record<string, unknown>;
    const profiles = runtimeProfiles(raw.profiles);
    if (profiles === null) return { ok: false };
    const { profiles: _ignored, ...base } = raw;
    return { ok: true, base, profiles };
  } catch {
    return { ok: false };
  }
}

/** Strict, path-redacted config diagnostic used only by the read-only status command. */
export function inspectRuntimeConfig(
  env: NodeJS.ProcessEnv = process.env,
  opts: Pick<LoadConfigOptions, "profile" | "configPath" | "cwd" | "overrides"> = {},
): RuntimeConfigInspection {
  const cwd = opts.cwd ?? process.cwd();
  const explicitPath = opts.configPath ?? env.TDMCP_CONFIG_FILE?.trim();
  const candidates = runtimeConfigCandidates(env, cwd, explicitPath);
  const selected = candidates.find((candidate) => existsSync(candidate.path));
  const profileName = opts.profile ?? env.TDMCP_PROFILE?.trim() ?? null;
  if (!selected && explicitPath) {
    return { state: "unavailable", reason: "config_missing_explicit", profile: profileName };
  }
  const file: RuntimeConfigFileRead = selected
    ? readRuntimeConfigFile(selected)
    : { ok: true, base: {}, profiles: {} };
  if (!file.ok) return { state: "unavailable", reason: "config_invalid", profile: profileName };
  const profilePart = profileName ? file.profiles[profileName] : {};
  if (profileName && !profilePart) {
    return { state: "unavailable", reason: "profile_missing", profile: profileName };
  }
  const parsedConfig = ConfigSchema.safeParse({
    ...file.base,
    ...profilePart,
    ...pruneUndefined(envValues(env)),
    ...pruneUndefined(opts.overrides ?? {}),
  });
  if (!parsedConfig.success) {
    return { state: "unavailable", reason: "config_invalid", profile: profileName };
  }
  return {
    state: "available",
    config: parsedConfig.data,
    profile: profileName,
    sourceKind: selected?.kind ?? "defaults",
  };
}

/**
 * Reads the first existing config file (or `configPath` when given). Fail-safe: a
 * missing file yields empty config; a malformed file warns to stderr and is ignored,
 * never throwing — a broken config must not take the server/CLI down.
 */
function readConfigFile(env: NodeJS.ProcessEnv, opts: LoadConfigOptions): ConfigFile {
  const cwd = opts.cwd ?? process.cwd();
  const candidates = opts.configPath ? [opts.configPath] : configSearchPaths(env, cwd);
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    try {
      const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
      const { profiles, ...base } = raw;
      const profileMap =
        profiles && typeof profiles === "object"
          ? (profiles as Record<string, Record<string, unknown>>)
          : {};
      return { base, profiles: profileMap, source: path };
    } catch (err) {
      process.stderr.write(
        `tdmcp: ignoring malformed config file ${path}: ${(err as Error).message}\n`,
      );
      return { base: {}, profiles: {} };
    }
  }
  return { base: {}, profiles: {} };
}

/** Lists named profiles from the selected config file without exposing their values. */
export function listConfigProfiles(
  env: NodeJS.ProcessEnv = process.env,
  opts: LoadConfigOptions = {},
): ConfigProfileList {
  const file = readConfigFile(env, { ...opts, useFiles: true });
  const profiles = Object.entries(file.profiles)
    .map(([name, values]) => ({
      name,
      keys: Object.keys(values).sort(),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { source: file.source, profiles };
}

/**
 * Loads and validates configuration. By default reads **environment variables only**
 * (missing values fall back to defaults; invalid values throw a descriptive ZodError),
 * which keeps the bare `loadConfig()` deterministic for tests and existing callers.
 *
 * Entry points opt into config files with `{ useFiles: true }`. Precedence, lowest →
 * highest: schema defaults < file base < file profile (`{ profile }`) < environment <
 * CLI `{ overrides }`. So an artist can save per-venue setups in `tdmcp.json`
 * (`{ profiles: { club: { tdHost, tdPort } } }`) and switch with `--profile club`,
 * while env vars and one-off flags still win.
 */
export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  opts: LoadConfigOptions = {},
): LoadedTdmcpConfig {
  const file = opts.useFiles ? readConfigFile(env, opts) : { base: {}, profiles: {} };
  const profileName = opts.profile ?? (opts.useFiles ? env.TDMCP_PROFILE : undefined);
  let profilePart: Record<string, unknown> = {};
  if (profileName) {
    const found = (file as ConfigFile).profiles?.[profileName];
    if (!found) {
      const where = (file as ConfigFile).source ? ` (${(file as ConfigFile).source})` : "";
      throw new Error(
        `Config profile "${profileName}" not found${where}. Define it under "profiles" in your config file.`,
      );
    }
    profilePart = found;
  }
  const merged = {
    ...file.base,
    ...profilePart,
    ...pruneUndefined(envValues(env)),
    ...pruneUndefined(opts.overrides ?? {}),
  };
  return ConfigSchema.parse(merged);
}

/**
 * Maps each config-schema key back to the environment variable that sets it,
 * derived from {@link envValues} so the two can never drift. Built once, lazily.
 */
let cachedEnvVarByKey: Record<string, string> | undefined;
function envVarByConfigKey(): Record<string, string> {
  if (cachedEnvVarByKey) return cachedEnvVarByKey;
  // envValues reads `env.TDMCP_*` for each key; a proxy that echoes the accessed
  // property name turns each read into the env-var name itself.
  const probe = new Proxy(
    {},
    { get: (_t, prop) => (typeof prop === "string" ? prop : undefined) },
  ) as NodeJS.ProcessEnv;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(envValues(probe))) {
    if (typeof value === "string") out[key] = value;
  }
  cachedEnvVarByKey = out;
  return out;
}

/**
 * Turns a configuration failure into an artist-readable message, or `undefined`
 * when `err` is not a recognized config error (so the caller can fall back to its
 * generic handling). Covers the invalid-env `ZodError` from {@link loadConfig} —
 * each issue labeled by its `TDMCP_*` env var where known, not the internal
 * schema key — and the "profile not found" error. Pairs with exit code 2
 * (USAGE/CONFIG) so a config mistake never surfaces as a raw stack trace.
 */
export function formatConfigError(err: unknown): string | undefined {
  if (err instanceof z.ZodError) {
    const names = envVarByConfigKey();
    const lines = err.issues.map((issue) => {
      const key = issue.path[0];
      const name = typeof key === "string" ? names[key] : undefined;
      // Keep the nested path (and array indices) after a mapped env-var name, so a
      // failure inside a structured value still points at the failing component —
      // e.g. "TDMCP_FOO.bar.0" — while a simple scalar stays just "TDMCP_FOO".
      const nested = issue.path.slice(1);
      const suffix = nested.length > 0 ? `.${nested.join(".")}` : "";
      const label = name ? `${name}${suffix}` : issue.path.join(".") || "config";
      return `  ${label}: ${issue.message}`;
    });
    return `Invalid tdmcp configuration:\n${lines.join("\n")}`;
  }
  if (err instanceof Error && /^Config profile ".*" not found/.test(err.message)) {
    return err.message;
  }
  return undefined;
}

/** Sensitive keys redacted by {@link describeConfig} for safe printing/sharing. */
const SECRET_KEYS: ReadonlyArray<keyof LoadedTdmcpConfig> = [
  "bridgeToken",
  "httpAuthToken",
  "llmApiKey",
  "telegramBotToken",
  "telegramAllowedChats",
  "telegramAllowedUsers",
  "ragSmithsonianKey",
  "ragEuropeanaKey",
  "projectRagGhToken",
  "falKey",
  "replicateKey",
  "aceToken",
];

/** A copy of the config safe to print/share — secrets are masked. */
export function describeConfig(config: TdmcpConfig | LoadedTdmcpConfig): Record<string, unknown> {
  const out: Record<string, unknown> = { ...config };
  for (const key of SECRET_KEYS) {
    if (out[key] !== undefined) out[key] = "***redacted***";
  }
  return out;
}

/** Base URL for the TouchDesigner REST bridge. */
export function tdBaseUrl(config: Pick<TdmcpConfig, "tdHost" | "tdPort">): string {
  return `http://${config.tdHost}:${config.tdPort}`;
}

/** Base URL for the local ACE-Step server. */
export function aceBaseUrl(config: Pick<TdmcpConfig, "aceHost" | "acePort">): string {
  return `http://${config.aceHost}:${config.acePort}`;
}
