# MindDesigner (tdmcp) — TouchDesigner MCP server

[![CI](https://github.com/Pantani/tdmcp/actions/workflows/ci.yml/badge.svg)](https://github.com/Pantani/tdmcp/actions/workflows/ci.yml)
[![Docs](https://github.com/Pantani/tdmcp/actions/workflows/docs.yml/badge.svg)](https://pantani.github.io/tdmcp/)
[![codecov](https://codecov.io/gh/Pantani/tdmcp/branch/main/graph/badge.svg)](https://codecov.io/gh/Pantani/tdmcp)
[![npm version](https://img.shields.io/npm/v/@dpantani/tdmcp?logo=npm&color=cb3837)](https://www.npmjs.com/package/@dpantani/tdmcp)
[![Node.js](https://img.shields.io/node/v/@dpantani/tdmcp?logo=nodedotjs&color=339933)](https://nodejs.org)
[![MCP server](https://img.shields.io/badge/MCP-server-000?logo=modelcontextprotocol&logoColor=white)](https://modelcontextprotocol.io)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![tdmcp MCP server](https://glama.ai/mcp/servers/Pantani/tdmcp/badges/score.svg)](https://glama.ai/mcp/servers/Pantani/tdmcp)

**tdmcp is a [Model Context Protocol](https://modelcontextprotocol.io) (MCP) server
for [TouchDesigner](https://derivative.ca)** — build TouchDesigner from plain
language. You describe a visual to an AI assistant (Claude, Claude Code, Cursor,
Codex); the AI builds the actual network of nodes inside your project, checks it
for errors, and shows you a preview.

> *"Create a feedback tunnel from noise with blur and displace, then add bloom and
> output it to a window."*

…and the nodes appear, wired up, in your `/project1`.

It works because it pairs two things every other tool was missing:

- **Real knowledge** — an embedded reference of 629 operators, 68 Python classes,
  workflow patterns, GLSL techniques and tutorials, so the AI uses real
  TouchDesigner operators instead of guessing.
- **Real execution** — a small **bridge** running inside TouchDesigner that
  actually creates, connects, inspects and previews nodes — with a
  create → verify → preview loop so the AI can see and fix its own work. Every
  generated network is auto-arranged into a readable left→right layout.

## 📖 Documentation

Full guides and reference live on the **docs site → <https://pantani.github.io/tdmcp/>**

| For artists / musicians | For developers |
| --- | --- |
| [What is tdmcp?](https://pantani.github.io/tdmcp/guide/what-is-tdmcp) | [Architecture](https://pantani.github.io/tdmcp/reference/architecture) |
| [Install (no terminal)](https://pantani.github.io/tdmcp/guide/install) | [Tools reference](https://pantani.github.io/tdmcp/reference/tools) |
| [Your first visual](https://pantani.github.io/tdmcp/guide/first-visual) | [Environment variables](https://pantani.github.io/tdmcp/reference/environment) |
| [Shader Park](https://pantani.github.io/tdmcp/guide/shader-park) | [CLI & local copilot](https://pantani.github.io/tdmcp/reference/cli) |
| [Prompt cookbook](https://pantani.github.io/tdmcp/guide/prompt-cookbook) | [Bridge & REST API](https://pantani.github.io/tdmcp/reference/bridge-api) |
| [AI images & video](https://pantani.github.io/tdmcp/guide/ai-media) | [API stability](https://pantani.github.io/tdmcp/reference/API_STABILITY) |
| [Recipe gallery](https://pantani.github.io/tdmcp/guide/recipes) | [Roadmap](docs/ROADMAP.md) |
| [Troubleshooting](https://pantani.github.io/tdmcp/guide/troubleshooting) | [Deployment](docs/DEPLOYMENT.md) |

🇧🇷 **Portuguese documentation:** <https://pantani.github.io/tdmcp/pt/>

## How it works

Three pieces talk to each other on your computer:

```
   You + your AI            tdmcp server               TouchDesigner
  (Claude / Cursor)   ─▶   (a small program)    ─▶   (the bridge inside TD)
   "make a feedback                                      builds real nodes
    tunnel from noise"                                   in /project1
```

1. **Your AI assistant** — where you type what you want.
2. **The tdmcp server** — a small Node program that gives the AI a set of
   TouchDesigner "tools" and the operator knowledge base. You install it once.
3. **The bridge** — a tiny piece that runs *inside* TouchDesigner so the server
   can actually drive it. You switch it on once per machine.

## What you'll need

- **[TouchDesigner](https://derivative.ca/download)** — the free non-commercial
  edition is fine.
- An MCP-capable AI assistant: **Claude Desktop** (easiest), **Claude Code**,
  **Codex**, or **Cursor**.

Node.js is only needed for the build-from-source path (**[Node 22+](https://nodejs.org)**).
The one-click Claude Desktop extension needs nothing extra — the server is bundled
inside the `.mcpb` extension file.

## Get started

You set up **two sides**: your **AI** (so it gets the tdmcp tools) and
**TouchDesigner** (so the AI can drive it).

**🤖 Easiest — let your AI install it.** Using **Claude Code**, **Codex**, or
**Cursor**? Paste this one message in:

```text
Install and connect tdmcp for me using the official install guide:
https://pantani.github.io/tdmcp/guide/install
Do every step yourself; only stop when you need me to do the TouchDesigner bridge step.
```

It clones, builds and wires everything up; the only manual step is pasting one
line into TouchDesigner (Step 2 below).

**🟢 Claude Desktop — one-click `.mcpb` (no terminal, no Node).** Download
**[tdmcp.mcpb](https://github.com/Pantani/tdmcp/releases/latest/download/tdmcp.mcpb)**,
then in Claude Desktop open **Settings → Extensions** and install it (drag it in or
**Install from file**). Leave host/port at `127.0.0.1` / `9980`. Full walkthrough:
[the install guide](https://pantani.github.io/tdmcp/guide/install).

**🛠️ Claude Code / Codex / Cursor — build from source.**

```bash
git clone https://github.com/Pantani/tdmcp.git
cd tdmcp
npm run setup   # installs, builds, and prints the exact line to connect your client
```

### Turn on the bridge inside TouchDesigner (everyone)

**Easiest — no Textport.** Download
[**tdmcp_bridge_package.tox**](https://github.com/Pantani/tdmcp/releases/latest/download/tdmcp_bridge_package.tox)
from the latest release, drag it into your `/project1` network, and click
**Install** on the component. The package self-bootstraps and starts the bridge on
port 9980. ✅

<details>
<summary>Prefer a one-line Textport command?</summary>

Open the **Textport** (`Dialogs → Textport and DATs`), paste this **one line** and
press Enter:

```python
import urllib.request; exec(urllib.request.urlopen("https://github.com/Pantani/tdmcp/raw/v0.15.2/td/bootstrap.py").read().decode())
```

If you get `HTTP Error 404`, that version's tag is still being published. Replace the
version in the URL with the one on the
[latest release](https://github.com/Pantani/tdmcp/releases/latest) page and paste it again.

You should see `[tdmcp] bridge running on port 9980 (/project1/tdmcp_bridge)`.

</details>

If either one fails with `CERTIFICATE_VERIFY_FAILED` on macOS, see
[this fix](https://pantani.github.io/tdmcp/guide/troubleshooting#certificate-verify-failed).

Either way it's safe and reversible — it adds one tidy component; remove it later
with `from mcp import install; install.uninstall()`. Other install methods (module
path, terminal, Palette package) are in the
[bridge docs](https://pantani.github.io/tdmcp/reference/bridge-api).

### Make something

With TouchDesigner open and your AI connected, ask in plain language:

> *"Create an audio-reactive particle galaxy and show me a preview."*

The AI builds the network, checks it for errors, and returns a thumbnail. Iterate:
*"make it warmer," "add a feedback trail," "output it fullscreen."* More ideas in
the [prompt cookbook](https://pantani.github.io/tdmcp/guide/prompt-cookbook).

> **Not connecting?** The two most common fixes: make sure the bridge is on
> (`curl http://127.0.0.1:9980/api/info` returns JSON), and **restart your AI
> client** after adding the server. Full
> [troubleshooting](https://pantani.github.io/tdmcp/guide/troubleshooting).

## What you can do

**514 tools** across three layers, plus foundation primitives, CLI automation,
library/packaging, AI session memory and
Obsidian vault integrations — from one-line artist generators
(`create_feedback_network`, `create_audio_reactive`, `create_particle_system`,
`create_generative_art`, …) to building blocks (`create_control_panel`,
`animate_parameter`, `create_external_io` for OSC/MIDI/DMX/NDI, …) down to
atomic node CRUD and inspection. Many systems arrive **already playable**, with
a control panel you can tweak, preset, or map to a controller. See the full,
always-current
[tools reference](https://pantani.github.io/tdmcp/reference/tools) and the
[recipe gallery](https://pantani.github.io/tdmcp/guide/recipes).

## Optional: AI images, video and music

Turn a prompt into a backdrop or a soundtrack, then play it live. Images use
[fal.ai](https://fal.ai), video uses fal.ai or your own ComfyUI server, and music uses a
local ACE-Step 1.5 server. All of it is off by default, and none of it has been tested
against a live service yet. Setup:
[AI images & video](https://pantani.github.io/tdmcp/guide/ai-media) ·
[Music with ACE-Step](https://pantani.github.io/tdmcp/guide/ace-step).

## Optional: Creative RAG

A local, opt-in creative repertoire of open-licensed artworks/artists/techniques
the AI can search for inspiration. Off by default. Repertoire, not policy — no
bridge, DMX or Python exec. Enable with `TDMCP_RAG_ENABLED=1` plus a local
[Ollama](https://ollama.com) install, then `tdmcp creative-rag {sync|index|search}`.
Full guide: [docs/CREATIVE_RAG.md](docs/CREATIVE_RAG.md).

## Security

The bridge runs inside your TouchDesigner process and listens on port `9980` on all
interfaces, so run it only on a trusted network.

- **Other machines:** refused unless you set both `TDMCP_BRIDGE_ALLOW_LAN=1` and
  `TDMCP_BRIDGE_TOKEN` in TouchDesigner.
  Some TouchDesigner builds don't report the caller's address, and there this check
  doesn't apply.
- **Arbitrary Python:** those endpoints stay closed unless you set
  `TDMCP_BRIDGE_ALLOW_EXEC=1` in TouchDesigner.
- **Authentication:** set the same `TDMCP_BRIDGE_TOKEN` on the server and in TouchDesigner
  to reject requests without it. If you use the `.tox` package, set its **Token**
  parameter before you click **Install**.

The two `ALLOW` settings are on when the value is `1`, `true`, `yes` or `on`, in any case.
The package's **Install** button changes two of these settings for the running
TouchDesigner process: a filled **Token** replaces `TDMCP_BRIDGE_TOKEN`, and **Allow Exec**
sets `TDMCP_BRIDGE_ALLOW_EXEC`. An empty **Token** keeps the current token; packages up to
v0.15.0 may clear it.

Details:
[Security](https://pantani.github.io/tdmcp/reference/architecture#security).

## Links & community

- **Glama MCP directory** — tdmcp's listing: <https://glama.ai/mcp/servers/Pantani/tdmcp>
- **awesome-touchdesigner** — the community-curated TouchDesigner list: <https://github.com/monkeymonk/awesome-touchdesigner>
- **Docs site** — <https://pantani.github.io/tdmcp/> · **Roadmap** — [docs/ROADMAP.md](docs/ROADMAP.md)

## Contributing & development

Build with `npm install && npm run build`; run `npm test`, `npm run typecheck`,
`npm run lint`. Work on the docs with `npm run docs:dev` (the
[tools reference](https://pantani.github.io/tdmcp/reference/tools) is generated by
`scripts/gen-tool-docs.ts`). See [CONTRIBUTING.md](CONTRIBUTING.md),
[CHANGELOG.md](CHANGELOG.md), and the [roadmap](docs/ROADMAP.md).

## License

MIT — see [LICENSE](LICENSE).
