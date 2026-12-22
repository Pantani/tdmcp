import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { describe, expect, it } from "vitest";
import { KnowledgeBase } from "../../src/knowledge/index.js";
import { draftRecipeFromTutorialImpl } from "../../src/tools/layer3/draftRecipeFromTutorial.js";
import type { ToolContext } from "../../src/tools/types.js";
import { silentLogger } from "../../src/utils/logger.js";

function makeCtx(): ToolContext {
  return {
    knowledge: new KnowledgeBase(),
    logger: silentLogger,
  } as unknown as ToolContext;
}

function textOf(result: CallToolResult): string {
  return result.content
    .filter((c): c is { type: "text"; text: string } => c.type === "text")
    .map((c) => c.text)
    .join("\n");
}

function structured<T>(result: CallToolResult): T {
  return (result as { structuredContent?: T }).structuredContent as T;
}

describe("draft_recipe_from_tutorial error paths", () => {
  it("returns an MCP error for invalid input instead of throwing", () => {
    const result = draftRecipeFromTutorialImpl(makeCtx(), { name: "   " });

    expect(result.isError).toBe(true);
    // errorResult serializes its data payload into the text as a JSON code fence.
    const text = textOf(result);
    expect(text).toContain("Invalid draft_recipe_from_tutorial input");
    expect(text).toContain('"issues"');
  });

  it("rejects an unknown tutorial with name and suggestions", () => {
    const result = draftRecipeFromTutorialImpl(makeCtx(), {
      name: "definitely-not-a-real-tutorial-id",
    });

    expect(result.isError).toBe(true);
    const text = textOf(result);
    expect(text).toContain('Unknown tutorial "definitely-not-a-real-tutorial-id"');
    expect(text).toContain('"name": "definitely-not-a-real-tutorial-id"');
    expect(text).toContain('"suggestions"');
  });

  it("returns a non-error structured result when strict is false and the chain is not draftable", () => {
    // Pick a real embedded tutorial that resolves but cannot yield a 2+ operator chain,
    // so the not-draftable path is exercised in the non-strict (non-error) branch.
    const ctx = makeCtx();
    const tutorialId = ctx.knowledge.listTutorials()[0]?.id;
    expect(tutorialId).toBeTruthy();

    const result = draftRecipeFromTutorialImpl(ctx, {
      name: tutorialId as string,
      // A family that no operator in the tutorial text belongs to starves extraction.
      family: "ZZZNONEXISTENT",
      strict: false,
    });

    expect(result.isError).not.toBe(true);
    const data = structured<{
      valid: boolean;
      draftable: boolean;
      unsupportedReasons: string[];
      nextToolHints: string[];
    }>(result);
    expect(data.valid).toBe(false);
    expect(data.draftable).toBe(false);
    expect(data.unsupportedReasons.length).toBeGreaterThan(0);
    expect(data.nextToolHints).toContain("draft_recipe_from_operator_chain");
    expect(textOf(result)).toContain("does not contain enough operator references");
  });
});
