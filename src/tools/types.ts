import type { McpServer, RegisteredTool } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type { ServerNotification, ServerRequest } from "@modelcontextprotocol/sdk/types.js";
import type { AceStepClient } from "../ace-client/aceStepClient.js";
import type { BuildRecorder } from "../builds/buildLog.js";
import type { CreativeRagService } from "../creativeRag/index.js";
import type { KnowledgeBase } from "../knowledge/index.js";
import type { LlmClientLike } from "../llm/client.js";
import type { ProjectRagService } from "../projectRag/index.js";
import type { RecipeLibrary } from "../recipes/loader.js";
import type { ImageProvider } from "../services/imageGen/types.js";
import type { VideoGenProvider } from "../services/videoGen/types.js";
import type { TouchDesignerClient } from "../td-client/touchDesignerClient.js";
import type { Logger } from "../utils/logger.js";
import type { Vault } from "../vault/index.js";

/** Shared dependencies injected into every tool handler (keeps handlers testable). */
export interface ToolContext {
  client: TouchDesignerClient;
  /** Private bridge credential from config. Never expose this in a tool schema or result. */
  bridgeToken?: string;
  knowledge: KnowledgeBase;
  recipes: RecipeLibrary;
  logger: Logger;
  /** Optional Obsidian vault (set via TDMCP_VAULT_PATH); undefined when not configured. */
  vault?: Vault;
  /**
   * Whether the raw Python escape-hatch tools may be registered. Undefined means
   * allowed (the default); only an explicit `false` locks them out.
   */
  allowRawPython?: boolean;
  /**
   * "YOLO" mode (`TDMCP_YOLO=1`): skip any interactive confirmation the bridge may
   * add for destructive actions. Surfaced in result reporting; false/undefined by
   * default so nothing is silently skipped.
   */
  yolo?: boolean;
  /**
   * Tool exposure profile. `"safe"` hides destructive/raw-code tools; `"directory"`
   * exposes a small registry-facing build/inspect surface.
   * Undefined means `"full"` (the default).
   */
  toolProfile?: "full" | "safe" | "directory";
  /**
   * Set by `TDMCP_TOOL_PROFILE=core`: register every tool as `full` does, but list only
   * an everyday set and keep the rest disabled until `find_tool` enables them.
   */
  deferNonCoreTools?: boolean;
  /**
   * Every tool registered on this server, including those the `core` profile keeps
   * disabled until `find_tool` enables them. Filled in during registration.
   */
  toolCatalog?: Map<string, RegisteredTool>;
  /** Local build log (`TDMCP_BUILD_LOG`); undefined when off. `finalize` writes to it. */
  buildLog?: BuildRecorder;
  /** Effective project root from env, config file, or selected profile. */
  projectRoot?: string;
  /** Effective local-copilot receipt policy from the loaded config. */
  copilotReceipts?: "off" | "persist";
  /** Effective private receipt-store path from the loaded config. */
  copilotReceiptsPath?: string;
  /**
   * Best-effort LLM backend for tools that need vision/captioning/text completion
   * (e.g. caption_top, auto_tag_library_asset). Routed via `resolveLlmClient`:
   * MCP sampling when the client supports it, else a local OpenAI/Ollama client.
   * Tools must degrade gracefully when this is undefined or unreachable.
   */
  llm?: LlmClientLike;
  /**
   * Metadata-only enabled-tool snapshot for planners running outside an MCP
   * transport (for example `tdmcp-agent plan`). It contains no handlers and
   * cannot execute a tool. MCP-hosted planners may instead inspect `server`.
   */
  plannerToolCatalog?: Readonly<
    Record<
      string,
      {
        title?: string;
        description?: string;
        enabled: boolean;
      }
    >
  >;
  /**
   * The MCP server instance. Assigned by `createTdmcpServer` before tool
   * registration so a few tools (e.g. `elicit_missing_args`) can introspect the
   * live tool registry.
   */
  server?: McpServer;
  /**
   * Optional local Creative RAG repertoire service (set when
   * `TDMCP_RAG_ENABLED=1`); undefined when the feature is off. Backs the
   * read-only `tdmcp://creative/*` resources only — no actionable tool.
   */
  creativeRag?: CreativeRagService;
  /**
   * Optional local Project RAG repertoire service (set when
   * `TDMCP_RAG_ENABLED=1 && TDMCP_PROJECT_RAG_ENABLED=1`); undefined when off.
   * Backs the read-only `tdmcp://project/*` resources only — no actionable
   * tool. NEVER touches the TD bridge; F3 bridge-analyze uses a SEPARATE
   * client on a dedicated port.
   */
  projectRag?: ProjectRagService;
  /**
   * Optional hosted image-gen provider (set when `imageGenProvider != "none"` AND
   * its key is present); undefined when off. Tools MUST degrade via `errorResult`
   * when undefined. Keys live only in Node, never threaded to the TD bridge.
   */
  imageGen?: ImageProvider;
  /**
   * Absolute-or-relative cache dir for generated images (`config.imageCacheDir`).
   * Set together with `imageGen`. The generation helper writes the image here
   * BEFORE any TD call, then points a Movie File In TOP at the absolute path.
   */
  imageCacheDir?: string;
  /**
   * Optional video-gen provider (hosted fal OR local ComfyUI; set when
   * `videoGenProvider != "none"` AND its prerequisite is present); undefined when
   * off. Tools MUST degrade via `errorResult` when undefined. Keys live only in
   * Node, never threaded to the TD bridge.
   */
  videoGen?: VideoGenProvider;
  /** `TDMCP_VIDEO_GEN_TIMEOUT_MS`: per-generation abort budget; undefined uses the default. */
  videoGenTimeoutMs?: number;
  /**
   * Cache dir for generated clips (`config.videoCacheDir`). Set together with
   * `videoGen`. The generation helper writes the clip here (absolute path) BEFORE
   * any TD call, then points a Movie File In TOP at it.
   */
  videoCacheDir?: string;
  /**
   * Optional local ACE-Step music-generation client (set when
   * `TDMCP_ACE_ENABLED=1`); undefined when the feature is off. Backs the
   * `generate_music` tool / `music generate` CLI verb.
   */
  aceClient?: AceStepClient;
}

/** A function that registers one tool against the MCP server. */
export type ToolRegistrar = (server: McpServer, ctx: ToolContext) => void;

/**
 * The SDK's per-CALL context, handed to every tool callback as its 2nd argument.
 * Carries `signal` (client cancellation), `_meta.progressToken`, `sendNotification`
 * (per-call `notifications/progress`), `requestId` and `sessionId`.
 *
 * It is ALWAYS supplied by the SDK at runtime — a registrar arrow written as
 * `(args) => xImpl(ctx, args)` simply does not name it. Tools opt in by taking a
 * third `extra?: ToolExtra` parameter and having their registrar pass it:
 *
 *     (args, extra) => xImpl(ctx, args, extra)
 *
 * ALWAYS optional on an Impl: the agent/chat CLI calls Impls directly with
 * `(ctx, args)` and has no MCP request in flight, so `extra` is `undefined` there.
 * Never assume it exists; never cache it beyond the call (it is per-request).
 */
export type ToolExtra = RequestHandlerExtra<ServerRequest, ServerNotification>;
