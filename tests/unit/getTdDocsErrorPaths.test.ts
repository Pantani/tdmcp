import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { TdOfflineHelpResolver } from "../../src/knowledge/sources/tdOfflineHelp.js";
import type { TdDocsSourceLookup } from "../../src/knowledge/tdDocsTypes.js";
import { getTdDocsImpl, getTdDocsOutputSchema } from "../../src/tools/layer3/getTdDocs.js";
import { makeTdServer } from "../helpers/tdMock.js";
import { makeCtx, textOf } from "../helpers/tdToolTestUtils.js";

const server = makeTdServer();
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  server.resetHandlers();
  vi.restoreAllMocks();
});
afterAll(() => server.close());

function unavailableLookup(source: "installed-offline" | "web"): TdDocsSourceLookup {
  return {
    status: "source_unavailable",
    candidates: [],
    warnings: [],
    source,
    cache: "not_applicable",
  };
}

describe("get_td_docs error paths", () => {
  it("returns a friendly MCP error (not a throw) when a resolver rejects", async () => {
    const resolver = {
      resolveInstalled: vi.fn(async () => {
        throw new Error("corpus index is corrupt");
      }),
      resolveWeb: vi.fn(async () => unavailableLookup("web")),
    } satisfies Pick<TdOfflineHelpResolver, "resolveInstalled" | "resolveWeb">;

    const result = await getTdDocsImpl(
      makeCtx(),
      { query: "noiseTOP", source: "installed" },
      resolver,
    );

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("TouchDesigner documentation lookup failed");
    expect(textOf(result)).toContain("corpus index is corrupt");
  });

  it("reports source_unavailable when the only forced source cannot be reached", async () => {
    const resolver = {
      resolveInstalled: vi.fn(async () => unavailableLookup("installed-offline")),
      resolveWeb: vi.fn(async () => unavailableLookup("web")),
    } satisfies Pick<TdOfflineHelpResolver, "resolveInstalled" | "resolveWeb">;

    const result = await getTdDocsImpl(
      makeCtx(),
      { query: "noiseTOP", source: "installed" },
      resolver,
    );
    const output = getTdDocsOutputSchema.parse(result.structuredContent);

    expect(result.isError).not.toBe(true);
    expect(output.status).toBe("source_unavailable");
    expect(output.provenance.sources_attempted).toEqual(["installed-offline"]);
    // A forced installed source must not fall back to embedded or web.
    expect(resolver.resolveWeb).not.toHaveBeenCalled();
    expect(textOf(result)).toContain("TouchDesigner docs source_unavailable");
  });

  it("rejects a control character in the section selector as invalid input", async () => {
    const resolver = {
      resolveInstalled: vi.fn(),
      resolveWeb: vi.fn(),
    } satisfies Pick<TdOfflineHelpResolver, "resolveInstalled" | "resolveWeb">;

    const result = await getTdDocsImpl(
      makeCtx(),
      { query: "noiseTOP", section: "Over\u0007view" },
      resolver,
    );

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("Invalid get_td_docs input");
    // Validation fails before any source is consulted.
    expect(resolver.resolveInstalled).not.toHaveBeenCalled();
  });
});
