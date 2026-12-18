![Dopi V6 · AI filmmaking workspace](docs/media/dopi-v6.svg)

<p align="center"><strong>Plan shots, compare takes and score a scene on one canvas.</strong></p>

<p align="center"><a href="../README.md">中文</a> · <a href="#quick-start">Start</a> · <a href="#inside-the-canvas">Gallery</a> · <a href="#agents-and-platforms">Integrations</a> · <a href="#usage-and-licensing">License</a> · <a href="#feedback-and-contact">Contact</a></p>

<p align="center"><a href="https://github.com/silencerls018/Dopi/releases/latest/download/Dopi-win-x64.exe"><strong>Download for Windows x64</strong></a> · <a href="#quick-start">Setup</a><br>
<sub>This guide shows source version 0.19.24. The public installer is 0.19.19 and lacks some of the features shown here.</sub></p>

![Dopi V6 showing a character reference and five connected shots](docs/screenshots/canvas.jpg)

<p align="center"><sub>The Tide Gate · One character, five shots</sub></p>

<p align="center">
  <strong>If Dopi helped you make a shot you love, you can buy me a coffee.</strong><br>
  <sub>Optional support via Alipay · <a href="#feedback-and-contact">Custom development on WeChat · lc78lc</a></sub>
</p>
<p align="center"><a href="docs/screenshots/alipay.jpg"><img src="docs/screenshots/alipay.jpg" width="156" alt="Optional support via Alipay. Open the full-size QR code."></a></p>

> **Copyright notice.** Commercial use is permitted under the [AGPL](LICENSE). Do not impersonate the project, collect payments in the author's name or redistribute Dopi in breach of the license. Rights holders may pursue infringement claims.

A traveler crosses a broken bridge as a whale glides overhead. Should the next shot follow her into the hall, or start with the stars reflected in the water?

Connect the same still to two video nodes. Each can use a different model and camera move. Both takes stay on the canvas with their prompts and references.

## Quick start

**[Download for Windows x64](https://github.com/silencerls018/Dopi/releases/latest/download/Dopi-win-x64.exe)** · [Release notes and checksums](https://github.com/silencerls018/Dopi/releases/latest)

1. The installer is unsigned. Check its SHA-256 against the release page, save any open projects and close the previous version before running `Dopi-win-x64.exe`.
2. Start a project and drag a still onto the canvas. Connect it to a video node that accepts an image reference.
3. Connect your preferred services in Settings. Check your inputs, model, duration and estimated costs before generating a take.

**Updates**　Use [GitHub Releases](https://github.com/silencerls018/Dopi/releases) to download new versions. The in-app updater in 0.19.19 points to a private channel and may report an access error.

<details>
<summary>Run from source, update or back up projects</summary>

Extract the source ZIP to an NTFS drive with at least 8 GB available. Double-click `启动-Dopi.cmd` in the root folder. The launcher checks dependencies, fetches missing components and builds Dopi. [Build details in Chinese](docs/build-0.19.19.md)

| Command | Action |
| --- | --- |
| `启动-Dopi.cmd` | Start your current version |
| `启动-Dopi.cmd --update` | Fast-forward your Git checkout and start |
| `启动-Dopi.cmd --prepare-only` | Prepare dependencies and build |
| `启动-Dopi.cmd --dev` | Start in development mode |

Save your work and close Dopi before updating. Updates require Git and a configured upstream. For a ZIP installation, download a new archive. To reuse cached dependencies, put them in `dependencies` or set `OXLYC_DEPENDENCY_DIR`. Remote models still require an account and a network connection.

Back up projects saved outside the installation folder separately. Keep `.runtime` private. It may contain account credentials and chat history.

</details>

## Inside the canvas

### Start with a scene

Give the assistant a script and choose a breakdown of the assets or shots. If you already have a shot list, lay out image or video nodes before choosing which shots to generate. Creating the nodes does not start an image or video generation job.

![The assistant offers script and storyboard actions for a scene document](docs/screenshots/assistant-script.png)

### Keep a character consistent

Open the asset library to see which scenes use the traveler's lantern or night costume. Keep a provisional image while you compare alternatives.

![Character variants and locations grouped by scene](docs/screenshots/assets.png)

### Hand a shot to the assistant

Turn on pet mode in general settings. Drag the hall node to the pet. A conversation opens with the picture attached, and the node stays in place. Double-click the pet to start a chat.

![The canvas assistant holding a reference image and a draft prompt](docs/screenshots/assistant.jpg)

> Write two five-second camera moves for this hall. Follow the traveler through the arch in one. In the other, tilt up from the reflection to the dome. Keep the blue water and the planet in both. Wait for me to choose before generating anything.

### Connect a set of references in one drag

Select the images and drag the **+** on the right edge of the selection to a video node. The handle stays visible as you zoom out. Each model and mode has its own reference limits.

![Multiple reference images connecting to one video node](docs/screenshots/batch-connect.png)

### Check a quote before generating

Hover over the generate button or focus it with the keyboard to see an estimate for supported jobs. The **5 Tapies** in this example are illustrative. Your provider determines the final charge.

![Example estimate beside the generate button](docs/screenshots/cost.png)

A task can incur charges even when no estimate appears. Some quotes require uploading a reference or submitting content. TapNow references may be visible to other members of your default canvas.

[Estimate coverage](docs/generation-cost-preview.md) · [TapNow setup](docs/tapnow-integration.md) (Chinese)

### Isolate a line of dialogue

Extract a track from a video, clean up background noise and trim the waveform to the line you want. Preview it before saving a new file. The original remains intact. Stem separation runs locally and downloads models as needed.

![Audio cleanup toolbar](docs/screenshots/audio-cleanup.png)

<p align="center">
  <img src="docs/screenshots/audio-stems.png" width="300" alt="Separate instruments, drums or bass">
  <img src="docs/screenshots/audio-trim.png" width="503" alt="Preview four seconds and save them as a new audio file">
</p>

## Agents and platforms

In **Settings → Models & Services**, connect a client or account, or choose the API and model settings for keys and local workflows. You can start with just one service.

### Canvas assistants

Hand an assistant a reference still and ask for two camera moves. A tool-enabled assistant can also create and connect nodes. Image understanding and canvas access depend on the client, model and permissions.

<p align="center">
  <img src="docs/media/integrations/agents-1-en.png" width="276" alt="Hermes Chat and canvas tools · Codex Sign in with ChatGPT · WorkBuddy Via CodeBuddy CLI">
  <img src="docs/media/integrations/agents-2-en.png" width="276" alt="Doubao Desktop or official CLI · Gemini Via Antigravity · TRAE TRAE CN desktop or team CLI">
  <img src="docs/media/integrations/agents-3-en.png" width="276" alt="Qoder Connect the local client · MiniMax Code Via the official CLI · ZCode Desktop and API models">
</p>

### Images, video and sound

Make the first frame in **RunningHub**, animate it in **TapNow**, then try a score from **OiiOii** or a voiceover from **ElevenLabs**.

<p align="center">
  <img src="docs/media/integrations/media-1-en.png" width="276" alt="RunningHub Images, video and 3D · TapNow Images, video and audio · OiiOii Images, video and music · LibTV Image and video generation">
  <img src="docs/media/integrations/media-2-en.png" width="276" alt="Jimeng AI Video for eligible plans · 6home Images and video · Xiaoyunque Images and videos for comics · Nadou Pro Personal and team workspaces">
  <img src="docs/media/integrations/media-3-en.png" width="276" alt="Flova Text to image and video · Seko Review a plan, then render · Skywork Generate and edit images · ElevenLabs Voiceovers and music">
</p>

<img src="src/assets/account-login/updream.png" width="22" alt="Updream"> **[Updream](docs/updream-integration.md)** connects your local project to a personal or team workspace. Check available models and review the estimated credits before you generate.

<img src="src/assets/account-login/doubao.png" width="34" alt="Doubao"> **Doubao Desktop** lets you choose supported video settings and retrieve results from eligible interrupted jobs before you resubmit.

<details>
<summary>View Updream connection settings</summary>

![Updream connection panel](docs/screenshots/updream.png)

</details>

### Model APIs and local workflows

Connect your model provider, run an existing **ComfyUI** workflow or resume tracking a saved **C-Think AI** job after an interruption.

<p align="center">
  <img src="docs/media/integrations/tools-1-en.png" width="276" alt="APIMart One key for multiple models · Kie.ai Access generation models · Agnes AI Text, image and video">
  <img src="docs/media/integrations/tools-2-en.png" width="276" alt="ModelScope Access models on your plan · Volcengine Ark Seedream and Seedance · Doubao Speech Direct the tone of a voiceover">
  <img src="docs/media/integrations/tools-3-en.png" width="276" alt="Replicate Separate an image into layers · ComfyUI Run a local workflow · C-Think AI Resume tracking local jobs">
</p>

Services have separate accounts, requirements and fees. Some require a particular plan, an API key or a local client. All marks belong to their respective owners. [Connection guide in Chinese](docs/media/integrations/README.md) · [ComfyUI workflows](docs/comfyui-workflow-integration.md)

## The shot board

### Compare portrait shots

Place six takes side by side to check how each movement flows into the next and how the palette shifts from green to red.

![Six portrait shots of a dancer](docs/screenshots/vertical-shots.jpg)

Use the lower-left controls to arrange nodes by workflow or media type. Select a node to dim unrelated images. Open canvas settings at the lower right for shortcuts and animated backgrounds.

| Neon Harbor | Daybreak | Vesper Angel |
| :---: | :---: | :---: |
| ![Rain over the harbor](docs/screenshots/neon-harbor.jpg) | ![Petals and a portrait](docs/screenshots/daybreak.jpg) | ![Vesper Angel background](public/canvas-scenes/vesper.webp) |

## Usage and licensing

**Personal use is free. Commercial use is permitted under [AGPL-3.0-only](LICENSE).** Model providers and compute services may charge separately.

| Use | What to check |
| --- | --- |
| Creative work | Using Dopi does not automatically put your output under the AGPL. Check rights to source material, music and fonts, and the terms of the models and services you used. |
| Distribution | Keep copyright notices and the license. Mark changes and their dates, license covered modifications under the AGPL, and provide the complete corresponding source for binary distributions as the license requires. |
| Network services | If you modify Dopi and the modified version supports remote interaction, prominently offer all remote users free access to its corresponding source. |

Respect the rights of contributors and the owners of artwork and brand assets. Do not impersonate the project or claim an endorsement you have not received. Rights holders reserve the right to pursue infringement and license violations.

Contact the relevant rights holders if you need terms beyond the AGPL. The [license text](LICENSE) governs. [Hermes](../Hermes/LICENSE) and [third-party components](docs/licenses/) retain their own licenses.

## Feedback and contact

[Report a bug](https://github.com/silencerls018/Dopi/issues/new?title=%5BBug%5D%20&body=%23%23%23%20Dopi%20version%20and%20operating%20system%0A%0A%23%23%23%20Steps%20to%20reproduce%0A1.%20%0A2.%20%0A%0A%23%23%23%20Expected%20and%20actual%20behavior%0A%0A%3C!--%20This%20issue%20is%20public.%20Redact%20all%20credentials%20and%20personal%20information.%20--%3E) · [Suggest a feature](https://github.com/silencerls018/Dopi/issues/new?title=%5BIdea%5D%20&body=%23%23%23%20What%20would%20you%20like%20to%20do%3F%0A%0A%23%23%23%20What%20gets%20in%20the%20way%3F%0A%0A%23%23%23%20Suggested%20improvement%0A%0A%3C!--%20This%20issue%20is%20public.%20Leave%20out%20private%20information.%20--%3E) · [Browse issues](https://github.com/silencerls018/Dopi/issues)

Issues are public. Remove credentials and private project information before posting. Maintainers review suggestions and decide what to implement.

### Custom development

For a custom background, a platform integration or a workflow tailored to your studio, add **`lc78lc`** on WeChat. Mention **Dopi** and tell me which step you would like to simplify.

### Buy me a coffee

If Dopi gave you more time to try another take, you can support development through Alipay. Any amount is welcome. Support is entirely optional.

<p align="center">
  <a href="docs/screenshots/wechat.png"><img src="docs/screenshots/wechat.png" width="218" alt="Contact lc78lc on WeChat"></a>　<a href="docs/screenshots/alipay.jpg"><img src="docs/screenshots/alipay.jpg" width="208" alt="Optional support via Alipay. Open the full-size QR code."></a>
</p>

<p align="center"><strong>WeChat for custom work · Alipay for optional support</strong></p>

---

<p align="center">Thank you for telling your story with Dopi.</p>
