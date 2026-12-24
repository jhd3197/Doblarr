<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/media/Doblarr.png" />
    <img src="docs/media/Doblarr.gif" width="100%" alt="Doblarr translates dialogue, clones voices and adds a selectable dub to movies and shows in your Plex library." />
  </picture>
</p>

<h1 align="center">Doblarr</h1>

<p align="center"><strong>Dub a movie or a whole season. Keep the original audio.</strong></p>

<p align="center">
  <a href="https://github.com/jhd3197/Doblarr/actions/workflows/release.yml"><img src="https://github.com/jhd3197/Doblarr/actions/workflows/release.yml/badge.svg" alt="Release checks" /></a>
  <a href="https://github.com/jhd3197/Doblarr/pkgs/container/doblarr"><img src="https://img.shields.io/badge/Docker-amd64%20%7C%20arm64-FF684D?style=flat-square&amp;labelColor=301A21" alt="Docker images for amd64 and arm64" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-FF684D?style=flat-square&amp;labelColor=301A21" alt="MIT license" /></a>
</p>

<p align="center">
  <strong><a href="#quick-start">Quick start</a></strong> ·
  <a href="#your-first-dub">Your first dub</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="https://youtu.be/6qZMMPa4zk8">Watch the demo</a> ·
  <a href="docs/reference.md#run-from-source">Build from source</a> ·
  <a href="#guides">Guides</a>
</p>

**Doblarr is a self-hosted dubbing app for movies and shows you own.** Pick an episode, choose a language and listen to the cast before you dub the season. Doblarr translates the dialogue, fits each line to the scene and mixes the new voices with the original background sound.

**Your source file stays untouched.** The exported copy includes the original video, audio tracks and subtitles, plus a new track like **Spanish AI**. Open that copy in Plex or Jellyfin and switch languages from the audio menu.

<a href="docs/screenshots/watch.png"><img src="docs/screenshots/frames/watch.webp" width="100%" alt="Harbor Lights playing in Doblarr with Spanish selected, the English comparison track and a bilingual timeline of dialogue" /></a>

<sub>Captured in Doblarr with fictional library data, generated artwork and sample dialogue. Select any screenshot to open the full-size view.</sub>

<details>
<summary>Watch the original demo with Tears of Steel</summary>

<p align="center">
  <a href="https://youtu.be/6qZMMPa4zk8"><img src="docs/media/doblarr-demo.gif" width="800" alt="Open the full Doblarr video demo on YouTube" /></a>
</p>

<sub>Demo footage from <em>Tears of Steel</em> © Blender Foundation · <a href="https://mango.blender.org/">Project Mango</a> · <a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a></sub>

</details>

## Quick start

Start with **dry run** to check your library and plan a job without generating audio. You can use a single file or connect Radarr, Sonarr and Plex.

From the repository root on a Linux host with Docker Compose, prepare the folders for a fresh install.

```bash
mkdir -p config data
cp -n config.docker.example.yaml config/config.yaml
sudo chown 1000:1000 config config/config.yaml data
```

1. In [`docker-compose.yml`](docker-compose.yml), add your media folder under `services.doblarr.volumes`. For example, `- /srv/shows:/shows:ro` lets Doblarr read your shows. Use the same container path that Sonarr reports for each episode.
2. In `config/config.yaml`, set your target languages and fill in the connection details for the services you use. Keep the output folder separate from your media.
3. Run `docker compose up -d --build` and open **[localhost:6363](http://localhost:6363)**. On first launch, Doblarr saves a key under `web.api_key` in the config file. Enter it when prompted.

### What you need for audio

The standard Docker image lets you try the interface and plan jobs. For a real dub, set up these three pieces before changing `dub.dry_run` to `false` and restarting Doblarr.

| Step | What to set up |
| --- | --- |
| Separate dialogue and identify speakers | Use the [GPU Docker setup](docs/reference.md#gpu) or install the [local models](docs/reference.md#what-you-need) with `pip install -e ".[real]"` from the source tree. |
| Translate the script | Choose [a translation provider](docs/reference.md#ai-translation). Claude is the default and bills per use. Local options include Ollama via Prompture and the voicebox LLM. |
| Generate voices | [Connect](docs/reference.md#connect-a-speech-service) [voicebox](https://github.com/jamiepine/voicebox) or [VoiceStudio](https://github.com/debpalash/VoiceStudio). Choose a preset or clone a voice you have permission to use. |

## Your first dub

In *Harbor Lights*, Mina calls Kaito on the radio. Her line “The light is back on” runs a little long in Spanish. Here’s how to try a shorter take before finishing the episode.

1. **Try a short sample.** Open the show in **Library**, select Spanish and choose **Audition** for one episode. Listen for the right voice on each side of the radio call.
2. **Queue the episode.** Check the cast, choose **Queue dub** and follow the job in **Dubs**.
3. **Fix the line.** Open **Review** and change Mina’s line to “El faro volvió a encenderse.” Render the changed line. Doblarr reuses matching clips and rebuilds the mix.
4. **Compare takes.** In **Studio → Compare**, loop the radio call and switch between the original, the new dub and a saved take. Check the timing against Kaito’s reply.
5. **Watch in Plex.** Make the export under `./data/output` available to your media server and scan that folder. Play the exported copy and select **Spanish AI**. The original English track is in the same menu.

## Screenshots

| Find a title | Choose episodes |
| --- | --- |
| <a href="docs/screenshots/library.png"><img src="docs/screenshots/frames/library.webp" width="100%" alt="Library posters with audio languages and missing dub filters" /></a> | <a href="docs/screenshots/episodes.png"><img src="docs/screenshots/frames/episodes.webp" width="100%" alt="Harbor Lights season showing which episodes already have Spanish audio" /></a> |
| Filter the library by language and dub status. | Audition one episode or queue the ones missing a track. |

| Plan the dub | Cast the voices |
| --- | --- |
| <a href="docs/screenshots/plan.png"><img src="docs/screenshots/frames/plan.webp" width="100%" alt="Title settings for the target language, regional variant, generation preset and speech engine" /></a> | <a href="docs/screenshots/cast.png"><img src="docs/screenshots/frames/cast.webp" width="100%" alt="Character voices and narrator settings for Mina, Kaito and the other recurring characters" /></a> |
| Set a language, region and speech engine for one show. | Assign voices to recurring characters and choose a narrator. |

| Fix one line | Compare takes |
| --- | --- |
| <a href="docs/screenshots/review.png"><img src="docs/screenshots/frames/review.webp" width="100%" alt="Review editor showing Mina’s original line, Spanish rewrite and timing flag" /></a> | <a href="docs/screenshots/studio.png"><img src="docs/screenshots/frames/studio.webp" width="100%" alt="Studio waveform with controls for comparing the original, current dub and saved first take" /></a> |
| Edit the translation, timing or delivery of a flagged line. | Loop a scene and switch takes without losing your place. |

## Guides

| I want to… | Start here |
| --- | --- |
| Set up my server | [Requirements](docs/reference.md#what-you-need) · [Docker](docs/reference.md#docker) · [Source install](docs/reference.md#run-from-source) · [API keys](docs/reference.md#api-authentication) |
| Keep a cast consistent across episodes | [Shows and narrators](docs/reference.md#shows-and-narrator-voices) · [Media knowledge](docs/media-knowledge.md) · [Voice study](docs/voice-study.md) |
| Refine a translation or mix | [Episode studio](docs/studio.md) · [Regional Spanish and saved takes](docs/dub-versions.md) · [Background audio](docs/adaptive-audio.md) |
| Reuse my work | [Dub recipes](docs/dub-recipes.md) · [Resume a job](docs/reference.md#resume-jobs) · [Recover an episode](docs/episode-recovery.md) |
| Automate a library | [Radarr and Sonarr webhooks](docs/reference.md#webhooks) · [CLI](docs/cli.md) · [API](docs/reference.md#api) |
| Contribute | [Pipeline](docs/reference.md#pipeline) · [Development and tests](docs/reference.md#development) · [Releases](docs/RELEASING.md) |

## License

[MIT](LICENSE) · *Doblaje* is Spanish for dubbing. The **-arr** is for the rest of your media stack.
