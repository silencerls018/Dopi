![Dopi V6 · AI filmmaking workspace — Yilan carries a lantern into the moonlit hall in The Tide Gate](docs/media/dopi-v6-en.jpg)

<p align="center"><strong>Dopi is a desktop app for AI filmmaking. Storyboard, compare takes and add sound on one canvas.</strong></p>

<p align="center">
  <a href="https://github.com/silencerls018/Dopi/releases/download/v1.0.0/Dopi-win-x64.exe"><strong>Download Dopi 1.0.0 · Windows x64</strong></a> · <a href="https://github.com/silencerls018/Dopi/releases/tag/v1.0.0">Release notes and checksum</a><br>
  <sub>The installer and app show build 0.19.26. If you already have this build, you can skip the download.</sub><br>
  <a href="#quick-start">Quick start</a> · <a href="#inside-the-canvas">Examples</a> · <a href="#agents-and-platforms">Integrations</a> · <a href="#usage-and-licensing">License</a> · <a href="#feedback-and-contact">Contact</a> · <a href="../README.md">中文</a>
</p>

<table align="center">
  <tr>
    <td align="center" width="33%"><a href="docs/screenshots/wechat.png"><img src="docs/media/wechat-contact-en.svg" width="168" alt="Add on WeChat"><br><img src="docs/screenshots/wechat-contact-tile.png" width="168" alt="Contact lc78lc on WeChat"></a><br>lc78lc</td>
    <td align="center" width="33%"><a href="docs/screenshots/alipay.jpg"><img src="docs/media/alipay-support-en.svg" width="168" alt="Alipay tip"><br><img src="docs/screenshots/alipay-support-tile.png" width="168" alt="Optional tip to 宇辰 via Alipay"></a><br>宇辰</td>
    <td align="center" width="33%"><a href="docs/screenshots/co-creator-wechat-pay.jpg"><img src="docs/media/wechat-support-en.svg" width="168" alt="WeChat Pay tip"><br><img src="docs/screenshots/wechat-support-tile.png" width="168" alt="Optional tip to 九十与你 via WeChat Pay"></a><br>九十与你</td>
  </tr>
</table>

**New in 1.0.0**　Right-click and drag across the waveform in the local player to loop a section. When trimming audio on the canvas or in the sound library, compare your selection with the original before saving a copy.

![Yilan’s character reference and five connected shots in The Tide Gate](docs/screenshots/canvas-en.jpg)

In *The Tide Gate*, Yilan carries a lantern into the great hall. Should the camera follow over her shoulder or tilt up from her reflection to the dome? Connect one reference image to two video nodes and compare the takes side by side.

## Quick start

1. **Install Dopi.** Download the [Windows x64 installer](https://github.com/silencerls018/Dopi/releases/latest/download/Dopi-win-x64.exe) and check its SHA-256 against the [release page](https://github.com/silencerls018/Dopi/releases/latest) before running it. Back up your projects and quit Dopi before upgrading.
2. **Choose a model.** Open Settings → Models and services, connect a provider and choose a video model that accepts reference images.
3. **Try a shot.** Start a project and drop an image onto the canvas. Drag a connection from the right side of the image to a video node. Describe the camera move, check the duration and cost, then generate.

Dopi is free for personal use. Third-party services may charge even if no estimate appears. If an older version fails to update, download the installer from [Releases](https://github.com/silencerls018/Dopi/releases).

<details>
<summary>Run from source, update and back up projects</summary>

On Windows x64, extract the full source to a local NTFS drive with at least 8 GB available. Double-click `启动-Dopi.cmd` in the repository root. The launcher checks dependencies, downloads missing files and builds Dopi.

- `启动-Dopi.cmd --update` updates a Git clone with a configured upstream by fast-forwarding, then launches Dopi. For a ZIP installation, download the source again.
- `启动-Dopi.cmd --prepare-only` prepares dependencies and builds the app. Use `启动-Dopi.cmd --dev` for hot reload.
- Put offline dependencies in `dependencies`, the launcher folder or your `Downloads` folder. You can also set `OXLYC_DEPENDENCY_DIR`. Remote models still need internet access.
- Quit Dopi before moving `.runtime`, `dependencies` and `oxlyc` together. Back up external projects separately. Changing the default location leaves existing projects in place.
- **Exclude the entire `.runtime` folder when sharing source.** It may contain account credentials, settings and conversations.

Before contributing, read the [project guidelines](CLAUDE.md) and [file splitting and regression checks](docs/coding-standards.md#file-split-rules).

</details>

## Inside the canvas

### Turn a script into shots

In Settings → General, turn on **Canvas assistant · Pet mode**. Drag a script to the assistant and choose **Extract assets** to list characters, locations and props, or **Storyboard** to use an installed storyboarding skill.

Already have a shot list? Choose **Image nodes** or **Video nodes** to lay out the shots without submitting a generation job.

<p align="center">
  <img src="docs/screenshots/assistant-script-en.png" width="610" alt="The assistant offers shortcuts for Scene 3, including Extract assets and Storyboard">
</p>

Check the asset library by scene to see when Yilan picks up the lantern and which costumes are approved.

![Yilan’s three costumes, the gatekeeper and four locations](docs/screenshots/assets.png)

### Try two camera moves

Drag the image node to the assistant. The original stays on the canvas. Try this prompt.

> Write two five-second camera moves. Follow Yilan over her shoulder in one. In the other, tilt up from her reflection to the dome. Keep the planet in the arch and the cool blue water in both. Show me the text first and wait for my choice before generating.

![The assistant has a reference image of the hall and a request for two camera moves](docs/screenshots/assistant-en.jpg)

For several references, select the images and drag the **+** on the right of the selection to a video node. The model and reference mode determine how many images you can use.

![Drag the selection handle to connect three reference images to one video node](docs/screenshots/batch-connect-en.jpg)

### Check costs and sharing

Hover over Generate or use Tab to focus it. For supported jobs, the estimate covers all selected variations. The example shows 15 Tapies for three runs. The provider sets the final charge.

<p align="center">
  <img src="docs/screenshots/cost-en.png" width="800" alt="An estimate of 15 Tapies for three runs">
</p>

Some estimates require uploading references or submitting content. [TapNow](docs/tapnow-integration.md) uploads references to your account’s default canvas, where other members may see them. Check permissions before sharing unpublished work. [Estimate coverage](docs/generation-cost-preview.md)

### Keep a line of dialogue

Select a video and choose **Separate audio**. Dopi adds an audio node and leaves the original video and soundtrack intact. If the video has several audio tracks, choose the one with dialogue.

<p align="center">
  <img src="docs/screenshots/audio-split-en.png" width="655" alt="Separate audio on the video toolbar">
</p>

Select the new audio node. **Clean voice** removes music and reduces noise. For room echo, try **De-reverb**. Dopi downloads the required models on first use.

<p align="center">
  <img src="docs/screenshots/audio-cleanup-en.png" width="765" alt="Audio node with Clean voice, De-reverb and the scissors button above the waveform">
</p>

Click the scissors next to **More** to open **Trim audio**. Click the waveform to listen or drag with the right mouse button from 2 to 6 seconds to select the four seconds shown below. Use **Trim silence** to remove quiet gaps at the start and end.

If the project has characters, choosing Yilan fills in “Yilan Voice” as the clip name. Check the result with **Preview selection**, then choose **Save as new audio** to create a WAV file.

<p align="center">
  <a href="docs/screenshots/audio-trim-en.png"><img src="docs/screenshots/audio-trim-en.png" width="800" alt="A four-second selection from 2 to 6 seconds, named Yilan Voice. Click for full size."></a>
</p>

<details>
<summary>Choosing a video track or isolating an instrument</summary>

**Choose audio track** lists tracks already in the video. In this example, dialogue, score and waves were recorded on separate tracks.

<p align="center">
  <img src="docs/screenshots/audio-tracks-en.png" width="380" alt="Three audio tracks in the video, with dialogue on the first track">
</p>

For a single mixed recording, open **More** on the audio node to isolate drums, bass or an instrumental track. Dopi processes the clip locally and keeps the original.

<p align="center">
  <img src="docs/screenshots/audio-stems-en.png" width="358" alt="Music stems menu with Instrumental, Remove lead vocals, Isolate drums and Isolate bass">
</p>

</details>

## Agents and platforms

Open Settings → Models and services. Choose local agents and accounts for apps or provider logins, or APIs and models for keys and local models. Check account requirements, fees and which project files the assistant can read or change.

[All integrations and requirements](docs/media/integrations/README.md) · [Updream](docs/updream-integration.md) · [TapNow](docs/tapnow-integration.md) · [ComfyUI workflows](docs/comfyui-workflow-integration.md) (guides in Chinese)

<details>
<summary>Explore assistants, media services and local workflows</summary>

**Canvas assistants** can suggest camera moves. Assistants with canvas tools can also create nodes and connect references.

<p align="center">
  <img src="docs/media/integrations/agents-1-en.png" width="276" alt="Hermes Chat and canvas tools · Codex Sign in with ChatGPT · WorkBuddy Via CodeBuddy CLI">
  <img src="docs/media/integrations/agents-2-en.png" width="276" alt="Doubao Desktop or official CLI · Gemini Via Antigravity · TRAE TRAE CN desktop or team CLI">
  <img src="docs/media/integrations/agents-3-en.png" width="276" alt="Qoder Connect the local client · MiniMax Code Via the official CLI · ZCode Desktop and API models">
</p>

**Images, video and sound.** Make the first frame in RunningHub, animate it in TapNow and record a voiceover with ElevenLabs.

<p align="center">
  <img src="docs/media/integrations/media-1-en.png" width="276" alt="RunningHub Images, video and 3D · TapNow Images, video and audio · OiiOii Images, video and music · LibTV Image and video generation">
  <img src="docs/media/integrations/media-2-en.png" width="276" alt="Jimeng AI Video for eligible plans · 6home Images and video · Xiaoyunque Images and videos for comics · Nadou Pro Personal and team workspaces">
  <img src="docs/media/integrations/media-3-en.png" width="276" alt="Flova Text to image and video · Seko Review a plan, then render · Skywork Generate and edit images · ElevenLabs Voiceovers and music">
</p>

Connect Updream to a personal or team workspace, link an existing project or create one, and check the estimated credits before generating.

![Updream settings with Refresh status, API key and optional team ID](docs/screenshots/updream-en.png)

**Models and workflows.** Connect a model with an API key or run a local ComfyUI workflow.

<p align="center">
  <img src="docs/media/integrations/tools-1-en.png" width="276" alt="APIMart One key for multiple models · Kie.ai Access generation models · Agnes AI Text, image and video">
  <img src="docs/media/integrations/tools-2-en.png" width="276" alt="ModelScope Access models on your plan · Volcengine Ark Seedream and Seedance · Doubao Speech Direct the tone of a voiceover">
  <img src="docs/media/integrations/tools-3-en.png" width="276" alt="Replicate Separate an image into layers · ComfyUI Run a local workflow · C-Think AI Resume tracking local jobs">
</p>

</details>

## The shot board

Line up six portrait shots to see how the dancer’s movement carries across cuts and watch the colors shift from green to deep red.

![Six portrait shots of a dancer](docs/screenshots/vertical-shots.jpg)

Use the lower-left controls to organize by workflow or asset type. You can undo the arrangement. In the lower-right corner, open Canvas settings → Animated backgrounds to switch scenes or turn them off.

| Neon Harbor | Daybreak | Vesper Angel |
| :---: | :---: | :---: |
| ![Rain over the harbor](docs/screenshots/neon-harbor.jpg) | ![Petals and a portrait](docs/screenshots/daybreak.jpg) | ![Vesper Angel](docs/screenshots/vesper.jpg) |

## Usage and licensing

Dopi’s desktop code uses [GNU AGPL-3.0-only](LICENSE). Individuals and businesses can run the original software free of charge.

- **Creative work.** Using Dopi alone generally does not put your work under the AGPL. Check the rights to materials, fonts, music and model services before commercial use.
- **Distribution.** Keep copyright notices and the license, mark changes and dates, and license covered modifications under the AGPL. Provide complete corresponding source when distributing installers.
- **Network services.** If your modified version supports remote interaction, prominently offer all remote users free access to its corresponding source.

Examples and trademarks belong to their respective owners. Do not claim official endorsement or charge in the author’s name. [Hermes](../Hermes/LICENSE) and [third-party components](docs/licenses/) retain their own licenses.

## Feedback and contact

[Report a bug](https://github.com/silencerls018/Dopi/issues/new?title=%5BBug%5D%20&body=%23%23%23%20Dopi%20version%20and%20operating%20system%0A%0A%23%23%23%20Steps%20to%20reproduce%0A1.%20%0A2.%20%0A%0A%23%23%23%20Expected%20and%20actual%20behavior%0A%0A%3C!--%20This%20issue%20is%20public.%20Redact%20all%20credentials%20and%20personal%20information.%20--%3E) · [Suggest a feature](https://github.com/silencerls018/Dopi/issues/new?title=%5BIdea%5D%20&body=%23%23%23%20What%20would%20you%20like%20to%20do%3F%0A%0A%23%23%23%20What%20gets%20in%20the%20way%3F%0A%0A%23%23%23%20Suggested%20improvement%0A%0A%3C!--%20This%20issue%20is%20public.%20Leave%20out%20private%20information.%20--%3E) · [Browse issues](https://github.com/silencerls018/Dopi/issues)

Issues are public. Include your version, operating system and steps to reproduce. Remove account details, keys and private project content.

For custom builds, integrations or team projects, add **lc78lc** on WeChat and mention “Dopi 定制”.

You can support the author via Alipay or tip co-creator **九十与你** via WeChat Pay. Tips are optional. Select any code to view it at full size.

<table align="center">
  <tr>
    <td align="center" width="33%"><a href="docs/screenshots/wechat.png"><img src="docs/media/wechat-contact-en.svg" width="168" alt="Add on WeChat"><br><img src="docs/screenshots/wechat-contact-tile.png" width="168" alt="Contact lc78lc on WeChat"></a><br>lc78lc</td>
    <td align="center" width="33%"><a href="docs/screenshots/alipay.jpg"><img src="docs/media/alipay-support-en.svg" width="168" alt="Alipay tip"><br><img src="docs/screenshots/alipay-support-tile.png" width="168" alt="Optional tip to 宇辰 via Alipay"></a><br>宇辰</td>
    <td align="center" width="33%"><a href="docs/screenshots/co-creator-wechat-pay.jpg"><img src="docs/media/wechat-support-en.svg" width="168" alt="WeChat Pay tip"><br><img src="docs/screenshots/wechat-support-tile.png" width="168" alt="Optional tip to 九十与你 via WeChat Pay"></a><br>九十与你</td>
  </tr>
</table>
