/**
 * Build the distributable, self-bootstrapping bridge package `.tox`.
 *
 *   npm run build:bridge-tox
 *
 * A `.tox` is TouchDesigner's proprietary serialization: it can only be written
 * from inside a live TD session, never in headless CI. So this is the maintainer's
 * ONE per-release step — after it, every end user installs the bridge by dragging
 * the `.tox` into a project and clicking **Install**: no Textport, no Preferences.
 *
 * The generated package is tag-pinned and self-bootstrapping — on the user's
 * machine it downloads `td/modules` from the matching release zip and starts the
 * bridge. Attach the resulting file to the GitHub Release for that tag.
 *
 * Two modes:
 *  - Bridge reachable (default): drives `install.export_package(...)` over
 *    `/api/exec`, so the maintainer never touches the Textport either. Requires
 *    ALLOW_EXEC enabled on that (trusted, local) TD.
 *  - Bridge offline: prints the exact tag-pinned Textport one-liner to paste once.
 *
 * Pass `--release <tag>` (or `--release` to use `v<package.json version>`) to
 * attach the freshly built `.tox` to that GitHub Release in the same command, via
 * `gh release upload`. This is the one maintainer step CI cannot do: a `.tox` can
 * only be serialized inside a live TD session, so it is built locally and uploaded
 * here rather than in the headless release workflow.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { TouchDesignerClient } from "../src/td-client/touchDesignerClient.js";
import { TdConnectionError } from "../src/td-client/types.js";
import { loadConfig, tdBaseUrl } from "../src/utils/config.js";
import { createLogger } from "../src/utils/logger.js";

const REPO_ZIP_BASE = "https://github.com/Pantani/tdmcp/archive/refs/tags";
/** The canonical release-asset name the docs link and the CI guard look for. */
const PACKAGE_ASSET_NAME = "tdmcp_bridge_package.tox";
const DEFAULT_OUT = `dist/${PACKAGE_ASSET_NAME}`;

/** Single-quote a value for safe copy-paste into a POSIX shell (handles spaces). */
function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

interface BuildToxOptions {
  out: string;
  repoZip: string;
  host?: string;
  port?: number;
  token?: string;
  /** GitHub Release tag to attach the built `.tox` to (via `gh release upload`). */
  release?: string;
}

/** Repo root, resolved from this script's location (scripts/ -> ..). */
function repoRoot(): string {
  return dirname(dirname(fileURLToPath(import.meta.url)));
}

function packageVersion(): string {
  const pkg = JSON.parse(readFileSync(join(repoRoot(), "package.json"), "utf8")) as {
    version?: unknown;
  };
  if (typeof pkg.version !== "string" || pkg.version.length === 0) {
    throw new Error("Could not read a version from package.json.");
  }
  return pkg.version;
}

function parseArgs(args: string[]): BuildToxOptions {
  const get = (flag: string): string | undefined => {
    const i = args.indexOf(flag);
    if (i === -1) return undefined;
    const value = args[i + 1];
    // Reject any following token that looks like a flag — including unknown ones
    // (`--out --foo`) — so a missing value never silently swallows the next flag.
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`Missing value for ${flag}.`);
    }
    return value;
  };

  const explicitPort = get("--port");
  const port = explicitPort === undefined ? undefined : Number(explicitPort);
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) {
    throw new Error(`Invalid --port value "${explicitPort}". Expected 1-65535.`);
  }

  // Pin the embedded bootstrap zip to the release being attached, not this
  // checkout's version: uploading a v0.14.0 package built from a v0.15.0 checkout
  // must still fetch v0.14.0 modules. `--repo-zip` remains the explicit override
  // for a deliberate mismatch.
  const release = parseReleaseFlag(args);
  const repoZip = get("--repo-zip") ?? `${REPO_ZIP_BASE}/${release ?? `v${packageVersion()}`}.zip`;
  const out = resolve(get("--out") ?? DEFAULT_OUT);
  // gh names the release asset after the uploaded file's basename, and the docs
  // download link + the CI guard both look for the canonical name. So when also
  // attaching, require that basename — any directory is still fine. This keeps a
  // custom --out fully supported for local-only builds without --release, and
  // avoids staging a copy that could clobber a file beside --out.
  if (release !== undefined && basename(out) !== PACKAGE_ASSET_NAME) {
    throw new Error(
      `--release uploads the file under its own basename, but the release asset must be ` +
        `"${PACKAGE_ASSET_NAME}" (the name the docs link and CI guard use). ` +
        `Use --out <dir>/${PACKAGE_ASSET_NAME} (any directory works), or drop --release for ` +
        `a local-only build with a custom name.`,
    );
  }
  return {
    out,
    repoZip,
    host: get("--host"),
    port,
    token: get("--token"),
    release,
  };
}

/**
 * `--release <tag>` names the GitHub Release to attach the `.tox` to. Bare
 * `--release` (no value, or followed by another flag) defaults to the tag that
 * matches this checkout, `v<package.json version>`.
 */
function parseReleaseFlag(args: string[]): string | undefined {
  const i = args.indexOf("--release");
  if (i === -1) return undefined;
  const value = args[i + 1];
  if (value === undefined || value.startsWith("--")) {
    return `v${packageVersion()}`;
  }
  return value;
}

/** The `install.export_package(...)` call shared by the exec path and the fallback. */
function exportCall(options: BuildToxOptions): string {
  return (
    `install.export_package(path=${JSON.stringify(options.out)}, ` +
    `modules_dir=None, repo_zip=${JSON.stringify(options.repoZip)})`
  );
}

/**
 * The lines a maintainer pastes into the Textport when the bridge is offline.
 * Prepends this checkout's `td/modules` to `sys.path` so `import mcp` works even
 * in a clean TD session with no Preferences module path set.
 */
function textportCommand(options: BuildToxOptions): string {
  const modulesDir = join(repoRoot(), "td", "modules");
  return [
    `import sys; sys.path.insert(0, ${JSON.stringify(modulesDir)})`,
    "from mcp import install",
    exportCall(options),
  ].join("\n");
}

/** The Python `install.export_package(...)` call driven over /api/exec. */
function exportScript(options: BuildToxOptions): string {
  return ["from mcp import install", exportCall(options)].join("\n");
}

function buildClient(options: BuildToxOptions): TouchDesignerClient {
  const config = loadConfig();
  const host = options.host ?? config.tdHost;
  const port = options.port ?? config.tdPort;
  return new TouchDesignerClient({
    baseUrl: tdBaseUrl({ ...config, tdHost: host, tdPort: port }),
    timeoutMs: Math.max(config.requestTimeoutMs, 60_000),
    token: options.token ?? config.bridgeToken,
    logger: createLogger("warn"),
  });
}

function reportSuccess(options: BuildToxOptions): void {
  const bytes = statSync(options.out).size;
  const tag =
    options.repoZip
      .split("/")
      .pop()
      ?.replace(/\.zip$/, "") ?? "the release";
  // When --release is set, uploadToRelease() handles (and reports) the attach, so
  // the manual "Next: attach" checklist would be redundant and misleading.
  const nextSteps = options.release
    ? [`  Attaching to release ${options.release} next (gh release upload).`]
    : [
        "  Next: attach this .tox to the GitHub Release for that tag, or re-run with",
        `  '--release ${tag}' to build and attach in one step. End users then:`,
        "    1. Download the .tox from the release.",
        "    2. Drag it from Finder/Explorer into the TouchDesigner network.",
        "    3. Click Install on the tdmcp_bridge_package COMP.",
        "  No Textport, no Preferences, no clone.",
      ];
  console.log(
    [
      "",
      `  ✓ Bridge package exported: ${options.out} (${(bytes / 1024).toFixed(1)} KiB)`,
      `    Tag-pinned to: ${options.repoZip}`,
      "",
      ...nextSteps,
      "",
      `  Release check: the zip URL above must resolve once ${tag} is pushed.`,
      "",
    ].join("\n"),
  );
}

/**
 * Attach the freshly built `.tox` to a GitHub Release with `gh release upload`.
 * `parseArgs` has already guaranteed `out`'s basename is the canonical asset name,
 * so gh uploads it under the name the docs link and CI guard expect.
 */
function uploadToRelease(release: string, out: string): void {
  console.log(`[build:bridge-tox] Attaching ${out} to release ${release} ...`);
  try {
    execFileSync("gh", ["release", "upload", release, out, "--clobber"], {
      stdio: "inherit",
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.error(
      [
        "",
        `[tdmcp] Built the .tox but could not attach it to release ${release} (${reason}).`,
        "  Confirm the GitHub CLI is installed and authenticated (`gh auth status`),",
        `  that the release exists, then attach it manually:`,
        "",
        `       gh release upload ${shellQuote(release)} ${shellQuote(out)} --clobber`,
        "",
      ].join("\n"),
    );
    process.exitCode = 1;
  }
}

/**
 * The bridge is reachable but `/api/exec` is gated off (`TDMCP_BRIDGE_ALLOW_EXEC=0`),
 * so the export cannot be driven remotely. Point the maintainer at the two ways to
 * unblock this one-time build without lowering the gate behind their back.
 */
function reportExecDisabled(options: BuildToxOptions): void {
  const attach = options.release
    ? [
        `  Then attach it with:`,
        "",
        `       gh release upload ${shellQuote(options.release)} ${shellQuote(options.out)} --clobber`,
        "",
      ]
    : [];
  console.error(
    [
      "",
      "[tdmcp] Bridge reachable but arbitrary exec is disabled (TDMCP_BRIDGE_ALLOW_EXEC=0),",
      "[tdmcp] so the .tox cannot be built over /api/exec. Choose one:",
      "",
      "  • Enable exec and re-run this: turn ON 'Allow Exec' on the tdmcp_bridge_package",
      "    COMP (then Reinstall), or relaunch TD with TDMCP_BRIDGE_ALLOW_EXEC=1 set.",
      "",
      "  • Or paste these lines ONCE into the Textport (Dialogs -> Textport and DATs):",
      "",
      ...textportCommand(options)
        .split("\n")
        .map((line) => `       ${line}`),
      "",
      `  It writes the package to ${options.out}.`,
      ...attach,
    ].join("\n"),
  );
}

function reportOffline(options: BuildToxOptions, reason: string): void {
  console.error(
    [
      "",
      `[tdmcp] Bridge not reachable (${reason}).`,
      "[tdmcp] A .tox can only be serialized from a live TouchDesigner session.",
      "",
      "  Either start TD with the bridge (ALLOW_EXEC enabled) and re-run this,",
      "  or paste these lines ONCE into the Textport (Dialogs -> Textport and DATs):",
      "",
      ...textportCommand(options)
        .split("\n")
        .map((line) => `       ${line}`),
      "",
      `  It writes the package to ${options.out}. Then attach that .tox to the release.`,
      "",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const client = buildClient(options);
  console.log(`[build:bridge-tox] Target bridge: ${client.endpoint}`);
  console.log(`[build:bridge-tox] Exporting -> ${options.out}`);

  try {
    await client.getInfo();
  } catch (err) {
    // Only a genuine connection failure means "offline". API/timeout/back-pressure
    // errors are real bridge faults and must surface, not hide behind the fallback.
    if (err instanceof TdConnectionError) {
      reportOffline(options, err.message);
      process.exitCode = 1;
      return;
    }
    throw err;
  }

  // Remove any stale artifact first so the post-export existsSync check can only
  // pass on a freshly written file, never on a leftover from an earlier run.
  rmSync(options.out, { force: true });
  try {
    await client.executePythonScript(exportScript(options), true);
  } catch (err) {
    // Exec gated off is an expected, actionable state — not a crash. Surface the
    // two ways to unblock it instead of a raw stack trace. Match the gate's own
    // message, not any "ALLOW_EXEC" substring: the bridge wraps failures in a
    // traceback that echoes --out, so a path could otherwise false-match.
    const message = err instanceof Error ? err.message : String(err);
    if (/Forbidden: arbitrary code execution is disabled/.test(message)) {
      reportExecDisabled(options);
      process.exitCode = 1;
      return;
    }
    throw err;
  }
  if (!existsSync(options.out)) {
    throw new Error(
      `The bridge reported no error but ${options.out} was not written. ` +
        "Confirm the TD process can write that path and that ALLOW_EXEC is enabled.",
    );
  }
  reportSuccess(options);
  if (options.release) {
    uploadToRelease(options.release, options.out);
  }
}

main().catch((err) => {
  console.error("[build:bridge-tox] FAILED:", err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
