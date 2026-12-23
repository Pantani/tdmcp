# v0.15.2 release preparation

Date: 2026-12-23
Target version: 0.15.2
Branch: Pantani/v0-15-2-fixes-ad589a
Release commit: 6971a0a (on the branch)
Base: origin/main @ fb9ae28
Release PR: https://github.com/Pantani/tdmcp/pull/190

## Shipped in v0.15.2

- **Fixed — `arrange_network` on networks that contain the bridge**
  ([#187](https://github.com/Pantani/tdmcp/pull/187)). Recursive annotation-aware arrange
  was returning 403 for the whole request (bridge COMP in the plan) and was treating the
  COMPs inside each annotation as networks to arrange (spurious "recursive layout exceeds
  network cap"). Both are fixed; the inside of the bridge COMP is skipped and listed.
- **Fixed — installer no longer fails with `CERTIFICATE_VERIFY_FAILED` on affected macOS
  builds** ([#189](https://github.com/Pantani/tdmcp/pull/189)). Some TouchDesigner builds
  (e.g. 2025.33230) look for HTTPS certificates in a folder that doesn't exist; `.tox`
  Install and `td/bootstrap.py` now fall back to TouchDesigner's bundled certificates and
  still verify them.
- **Security — `POST /api/layout` is covered by the bridge self-guard**
  ([#187](https://github.com/Pantani/tdmcp/pull/187)). Layout requests can't move nodes
  inside the bridge's own component either; the bridge COMP itself can still be moved.

No new tools. No breaking tool-API change against v0.15.1. API surface pinned at 515 tools.

## Release prep changes

- Version bumped to `0.15.2` in: `package.json`, `package-lock.json`, `mcpb/manifest.json`,
  `server.json`, `safeskill.manifest.json`, `td/modules/utils/version.py`,
  `src/tools/layer3/getTdInfo.ts` (`EXPECTED_BRIDGE_VERSION`).
- Install one-liners / bootstrap zip pins moved to `v0.15.2` in: `td/bootstrap.py`,
  `td/modules/mcp/install.py`, `td/README.md`, `README.md`, `llms-install.md`,
  `tdmcp-install-prompt.md`, `docs/guide/install.md`, `docs/pt/guide/install.md`,
  `docs/guide/codex.md`, `docs/pt/guide/codex.md`, `docs/guide/local-copilot.md`,
  `docs/pt/guide/local-copilot.md`, `docs/reference/bridge-api.md`.
- `CHANGELOG.md`: `[Unreleased]` closed into `## [0.15.2] - 2026-12-23` with PR links;
  compare-link block updated.
- `docs/ROADMAP.md`: new **v0.15.2** section at the top of the current release line;
  v0.15.1 marked as fully published on npm.
- `docs/reference/architecture.md` + `docs/pt/reference/architecture.md` +
  `docs/reference/bridge-api.md`: stale "In v0.15.1, `POST /api/layout` isn't covered"
  claims rewritten to "since v0.15.2".
- `docs/guide/troubleshooting.md` + `docs/pt/guide/troubleshooting.md`: cert-fix note
  points at v0.15.2's `.tox`.
- `api-surface/baseline.json` moved to 0.15.2 via `npm run api:update` (no acknowledged
  breaks).

Historical "Added in v0.15.1 / Since v0.15.1" references in reference docs and guides were
left as-is on purpose: they describe when those features landed, not the current version.

## Validation evidence

- **PASS — typecheck:** `npm run typecheck` (tsc --noEmit).
- **PASS — lint:** `npm run lint` (biome check).
- **PASS — tests:** `npm test` reports 6798 passing / 1 skipped; 3 files flake under 750-worker
  contention (kinectWallHarpBridgeScript, createJfaVoronoi, createInteractiveProjectionMapping,
  toolsLayer3 — different ones per run) and all pass in isolation. No code regressions.
- **PASS — recipes:** `npm run validate:recipes` — 60/60 valid.
- **PASS — python bridge:** `npm run test:bridge`.
- **PASS — build:** `npm run build`.
- **PASS — py_compile:** `python3 -m py_compile td/bootstrap.py td/modules/utils/version.py td/modules/mcp/install.py`.
- **PASS — api-surface:** `npm run api:check` — 515 tools and ToolContext compatible with
  the 0.15.2 baseline.

## Held back

Nothing. Both open bridge fixes on top of v0.15.1 ship in v0.15.2.

## Publication boundary

- No tag was pushed from this branch. Matching the v0.15.1 pattern, the `v0.15.2` tag is
  placed on the merge commit after PR #190 merges to main.
- GitHub Release + `.tox` attachment are cut post-merge, by the maintainer.
- npm publication is intentionally left to the package owner.
