---
description: "Generate AI images and video clips from a prompt and play them in TouchDesigner with tdmcp, using fal.ai or a local ComfyUI server."
---

# AI images & video

tdmcp can turn a prompt into an image or a short video clip and place it in your
TouchDesigner project, either as a single TOP or as a backdrop with live controls.

This is off by default. Until you choose a provider, these tools return an error that
names the missing setting, and they build nothing.

::: warning Generate ahead, then play live
Video takes from seconds to minutes to generate. Prepare clips before the show; once a
clip is on disk, it plays in real time.
:::

## Which tool to ask for

| Tool | What you get |
| --- | --- |
| `create_ai_texture` | One image as a Movie File In TOP that you wire yourself. |
| `create_ai_backdrop` | An image backdrop with live Brightness, Blur and Scale controls. |
| `create_ai_video` | One clip as a Movie File In TOP that you wire yourself. |
| `create_ai_video_backdrop` | A video backdrop with live Play, Speed, Brightness, Scale and Blur controls. |

For music, see [Music generation with ACE-Step](/guide/ace-step).

## Choose a provider

| | Images | Video | Runs on | Cost |
| --- | --- | --- | --- | --- |
| **fal.ai** | Yes | Yes | fal's servers | Billed by fal per generation |
| **ComfyUI** | No | Yes | Your own GPU | No charge per generation |

### fal.ai {#fal}

Create an API key in your fal.ai account, then set these in the environment of your MCP
client. Set only the provider you need if you want just images or just video.

```bash
export TDMCP_FAL_KEY="your-key"
export TDMCP_IMAGE_GEN_PROVIDER=fal
export TDMCP_VIDEO_GEN_PROVIDER=fal
```

Your prompt, and the starting image if you give one, are sent to fal.ai. See
[Privacy](/privacy#network-activity).

### ComfyUI {#comfyui}

You need a running ComfyUI server, the VideoHelperSuite custom node and an LTX-Video
checkpoint. The bundled workflow targets an NVIDIA GPU with about 24 GB of VRAM.

1. Follow the [ComfyUI setup notes](https://github.com/Pantani/tdmcp/tree/main/assets/comfyui)
   to install the node and the checkpoint.
2. Point tdmcp at the server and at the workflow file. Use an absolute path:

   ```bash
   export TDMCP_VIDEO_GEN_PROVIDER=comfyui
   export TDMCP_COMFYUI_VIDEO_WORKFLOW="/absolute/path/to/ltx-video-t2v.api.json"
   ```

The server address defaults to `http://127.0.0.1:8188`. Set `TDMCP_COMFYUI_URL` to
change it. To use your own workflow, export it with **Save (API Format)**.

### Restart your client

Restart your MCP client after changing any of these settings. The one-click Claude
Desktop extension has no fields for them, so put them in
`~/.config/tdmcp/config.json` instead (or `$XDG_CONFIG_HOME/tdmcp/config.json` if the
server runs with `XDG_CONFIG_HOME` set):

```json
{
  "videoGenProvider": "comfyui",
  "comfyuiVideoWorkflow": "/absolute/path/to/ltx-video-t2v.api.json"
}
```

For fal.ai, use this instead, with only the provider lines you need:

```json
{
  "falKey": "your-key",
  "imageGenProvider": "fal",
  "videoGenProvider": "fal"
}
```

This file then holds your API key, so keep it private.

Every setting is listed in [Environment variables](/reference/environment#ai-media-generation).

## Try it

> *"Generate a wide backdrop of fog rolling through a brutalist hall at dawn, and give
> me brightness and blur controls."*

> *"Create a 5-second AI video backdrop of ink blooming in dark water, at half speed."*

> *"Generate a still of a glass cathedral, then use it as the starting image for an AI
> video with a slow push-in."*

From a shell:

```bash
tdmcp-agent create-ai-video-backdrop --params '{"prompt":"ink blooming in dark water","speed":0.5}'
```

The other commands are `create-ai-texture`, `create-ai-backdrop` and `create-ai-video`.

## Video options

| Option | Values | Default |
| --- | --- | --- |
| `model` | `ltx-video`, or `ltx-2` for longer clips and higher resolution at a higher price | `ltx-video` |
| `duration_seconds` | 1 to 20. `ltx-video` is fixed at 5 | 5 |
| `resolution` | `512x512`, `768x512`, `1280x720`, `1920x1080`, or `4k` with `ltx-2` | `768x512` |
| `init_image` | Absolute path to a PNG, JPEG or WebP of up to 32 MiB | None |
| `seed` | Any integer | Chosen by the provider |

With ComfyUI, the checkpoint in your workflow decides which model runs. `init_image`
also needs a workflow with a `LoadImage` node; the bundled one is text-to-video only.

## Good to know

- **Asking twice returns the same file.** An identical request reuses the cached result
  without a new generation. Change the `seed` to get a variation.
- **Keep the files your project uses.** Images and clips are saved in `.tdmcp/image-gen`
  and `.tdmcp/video-gen`, and the TOPs read them from there. If you clear a folder, any
  project that uses those files loses them.
- **A finished file isn't lost if TouchDesigner is closed.** The error includes the path
  on disk, so you can load it later.

::: info Not yet tested live
These tools pass offline tests, but they haven't been run against the live fal.ai
service, a real ComfyUI server or a running TouchDesigner. Try one before you rely on it
for a show.
:::
