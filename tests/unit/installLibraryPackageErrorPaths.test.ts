import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it } from "vitest";
import { KnowledgeBase } from "../../src/knowledge/index.js";
import { RecipeLibrary } from "../../src/recipes/loader.js";
import { TouchDesignerClient } from "../../src/td-client/touchDesignerClient.js";
import { installLibraryPackageImpl } from "../../src/tools/library/index.js";
import type { ToolContext } from "../../src/tools/types.js";
import { silentLogger } from "../../src/utils/logger.js";

const tempRoots: string[] = [];

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "tdmcp-install-library-errpaths-"));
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

function textOf(result: CallToolResult): string {
  return result.content
    .filter((c): c is { type: "text"; text: string } => c.type === "text")
    .map((c) => c.text)
    .join("\n");
}

function writePackageSource(dir: string): string {
  const src = join(dir, "srcpkg");
  mkdirSync(src, { recursive: true });
  writeFileSync(join(src, "tdmcp-component.json"), JSON.stringify({ id: "srcpkg" }), "utf8");
  return src;
}

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("install_library_package legacy dest_dir precedence", () => {
  it("rejects dest_dir combined with project scope", async () => {
    const dir = tempRoot();
    const src = writePackageSource(dir);
    const result = await installLibraryPackageImpl(makeCtx(), {
      source: src,
      dest_dir: join(dir, "legacy-dest"),
      scope: "project",
      project_dir: join(dir, "project"),
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(
      "dest_dir is a legacy explicit destination and cannot be combined with",
    );
  });

  it("rejects dest_dir combined with an explicit project_dir at user scope", async () => {
    const dir = tempRoot();
    const src = writePackageSource(dir);
    const result = await installLibraryPackageImpl(makeCtx(), {
      source: src,
      dest_dir: join(dir, "legacy-dest"),
      project_dir: join(dir, "project"),
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("cannot be combined with");
  });

  it("rejects dest_dir combined with a packages_root override", async () => {
    const dir = tempRoot();
    const src = writePackageSource(dir);
    const result = await installLibraryPackageImpl(makeCtx(), {
      source: src,
      dest_dir: join(dir, "legacy-dest"),
      packages_root: join(dir, "root-override"),
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("cannot be combined with");
  });

  it("rejects a missing package source before touching a destination", async () => {
    const dir = tempRoot();
    const result = await installLibraryPackageImpl(makeCtx(), {
      source: join(dir, "nope-does-not-exist"),
      dest_dir: join(dir, "legacy-dest"),
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("Package source not found:");
  });
});
