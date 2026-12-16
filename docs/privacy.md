---
title: Privacy policy
description: "tdmcp runs on your own machine, collects no personal data and has no telemetry. It contacts an outside service only when you use a feature that needs one."
aside: false
---

# Privacy policy

_Last updated: 15 December 2026_

## Summary

**tdmcp does not collect any personal data.** It runs on your own machine, requires no
tdmcp account, and contains no telemetry or analytics. It sends nothing to the author.
Some optional features contact an outside service when you use them, and AI image and
video generation through fal.ai sends that service your prompt. They are listed under
[Network activity](#network-activity). The only thing tdmcp stores without being asked
is a local build log on your own disk, described below, which you can turn off.

## What tdmcp is

tdmcp is a local [Model Context Protocol](/reference/architecture) server plus a
small Python **bridge** that runs inside your own [TouchDesigner](https://derivative.ca)
process. tdmcp has no hosted service of its own: you install it next to
TouchDesigner on your own computer, and your AI client (Claude Desktop, Claude
Code, Codex or Cursor) launches the local server.

## Data we collect

**None.** tdmcp has:

- no user accounts, sign-in, or authentication of its own;
- no telemetry, analytics, or usage tracking;
- no crash or error reporting sent anywhere.

## Network activity

tdmcp makes **no automatic or background network calls** of its own, and never
sends anything to the author, to Anthropic, or to any analytics or telemetry
service. Its normal activity is local HTTP requests to your **own** TouchDesigner
bridge at `127.0.0.1:9980` (the host and port are user-configurable via
`TDMCP_TD_HOST` / `TDMCP_TD_PORT`).

tdmcp connects to anything else only when **you use a feature that needs it**:

- **AI images and video.** Off by default. With the `fal` provider, tdmcp sends
  [fal.ai](https://fal.ai) your prompt, the generation settings, your API key and, if you
  give one, the starting image. With the `comfyui` provider, your prompt, the
  generation settings and any starting image go to the ComfyUI server you configure, which is on your own machine by default.
- **AI music.** Off by default. Prompts and lyrics go to the ACE-Step server you
  configure, which is on your own machine by default.
- **Built-in AI copilot.** It sends your messages to the language-model endpoint set in
  `TDMCP_LLM_BASE_URL`, which defaults to a **local** runtime on `127.0.0.1:11434` (for
  example Ollama). If you set a remote endpoint, your messages go there.
- **Telegram.** If you set up the Telegram copilot, messages pass through the Telegram
  Bot API.
- **Shader imports.** `import_shadertoy` and `import_isf_shader` fetch the shader from
  `shadertoy.com` or from the exact URL you pass. `TDMCP_OFFLINE=1` disables
  `import_shadertoy`.
- **Packages and reference libraries.** Installing a package, or syncing Creative RAG or
  Project RAG, downloads from GitHub, museum collections and the other sources you select.
- **Networks that connect to a service.** Some tools build TouchDesigner networks that
  contact a service you choose, such as a cloud AI model, Google Sheets or map tiles. Those
  networks send whatever you route into them.

Files you ask tdmcp to write, such as recipes, presets, snapshots, generated media and
[vault](/reference/tools) exports, are saved to your own disk. tdmcp uploads a file only
when you pass it to a feature that needs it, such as a starting image for a video.

tdmcp also keeps a **local build log** in `~/.tdmcp/builds`: a private record of each
network it finishes (tool name and arguments, node types and parameters, wiring,
warnings, errors and a preview image), so your past work can be found again. It stays
on your machine and is never sent anywhere. Secret-looking values are redacted before
they are written, and only the newest 1,000 builds are kept. Set `TDMCP_BUILD_LOG=off`
to turn it off, and delete that folder to remove what it recorded.

## Your AI client

When you describe a visual, your prompt and the AI's responses are processed by the
**AI client you chose** (for example Claude Desktop) under **that client's own
privacy policy**. tdmcp is not the data controller for those prompts and adds no
data collection of its own on top of your client.

## Third parties

tdmcp ships **no third-party SDKs, trackers, or analytics**. npm and GitHub are
distribution channels for the software and operate under their own privacy
policies. tdmcp contacts other third-party services only when you use a feature that
needs them, and sends only what that feature requires. What each service does with it is
covered by that service's own privacy policy. See [Network activity](#network-activity).

## Security

The TouchDesigner bridge executes Python inside your own TouchDesigner process and
listens on port `9980` on all network interfaces, so run it only on a trusted network. You
stay in control of access:

- keep arbitrary code-execution endpoints closed by default unless you explicitly
  set `TDMCP_BRIDGE_ALLOW_EXEC=1` inside TouchDesigner, and
- require a bearer token by setting `TDMCP_BRIDGE_TOKEN` on both the server and
  TouchDesigner when the bridge is reachable beyond a trusted local machine.

See the [architecture reference](/reference/architecture) and
[environment variables](/reference/environment) for the full security model.

## Data retention and deletion

Because the author receives no data from tdmcp, there is nothing for us to store,
retain, or delete. For anything you sent to an outside service, such as fal.ai, use that
service's own deletion options. Removing the extension removes the software; any local
files you created remain under your control on your own disk.

## Contact

Questions about this policy? Please open an issue at
[github.com/Pantani/tdmcp/issues](https://github.com/Pantani/tdmcp/issues).

## Changes

If this policy changes, the updated version will be published on this page with a
new "last updated" date above.
