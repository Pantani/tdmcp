import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ensureOllamaUp,
  isLocalOllama,
  persistResumeTurn,
  resolveResumeSession,
  runChat,
} from "../../src/cli/chat.js";
import { KnowledgeBase } from "../../src/knowledge/index.js";
import type { LlmClient } from "../../src/llm/client.js";
import { RecipeLibrary } from "../../src/recipes/loader.js";
import { TouchDesignerClient } from "../../src/td-client/touchDesignerClient.js";
import type { ToolContext } from "../../src/tools/types.js";
import { loadConfig } from "../../src/utils/config.js";
import { silentLogger } from "../../src/utils/logger.js";

const tempRoots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "tdmcp-chat-errpaths-"));
  tempRoots.push(root);
  return root;
}

function makeCtx(): ToolContext {
  return {
    client: new TouchDesignerClient({ baseUrl: "http://127.0.0.1:9", timeoutMs: 500 }),
    knowledge: new KnowledgeBase(),
    recipes: new RecipeLibrary(),
    logger: silentLogger,
  };
}

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
  vi.restoreAllMocks();
});

describe("tdmcp chat error paths", () => {
  it("exits non-zero and prints help text to stderr for an unknown flag", async () => {
    const previousExitCode = process.exitCode;
    process.exitCode = undefined;
    let stderr = "";
    let stdout = "";
    try {
      await runChat(["--not-a-real-flag"], {
        loadConfig: () => loadConfig({}),
        createLogger: () => silentLogger,
        buildToolContext: () => makeCtx(),
        writeStderr: (chunk) => {
          stderr += chunk;
        },
        writeStdout: (chunk) => {
          stdout += chunk;
        },
      });
      expect(process.exitCode).toBe(1);
      expect(stderr).toContain("tdmcp chat:");
      expect(stderr).toContain("Usage: tdmcp chat");
      // The failed parse must short-circuit before any server/browser work.
      expect(stdout).toBe("");
    } finally {
      process.exitCode = previousExitCode;
    }
  });

  it("warns and starts empty when a corrupt session cannot be resumed", () => {
    const root = tempRoot();
    const sessionPath = join(root, "broken-session.json");
    writeFileSync(sessionPath, "{ this is : not valid json", "utf8");
    const config = loadConfig({});
    let warning = "";

    const result = resolveResumeSession(
      config,
      sessionPath,
      { readOnly: false, creative: false },
      (msg) => {
        warning += msg;
      },
    );

    expect(warning).toContain("Could not resume session");
    expect(result.messages).toEqual([]);
    // The unchanged config is handed back so the chat still boots.
    expect(result.config.llmModel).toBe(config.llmModel);
  });

  it("warns instead of throwing when the session file cannot be written", () => {
    // A directory at the session path forces writeFileSync to fail with EISDIR.
    const root = tempRoot();
    const config = loadConfig({});
    let warning = "";

    persistResumeTurn(root, config, [{ role: "user", content: "hi" }], (msg) => {
      warning += msg;
    });

    expect(warning).toContain("Could not save session");
  });

  it("identifies only the local Ollama default endpoint", () => {
    expect(isLocalOllama("http://127.0.0.1:11434/v1")).toBe(true);
    expect(isLocalOllama("http://localhost:11434")).toBe(true);
    expect(isLocalOllama("http://0.0.0.0:11434/v1")).toBe(true);
    expect(isLocalOllama("https://api.openai.com/v1")).toBe(false);
    expect(isLocalOllama("http://127.0.0.1:1234/v1")).toBe(false);
  });

  it("does not auto-start a remote endpoint even when auto-start is on", async () => {
    const client = {
      health: vi.fn(async () => ({ ok: false, detail: "unreachable" })),
    } as unknown as LlmClient;
    const lines: string[] = [];

    const up = await ensureOllamaUp(client, "https://llm.remote/v1", true, (msg) =>
      lines.push(msg),
    );

    expect(up).toBe(false);
    // Remote endpoints are never managed, so no "starting it" line is printed.
    expect(lines.join("\n")).not.toContain("starting it");
    expect(client.health).toHaveBeenCalledTimes(1);
  });

  it("returns false without probing when auto-start is disabled and the endpoint is down", async () => {
    const client = {
      health: vi.fn(async () => ({ ok: false, detail: "unreachable" })),
    } as unknown as LlmClient;

    const up = await ensureOllamaUp(client, "http://127.0.0.1:11434/v1", false, () => {});

    expect(up).toBe(false);
    expect(client.health).toHaveBeenCalledTimes(1);
  });

  it("reports ready without starting anything when the endpoint is already healthy", async () => {
    const client = {
      health: vi.fn(async () => ({ ok: true, modelReady: true, detail: "ready" })),
    } as unknown as LlmClient;
    const lines: string[] = [];

    const up = await ensureOllamaUp(client, "http://127.0.0.1:11434/v1", true, (msg) =>
      lines.push(msg),
    );

    expect(up).toBe(true);
    expect(lines).toEqual([]);
  });
});
