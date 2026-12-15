import { AceStepClient } from "../ace-client/aceStepClient.js";
import { createBuildRecorder } from "../builds/buildLog.js";
import {
  type CreativeRagService,
  createCreativeRagService,
  toCreativeRagConfig,
} from "../creativeRag/index.js";
import { KnowledgeBase } from "../knowledge/index.js";
import {
  createProjectRagService,
  type ProjectRagService,
  toProjectRagConfig,
} from "../projectRag/index.js";
import { RecipeLibrary } from "../recipes/loader.js";
import { resolveImageProvider } from "../services/imageGen/resolve.js";
import type { ImageProvider } from "../services/imageGen/types.js";
import { resolveVideoProvider } from "../services/videoGen/resolve.js";
import type { VideoGenProvider } from "../services/videoGen/types.js";
import type { ToolContext } from "../tools/types.js";
import { aceBaseUrl, type TdmcpConfig } from "../utils/config.js";
import { createLogger, type Logger } from "../utils/logger.js";
import { Vault } from "../vault/index.js";
import { ConnectionManager } from "./connectionManager.js";

export interface ToolContextOverrides {
  logger?: Logger;
  knowledge?: KnowledgeBase;
  recipes?: RecipeLibrary;
  connection?: ConnectionManager;
  vault?: Vault;
  /** Override the Creative RAG service (tests inject a fake; undefined keeps the config-driven wiring). */
  creativeRag?: CreativeRagService;
  /** Override the Project RAG service (tests inject a fake; undefined keeps the config-driven wiring). */
  projectRag?: ProjectRagService;
  /** Override the hosted image-gen provider (tests inject a fake; undefined keeps config-driven wiring). */
  imageGen?: ImageProvider;
  /** Override the video-gen provider (tests inject a fake; undefined keeps config-driven wiring). */
  videoGen?: VideoGenProvider;
  /** Override the ACE-Step client (tests inject a fake; undefined keeps the config-driven wiring). */
  aceClient?: AceStepClient;
  /** Override fetch (used by the fixture-recorder CLI to wrap bridge calls). */
  fetchImpl?: typeof fetch;
}

/**
 * Builds the opt-in ACE-Step client, honoring a test override and keeping the
 * config-driven construction out of {@link buildToolContext}. Returns undefined
 * when ACE-Step is disabled (the default), so the music tools stay unregistered.
 */
function resolveAceClient(
  config: TdmcpConfig,
  logger: Logger,
  override: AceStepClient | undefined,
): AceStepClient | undefined {
  if (override) return override;
  if (!config.aceEnabled) return undefined;
  return new AceStepClient({
    baseUrl: aceBaseUrl(config),
    token: config.aceToken,
    outputDir: config.aceOutputDir,
    timeoutMs: config.aceTimeoutMs,
    defaultSteps: config.aceDefaultSteps,
    syncMaxSeconds: config.aceSyncMaxSeconds,
    rtf: config.aceRtf,
    pollMs: config.acePollMs,
    logger,
  });
}

/**
 * Assembles the shared {@link ToolContext} that backs every tool handler. Both
 * the MCP server and the agent CLI build their context here, so the two surfaces
 * stay on the same core (client + knowledge + recipes) without duplicating wiring.
 */
export function buildToolContext(
  config: TdmcpConfig,
  overrides: ToolContextOverrides = {},
): ToolContext {
  const logger = overrides.logger ?? createLogger(config.logLevel);
  const connection =
    overrides.connection ?? new ConnectionManager(config, logger, overrides.fetchImpl);
  const knowledge = overrides.knowledge ?? new KnowledgeBase({ logger });
  const vault =
    overrides.vault ?? (config.vaultPath ? new Vault(config.vaultPath, logger) : undefined);
  const recipes = overrides.recipes ?? new RecipeLibrary({ logger, vault });
  const creativeRag =
    overrides.creativeRag ??
    (config.ragEnabled
      ? createCreativeRagService({ config: toCreativeRagConfig(config), logger })
      : undefined);
  const projectRagConfig = toProjectRagConfig(config);
  const projectRag =
    overrides.projectRag ??
    (projectRagConfig.enabled
      ? createProjectRagService({ config: projectRagConfig, logger })
      : undefined);
  // Both resolvers return undefined for provider "none" (and for a missing key),
  // so the enabled-check lives inside them rather than as a guard here.
  const imageGen = overrides.imageGen ?? resolveImageProvider(config, logger);
  const videoGen = overrides.videoGen ?? resolveVideoProvider(config, logger);
  const aceClient = resolveAceClient(config, logger, overrides.aceClient);
  return {
    client: connection.client,
    ...(config.bridgeToken !== undefined ? { bridgeToken: config.bridgeToken } : {}),
    knowledge,
    recipes,
    logger,
    vault,
    allowRawPython: config.rawPython !== "off",
    yolo: config.yolo,
    // `core` exposes what `full` does, just not all of it up front.
    toolProfile: config.toolProfile === "core" ? "full" : config.toolProfile,
    ...(config.toolProfile === "core" ? { deferNonCoreTools: true } : {}),
    ...(config.buildLog === "on"
      ? {
          buildLog: createBuildRecorder({
            ...(config.buildLogDir !== undefined ? { dir: config.buildLogDir } : {}),
            maxRecords: config.buildLogMaxRecords,
            logger,
          }),
        }
      : {}),
    projectRoot: config.projectRoot,
    copilotReceipts: config.copilotReceipts,
    copilotReceiptsPath: config.copilotReceiptsPath,
    creativeRag,
    projectRag,
    imageGen,
    imageCacheDir: config.imageCacheDir,
    videoGen,
    videoCacheDir: config.videoCacheDir,
    videoGenTimeoutMs: config.videoGenTimeoutMs,
    aceClient,
  };
}
