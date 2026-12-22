import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { KnowledgeBase } from "../../src/knowledge/index.js";
import { createPackagePaths } from "../../src/packages/paths.js";
import { writePackageState } from "../../src/packages/state.js";
import { RecipeLibrary } from "../../src/recipes/loader.js";
import { TouchDesignerClient } from "../../src/td-client/touchDesignerClient.js";
import { managePackagesImpl, managePackagesSchema } from "../../src/tools/layer3/managePackages.js";
import type { ToolContext } from "../../src/tools/types.js";
import { silentLogger } from "../../src/utils/logger.js";

function tempRoot(): string {
  return mkdtempSync(join(tmpdir(), "tdmcp-manage-packages-errpaths-"));
}

function cleanup(path: string): void {
  rmSync(path, { recursive: true, force: true });
}

function makeCtx(): ToolContext {
  return {
    client: new TouchDesignerClient({
      baseUrl: "http://127.0.0.1:1",
      timeoutMs: 10,
      fetchImpl: vi.fn(async () => {
        throw new Error("TD should not be called by these error-path tests.");
      }) as unknown as typeof fetch,
    }),
    knowledge: new KnowledgeBase(),
    recipes: new RecipeLibrary(),
    logger: silentLogger,
  };
}

function textOf(result: Awaited<ReturnType<typeof managePackagesImpl>>): string {
  return result.content.map((item) => (item.type === "text" ? item.text : "")).join("\n");
}

const PLAN_ID = "plan_000000000000000000000001";

function writeInstalled(root: string): void {
  const paths = createPackagePaths({ rootDir: root });
  mkdirSync(paths.root, { recursive: true });
  writePackageState(paths, {
    version: 1,
    packages: [
      {
        id: "package-a",
        displayName: "Package A",
        sourceUrl: "https://github.com/example/package-a",
        ref: "v1",
        status: "imported",
        artifacts: [],
        bridgeTargetPath: "/project1/tdmcp_packages/package_a",
        warnings: [],
        installedAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    ],
  });
}

describe("manage_packages error paths", () => {
  it("requires a package_id for actions that address one package", async () => {
    const result = await managePackagesImpl(
      makeCtx(),
      managePackagesSchema.parse({ action: "info" }),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe("A `package_id` is required for package info.");
  });

  it("rejects an unknown package id for info", async () => {
    const result = await managePackagesImpl(
      makeCtx(),
      managePackagesSchema.parse({ action: "info", package_id: "does-not-exist" }),
    );
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe("Unknown package: does-not-exist");
  });

  it("refuses to reconcile a package that is not recorded as installed", async () => {
    const root = tempRoot();
    try {
      const result = await managePackagesImpl(
        makeCtx(),
        managePackagesSchema.parse({
          action: "reconcile",
          package_id: "package-a",
          packages_root: root,
        }),
      );
      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe("package-a is not recorded as installed.");
    } finally {
      cleanup(root);
    }
  });

  it("requires a plan_id when applying a reconciliation", async () => {
    const root = tempRoot();
    try {
      writeInstalled(root);
      const result = await managePackagesImpl(
        makeCtx(),
        managePackagesSchema.parse({
          action: "reconcile",
          package_id: "package-a",
          packages_root: root,
          dry_run: false,
        }),
      );
      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(
        "A `plan_id` from a reconciliation dry-run is required to apply.",
      );
    } finally {
      cleanup(root);
    }
  });

  it("refuses a plan_id on a reconciliation dry-run", async () => {
    const root = tempRoot();
    try {
      writeInstalled(root);
      const result = await managePackagesImpl(
        makeCtx(),
        managePackagesSchema.parse({
          action: "reconcile",
          package_id: "package-a",
          packages_root: root,
          dry_run: true,
          plan_id: PLAN_ID,
        }),
      );
      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe("A reconciliation dry-run does not accept `plan_id`.");
    } finally {
      cleanup(root);
    }
  });

  it("rejects a stale apply plan whose live check no longer matches", async () => {
    const root = tempRoot();
    try {
      writeInstalled(root);
      const checkPackageNamespace = vi.fn(async () => ({
        status: "planned" as const,
        // A different plan id than the one supplied by the caller => stale.
        plan_id: "plan_999999999999999999999999",
        expires_at: 1_000,
        package_id: "package-a",
        scope: "user" as const,
        intent: "prune" as const,
        classification: "aligned_owned" as const,
        actionable: true,
        resolved_target_path: "/project1/tdmcp_packages/package_a",
        marker: { matched: true as const, schema_version: 1 },
        candidates: [],
        warnings: [],
        deduplicated: false,
      }));
      const ctx = {
        ...makeCtx(),
        client: { checkPackageNamespace },
      } as unknown as ToolContext;

      const result = await managePackagesImpl(
        ctx,
        managePackagesSchema.parse({
          action: "reconcile",
          package_id: "package-a",
          packages_root: root,
          dry_run: false,
          reconcile_choice: "Delete",
          plan_id: PLAN_ID,
        }),
      );

      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain(
        "The reconciliation plan is stale or has no proved-owned target.",
      );
      expect(checkPackageNamespace).toHaveBeenCalledOnce();
    } finally {
      cleanup(root);
    }
  });
});
