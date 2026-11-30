// Settings describe presentation only; values/defaults come from /api/config.
import { secretForTest } from "@marcarr/settings-kit";

const T = (k, l, h = "") => ({ k, l, h, t: "text" });
const N = (k, l, h = "") => ({ k, l, h, t: "number" });
const C = (k, l, o, h = "") => ({ k, l, o, h, t: "choice" });
const B = (k, l, h = "") => C(k, l, ["On", "Off"], h);
// A secret comes back masked; a new one is sent when typed, and "" after Clear.
const S = (k, l, h = "") => ({ k, l, h, t: "secret" });
const U = (k, l, h = "") => ({ k, l, h, t: "url" });
const P = (k, l, h = "") => ({ k, l, h, t: "path" });
// Read once when the process starts: a saved change waits for a restart.
const R = field => ({ ...field, restart: true });
const L = (k, l, h = "") => ({ k, l, h, t: "list" });
const J = (k, l, h = "") => ({ k, l, h, t: "json" });
// Read-only status block, drawn by the settings page from `id`; never saved.
const I = (id, l, h = "") => ({ id, l, h, t: "info" });
const group = (title, fields) => ({ title, fields });
const tab = (id, label, groups) => ({ id, label, groups });

// Fallback device choices when the hardware probe is unavailable; the real
// list comes from /api/capabilities.hardware (applyDeviceOptions).
const DEVICES = ["auto", "cpu", "cuda", "mps"];
const STAGE_DEVICES = ["inherit", ...DEVICES];

// The settings sidebar, in the order and with the ids the shared settings spec
// gives: shared sections first, then Doblarr's own.
const SECTIONS = [
  tab("general", "General", [group("Dubbing", [
    L("general.target_languages", "Target languages", "Comma-separated language codes, such as en, es."),
    B("discovery.only_original_foreign", "Original language must differ"),
    B("dub.dry_run", "Dry run", "Plan the job without generating audio."),
    N("dub.teaser_minutes", "Teaser length (minutes)"),
    C("dub.preset", "Generation preset", ["custom", "preview", "final"], "Preview uses preset voice IDs and faster separation. Final enables timing correction."),
    { ...C("dub.target_locale", "Target locale", [""], "Regional variety of the dub target (identity, wording and track title); Auto follows the target language. Voice accent is set separately."), emptyLabel: "Auto (from language)" },
    N("dub.audition_lines", "Audition lines", "Short audio samples selected across speakers and scenes."),
  ])]),
  // Drawn by the kit's AuthPanel, with the field for a key of your own inside it.
  tab("access", "Access", [{ ...group("Access", [
    S("web.api_key", "API key", "Paste a key of your own instead of a generated one. This browser keeps working with it."),
  ]), panel: "access" }]),
  // Drawn by the kit's MarcarrConnectionPanel: the first three are its own rows
  // (with its labels and hints), the rest follow the module status inside it.
  tab("marcarr", "Marcarr", [{ ...group("Marcarr", [U("marcarr.url", "Marcarr URL"), S("marcarr.api_key", "Marcarr API key"),
    S("marcarr.register_key", "Marcarr register key", "Optional. A key with only Marcarr's apps:register scope, used to tell Marcarr that Doblarr is connected. Blank uses the API key."),
    B("marcarr.use_for_vision", "Use Marcarr for shots and scenes", "The visual pass reads camera cuts and scenes from Marcarr when it has analysed the same file, and works them out here otherwise."),
  ]), panel: "marcarr" }]),
  tab("connections", "Connections", [
    group("Radarr & Sonarr", [U("connect.radarr_url", "Radarr URL"),
      S("connect.radarr_api_key", "Radarr API key"), U("connect.sonarr_url", "Sonarr URL"),
      S("connect.sonarr_api_key", "Sonarr API key")]),
    group("Plex", [U("connect.plex_url", "Plex URL"), S("connect.plex_token", "Plex token"),
      B("plex.auto_refresh", "Refresh Plex after dubbing")]),
    group("Speech service", [
      C("speech.backend", "Speech service", ["voicebox", "voicestudio"], "Which service clones voices and speaks the lines."),
      U("voicebox.base_url", "voicebox URL"), N("voicebox.timeout_seconds", "voicebox timeout (seconds)"),
      U("voicestudio.base_url", "VoiceStudio URL"), S("voicestudio.api_key", "VoiceStudio API key", "Only needed when VoiceStudio is on another machine."),
      N("voicestudio.timeout_seconds", "VoiceStudio timeout (seconds)"),
      L("voicestudio.directable_engines", "VoiceStudio engines that take direction", "Comma-separated engine IDs you have heard follow a delivery direction.")]),
  ]),
  tab("plex-labels", "Plex labels", [group("Labels & collections", [
    T("filtering.tag_missing_dub", "Missing-dub label"), T("filtering.hidden_collection_name", "Hidden collection"),
    B("filtering.kometa_handoff", "Hand off to Kometa"), P("filtering.kometa_file", "Kometa file"),
    B("filtering.auto_label", "Auto-apply labels on each scan"),
  ])]),
  tab("research", "Research", [group("Published dubs", [
    C("translate.published_dub", "Use the episode's own dub", ["follow", "suggest", "off"], "When the file already carries a dub in your target language, Doblarr listens to it and translates along it. Follow keeps its names, honorifics and phrasing wherever the original's meaning allows; suggest only borrows phrasing; off ignores it. Nothing leaves this machine."),
  ]), { ...group("Title research", [
    B("research.enabled", "Allow title research", "Off by default. When on, a title's page can look up its cast, dubs and scripts in public catalogues. Only the title or your question leaves this machine, and only when you ask. Findings wait for your review."),
    T("research.model", "Research model", "A Prompture model that plans searches and writes the cited answer, for example ollama/gemma3:12b. Blank uses the knowledge model."),
    C("research.depth", "How deep to look", ["quick", "standard", "deep"], "Quick opens about 5 pages and costs least; deep reads more sources and takes longer."),
    N("research.max_cost_usd", "Most to spend per question (USD)", "A run stops at this model cost. A local model costs nothing."),
    N("research.cache_days", "Reuse catalogue answers for (days)"),
    S("research.opensubtitles_api_key", "OpenSubtitles API key", "Optional. Without it, OpenSubtitles is skipped."),
    S("research.tmdb_api_key", "TMDB API key", "Optional. Without it, TMDB titles and translations are skipped."),
    P("research.kitsunekko_mirror", "Japanese subtitle mirror", "Path to a local clone of a Japanese subtitle archive. Read on this machine only."),
  ]), desc: "Nothing found is used until you accept it: cast goes through import, notes through narrative review, terms through Knowledge." }]),
  tab("discovery", "Discovery", [group("Scanning", [
    B("discovery.auto_scan", "Auto-scan on the interval"), T("discovery.rescan_interval", "Rescan interval"),
    N("discovery.cache_ttl", "Scan cache (seconds)"), N("discovery.webhook_debounce", "Webhook debounce (seconds)"),
    C("discovery.treat_undefined_as", "Unknown audio language", ["original", "target", "ignore"]),
  ])]),
  tab("speech", "Transcript", [{ ...group("Transcription", [
    C("transcribe.source", "Transcript from", ["subtitles", "whisper"]),
    T("transcribe.whisper_model", "Whisper model"), B("transcribe.diarize", "Speaker diarization"),
    C("transcribe.diarizer", "Who speaks, found by", ["auto", "local", "pyannote"], "Local groups the lines by voice on this machine, no account. Pyannote needs a HuggingFace token. Auto uses pyannote only when a token is set."),
    L("speakers.models", "Voice models", "Comma-separated; several are combined. Built in: wespeaker-resnet34, 3dspeaker-campplus, 3dspeaker-eres2netv2, nemo-titanet-large, nemo-titanet-small, wespeaker-cnceleb-resnet34. Each episode's Analysis tab can also regroup with any of them."),
    J("speakers.custom", "Your own voice models", 'Any sherpa-onnx speaker-embedding ONNX, for example [{"id": "my-model", "name": "My model", "url": "https://…/model.onnx", "threshold": 0.6}].'),
    B("transcribe.clean_cues", "Remove nonspoken cues"),
    B("transcribe.align_subtitles", "Align source-language subtitles to speech"),
    N("transcribe.batch_size", "Transcription batch size"),
  ]), desc: "The device, precision and memory settings for whisper and diarization are on the Hardware tab." }]),
  tab("translate", "Translation", [group("Provider", [
    C("translate.provider", "Translation provider", ["claude", "prompture", "voicebox", "passthrough"]),
    T("translate.model", "Translation model"),
    T("translate.endpoint", "Translation endpoint"),
    C("translate.locale", "Spanish region", ["auto", "es-419", "es-MX", "es-VE", "es-AR", "es-CO", "es-CL", "es-ES"], "es-419: neutral Latin America. es-MX: Mexico. es-VE: Venezuela. es-AR: Argentina (voseo). es-CO: Colombia. es-CL: Chile. es-ES: Spain. Wording only; voice accent is set separately."),
    C("translate.adaptation", "Dialogue style", ["natural", "faithful", "localized"]),
    B("translate.slang", "Allow regional slang", "Off by default. When on, characters may talk the way people in the dub's region do, where their register calls for it. Spain-only Spanish is still flagged in Latin American dubs."),
    B("translate.adapt_region", "Adapt wording to this region", "Also adapt subtitles already in the target language. Original dialogue stays available for comparison."),
    B("translate.reuse_memory", "Reuse reviewed translations", "Opt-in pilot: exact lines with matching scene, register, settings and timing only."),
    C("translate.prepass", "Read the whole episode first", ["off", "summary", "summary_terms"], "Summary gives the translator a short machine-written synopsis of the episode. Summary and terms also lists names and terms to keep consistent, for review only: they never enter the glossary on their own. Costs extra requests (charged to the shared budget); cached, so a rerun does not pay again."),
    T("translate.direction", "Dialogue direction", "For example: restrained anime dialogue; keep cultural terms; avoid added catchphrases."),
    J("translate.character_notes", "Character dialogue notes", 'By speaker ID, for example {"SORA": "Calm, concise; never overly formal"}.'),
    N("translate.batch_size", "Lines per translation batch"),
    N("translate.chars_per_second", "Starting character budget per second"),
    J("translate.glossary", "Names and terminology", 'JSON object, for example {"Sora": "Sora"}.'),
  ])]),
  tab("voices", "Voices", [group("Voice casting", [
    C("dub.voice_mode", "Voice approach", ["clone", "preset"]),
    L("dub.preset_voices", "Preset voice IDs", "Comma-separated speech-service profile IDs."),
    C("voicebox.default_engine", "Speech engine", ["qwen", "qwen_custom_voice", "chatterbox", "chatterbox_turbo", "kokoro", "luxtts", "tada",
      "omnivoice", "voxcpm2", "cosyvoice", "indextts2"], "voicebox and VoiceStudio offer different engines."),
    T("voicebox.model_size", "Speech model size", "Leave blank to use the engine default."),
    T("voicebox.preview_engine", "Preview speech engine"),
    N("voicebox.concurrency", "Simultaneous speech requests", "Start with 1; compare run reports before increasing this."),
    N("voicebox.seed", "Generation seed", "A fixed seed makes takes reproducible where supported."),
    N("voicebox.exaggeration", "Chatterbox exaggeration", "Emotion intensity, 0.25–2. Blank keeps 0.5; try 0.6–0.8 for drama. Needs the voicebox fork."),
    N("voicebox.cfg_weight", "Chatterbox cfg weight", "0–1. Blank keeps 0.5. Near 0 stops a foreign-language reference's accent carrying over."),
    N("voicebox.temperature", "Chatterbox temperature", "0.05–5. Blank keeps 0.8; higher is more varied, less stable."),
    J("dub.pronunciations", "Pronunciation dictionary", 'JSON object, for example {"Sora": "Soh-rah"}. Captions keep the original spelling.'),
    T("dub.cast_group", "Recurring cast group", "Use the same group name across episodes."),
    J("dub.character_map", "Speaker to character mapping", 'Map each episode explicitly, for example {"SPEAKER_00": "Sora"}. Speaker numbers can change between episodes.'),
  ])]),
  tab("audio", "Timing & mix", [group("Audio", [
    B("dub.duration_match", "Fit lines to the original timing"), T("separate.model", "Separation model"),
    T("dub.ducking_ratio", "Ducking ratio"),
    N("dub.max_fit_attempts", "Timing repair attempts"),
    N("dub.background_volume", "Background level", "1 preserves music and effects outside dialogue."),
    N("dub.fallback_volume", "Original-audio fallback level"),
    N("dub.duck_threshold", "Ducking threshold"),
    N("dub.duck_attack_ms", "Ducking attack (ms)", "How fast music and effects dip when a line starts. 100 eases them down; very low values make an entrance feel like a cut."),
    N("dub.duck_release_ms", "Ducking release (ms)"),
    B("quality.enabled", "Check generated clips"), B("quality.normalize", "Normalize dialogue"),
    N("quality.dialogue_lufs", "Dialogue loudness (LUFS)"),
    C("quality.asr", "Verify generated words", ["off", "suspicious", "all"], "Speech recognition adds processing time; mismatches are review suggestions."),
    N("quality.asr_sample", "Also verify this fraction of clean lines", "Between 0 and 1. The same lines are picked on every run, so coverage is comparable."),
    N("quality.max_retries", "Quality retry attempts"),
    B("quality.voice_check", "Retry takes that drift from the voice", "Compares each take with its character's reference clip. A take that no longer sounds like them is generated again, and the closest attempt is kept."),
    N("quality.voice_min_similarity", "Least voice similarity", "Between 0 and 1. A Spanish take of a Japanese voice usually scores about 0.5; below 0.25 it often sounds like someone else."),
    N("quality.request_budget", "Extra speech requests per job", "Shared cap across recognition, quality retries, timing repairs and alternative takes. 0 means no cap."),
  ]), group("Performance levels", [
    C("levels.mode", "Dialogue level approach", ["legacy", "off", "consistent", "follow_source", "manual"], "Legacy keeps the loudness pass before timing correction. The others move it after timing, so a quiet performance stays quiet. Only one of the two runs."),
    N("levels.target_db", "Dialogue level target (dBFS)", "Speech-active RMS, not LUFS: short interjections need a measure that works on short audio."),
    N("levels.strength", "Follow the original by", "Between 0 and 1. How much of the original quiet/loud contrast to reproduce."),
    N("levels.max_boost_db", "Most to raise a loud line (dB)"),
    N("levels.max_cut_db", "Most to lower a quiet line (dB)"),
    N("levels.min_seconds", "Least source speech to measure (seconds)", "Shorter source evidence is recorded as insufficient rather than used."),
    N("levels.min_separation_db", "Least speech-to-background separation (dB)", "Below this the original cannot be measured apart from its bed."),
    N("levels.peak_ceiling", "Peak ceiling", "0 to 1. The level pass never crosses this; the contrast is kept and the line sits lower."),
    B("levels.measure_source", "Measure the original even when not following it", "Records how loud each line was without changing any audio."),
  ]), group("Delivery and takes", [
    T("dub.locale_direction", "Accent direction", "Blank derives it from the target locale. A per-line direction replaces only its own part of the instruction."),
    N("dub.candidate_limit", "Most alternative takes per line"),
    B("dub.clone_cleanup", "Clean the voice reference sample", "A restrained high-pass and denoise. The original sample is always kept, and turning this on builds a different voice profile."),
  ]), group("Phrase timing", [
    C("timing.mode", "Timing approach", ["whole", "phrase"], "Whole compresses an overrunning line evenly end to end. By phrase gives back the padding between phrases first, keeps a pause that is performance, and compresses speech only where it still has to. Only one of the two runs."),
    N("timing.max_stretch", "Most to compress a phrase", "1.3 means up to 30% faster."),
    N("timing.min_stretch", "Slowest a phrase may be played", "1 never slows speech down; only an anchor you set can."),
    C("timing.stretcher", "How a line is sped up", ["atempo", "rubberband"], "Atempo is ffmpeg's built-in stretcher. Rubber Band keeps voices smoother when a line is compressed a lot; it needs an ffmpeg built with it and falls back to atempo otherwise."),
    N("timing.protect_pause", "A pause this long is performance (seconds)", "Longer gaps are kept. Shorter ones are the breathing a synthesizer puts around punctuation and may be tightened."),
    N("timing.min_pause", "Shortest a tightened gap may become (seconds)"),
    N("timing.handle_ms", "Phrase margin (ms)", "Kept each side of a phrase so a join does not clip a consonant."),
    N("timing.tail_handle_ms", "Trailing silence kept (ms)"),
    N("timing.anchor_tolerance", "Anchor tolerance (seconds)", "How close a phrase has to land before it counts as on time."),
    N("timing.min_phrase_seconds", "Shortest run that counts as a phrase (seconds)"),
    N("timing.threshold_db", "Speech threshold above noise (dB)"),
    N("timing.min_separation_db", "Least speech-to-noise separation (dB)", "Below this the phrase boundaries are not knowable and the line is fitted as one whole."),
    N("timing.collision_gap", "Overlap slack before two turns collide (seconds)"),
    B("timing.repair", "Allow a bounded rewrite when a line cannot fit", "Tries an existing take first; a rewrite is charged to the shared request budget."),
  ]), group("Pace", [
    C("timing.pacing", "Keep each character's pace steady", ["speaker", "off"], "Speaker keeps one character's lines in a scene near one pace, so a line is not played at natural speed and the next 30% faster. A line that would need more is rewritten first, and a slow take is sped toward the others. Off fits every line on its own, as earlier releases did. Applies to whole-line timing."),
    N("timing.pace_tolerance", "Flag a line this far off its character's pace", "0.18 means 18% faster or slower than the character's other lines in the scene. Reported for review; it changes no audio."),
    N("timing.pace_local_range", "How far one line's compression may differ", "0.10 lets a line sit 0.1x either side of its character's compression, unless it needs more to fit its slot."),
    N("timing.pace_max_speedup", "Most to speed up a slow take", "1.15 means up to 15% faster, toward the character's usual pace."),
    N("timing.pace_scene_gap", "A silence this long starts a new scene (seconds)", "A character's pace is compared within a scene, not across the whole episode."),
  ]), group("Reactions and background", [
    C("coverage.mode", "Reaction coverage", ["off", "review", "retain"], "Off still lists every laugh, gasp and door the subtitles recorded, and changes no audio. Review prepares the sound so you can hear it next to the scene without it entering the dub. Retain also places it. Nothing is ever inserted without a decision."),
    N("coverage.gain_db", "Level of a placed sound (dB)"),
    N("coverage.handle_ms", "Margin when cutting from the original (ms)"),
    N("coverage.fade_ms", "Fade on a placed sound (ms)"),
    N("coverage.max_seconds", "Longest sound to place (seconds)", "A longer window is a scene, not a reaction."),
    B("coverage.leakage_check", "Screen for source-language words", "Listens to retained sounds and to dialogue-free windows of the bed. Music vocals and reverberation cause false positives, so a hit is a suspicion to listen to."),
    B("coverage.generate", "Ask the engine for a reaction where it supports one", "An engine that cannot is recorded as unsupported, never as applied."),
  ]), group("Scene space and devices", [
    C("treatments.mode", "Acoustic treatment", ["off", "on"], "Off places every line dry, exactly as earlier releases did. On lets a scene rule or a line put a room, a distance or a device around the voice. It never changes the acting or the level: the effect's own effect on loudness is measured and corrected."),
    C("treatments.default", "Default space", ["dry", "room", "distant", "phone", "radio"], "Used where no scene rule and no line override applies. Dry means no treatment at all."),
    N("treatments.intensity", "Intensity", "Between 0 and 1. Changes how strong the preset is, not how long its tail is."),
    N("treatments.max_tail", "Longest effect tail (seconds)", "A hard bound on ring-out past the words."),
    J("treatments.scenes", "Scene rules", 'A list, for example [{"start": 120, "end": 186.5, "preset": "phone"}]. A line belongs to the scene its start is in.'),
  ]), group("Export checks", [
    C("delivery.mode", "Check the exported track", ["off", "measure", "enforce"], "Measure reports everything and blocks nothing. Enforce lets a structural failure withhold the saved version and the library refresh, leaving the rendered file in place for diagnosis."),
    T("delivery.profile", "Delivery profile name", "Recorded on every report this profile grades."),
    N("delivery.sample_rate", "Expected sample rate", "0 accepts whatever the encoder produced."),
    N("delivery.channels", "Expected channels", "0 accepts any layout."),
    N("delivery.duration_tolerance", "Duration tolerance (seconds)", "How far the decoded dub may differ from the container before it counts as truncated."),
    N("delivery.start_tolerance", "Start-time tolerance (seconds)", "Encoder delay allowance on the added stream."),
    N("delivery.target_lufs", "Loudness target (LUFS)", "Leave blank to measure only. A number with no target is evidence; it is never reported as a pass against an unspecified standard."),
    N("delivery.lufs_tolerance", "Loudness tolerance (LU)"),
    N("delivery.true_peak_db", "True-peak ceiling (dBFS)", "Leave blank to measure only. Measured with ffmpeg's ebur128 meter; no broadcast or platform compliance is claimed."),
    N("delivery.placement_samples", "Cue windows to decode", "Head, middle and tail lines are decoded out of the finished file and checked for content."),
    B("delivery.check_original_streams", "Check nothing was dropped", "The dub is added; every track the source went in with must still be there."),
  ]), group("Clip boundaries", [
    B("boundaries.trim", "Trim generator padding", "Removes dead air outside the detected speech before timing correction. Internal pauses are never removed and the raw take is kept."),
    N("boundaries.handle_ms", "Protective margin (ms)", "Kept on each side of the detected speech."),
    N("boundaries.max_trim_seconds", "Most to remove per side (seconds)"),
    N("boundaries.min_trim_ms", "Smallest trim worth doing (ms)"),
    N("boundaries.threshold_db", "Speech threshold above noise (dB)"),
    N("boundaries.min_separation_db", "Least speech-to-noise separation (dB)", "Below this the boundary is not knowable and the clip is left alone."),
    N("boundaries.edge_fade_in_ms", "Ease a voice in (ms)", "Applied only where a line would start mid-sound; a line that starts in silence is left alone. Keep it short so a consonant keeps its attack. 0 turns it off."),
    N("boundaries.edge_fade_out_ms", "Ease a voice out (ms)", "Applied only where a line would stop mid-sound, so a vowel or breath dies away instead of being cut. 0 turns it off."),
    C("boundaries.edge_fade_curve", "Ease shape", ["hsin", "qsin", "tri"], "hsin is an S-curve, the softest start and finish; tri is linear."),
    N("boundaries.edge_fade_ms", "Edge fade (ms)", "The older single short linear fade at both ends. When above 0 it replaces the two eases above."),
    N("boundaries.edge_threshold_db", "Edge already smooth below (dB)"),
  ])]),
  tab("adaptive", "Envelopes", [{ ...group("Voice envelopes and background", [
    C("adaptive.mode", "Envelopes", ["off", "suggest", "apply"], "Off renders exactly as before. Suggest records a recommended envelope per line for review. Apply renders it; it needs a dialogue level approach other than legacy."),
    T("adaptive.judge", "Chosen by", "retrieval (a rule), kev/<model>, laya/<model> or llm:<model>, for example llm:ollama/gemma3:12b."),
    N("adaptive.envelope_strength", "Envelope strength", "Scales every envelope, 0 to 1.5."),
    N("adaptive.max_envelope_db", "Largest envelope move (dB)"),
    T("adaptive.background_policy", "Background policy", "A background template such as background/strong-ducking. Empty keeps the current sidechain ducking; a policy replaces it, never adds to it."),
    N("adaptive.max_bed_attenuation_db", "Deepest background dip (dB)"),
  ]), desc: "Templates are edited under Knowledge → Audio templates. Changing an envelope reprocesses existing takes; it never generates speech." },
  group("Episode analysis", [
    B("analysis.features", "Measure energy curves"),
    B("analysis.visual", "Analyse the picture", "Faces and mouth movement as evidence for you to check. Needs the vision extra and model files."),
    B("analysis.verify_tracks", "Check dub tracks line up before using them"),
    B("analysis.knowledge", "Extract title knowledge", "Reads the lines with a language model. Proposals are only used after you review them."),
    T("analysis.knowledge_model", "Knowledge model", "A Prompture model, for example ollama/gemma3:12b."),
    B("analysis.use_reference_scripts", "Read found transcripts beside the lines", "When title research found a transcript or screenplay for the episode, the extraction also sees its lines where their words match. It is somebody else's text, never the episode itself; off until it has proven itself."),
  ])]),
  tab("hardware", "Hardware", [group("This machine", [
    I("hardware", "Detected hardware", "What this Doblarr process can use for separation, diarization and transcription. voicebox is a separate program and picks its own device."),
  ]), group("Devices", [
    C("compute.device", "Default device", DEVICES, "Auto uses the first GPU, else the CPU, and never fails. A GPU chosen here that is missing stops the job before the stage starts, instead of quietly running on the CPU."),
    C("compute.separate_device", "Dialogue separation", STAGE_DEVICES, "Separation is the slowest stage on CPU; a GPU makes it minutes instead of tens of minutes."),
    C("compute.diarize_device", "Speaker diarization", STAGE_DEVICES),
    C("compute.transcribe_device", "Transcription", STAGE_DEVICES, "Whisper can use an NVIDIA GPU even when PyTorch is a CPU build. Inherit also honours the older transcribe.device setting."),
  ]), group("Memory", [
    B("compute.release_after_stage", "Free GPU memory after each stage", "Leaves room for voicebox, which synthesizes on the same GPU right after."),
    B("compute.log_memory", "Log GPU memory per stage", "Allocated and reserved memory before and after each stage, in the job log."),
    C("transcribe.compute_type", "Transcription precision", ["auto", "float16", "int8"], "Auto is float16 on a GPU and int8 on the CPU."),
    B("transcribe.keep_models_loaded", "Keep local models loaded", "Uses more memory. Enable only when the GPU can hold the active models."),
    N("separate.chunk_seconds", "Separate long files in windows of (seconds)", "A film is separated in overlapping windows of this length, so it needs the memory of one window, and a cancelled run resumes at the next one. 0 separates in one piece."),
  ])]),
  tab("decisions", "Decisions", [{ ...group("Decision model", [
    B("decisions.enabled", "Use typed decisions", "Rules read what a line's words say; the model is asked only where they are silent. Off turns every decision below off."),
    T("decisions.model", "Decision model", "laya/router runs locally for free. kev/kev-4b is self-hosted; typesafe/jev-latest is hosted and billed. If the model cannot load, the rules run alone."),
    N("decisions.apply_confidence", "Apply a model answer this sure", "Between 0 and 1. A rule that fires always applies; this only governs the model."),
    N("decisions.suggest_confidence", "Suggest one this sure", "Lower answers are dropped. A suggestion shows in review and changes nothing."),
  ]), desc: "The model reads text only. It never judges how a take sounds; that stays with the audio checks." },
  group("Decisions", [
    B("decisions.cutoffs", "Keep a cut-off line's ending", "A line interrupted mid-word keeps its hard stop instead of being eased out; one trailing off gets a longer fade."),
    B("decisions.delivery", "Whisper, shout or thought from the words", "Sets the delivery only on lines a reviewer has not set, from tags like (whispering) or a line in capitals."),
    B("decisions.title_cards", "Leave captions unspoken", "A caption such as NEW YORK, 1987 is kept as a timed event instead of being voiced."),
    B("decisions.reactions", "Reaction-only cues become events", "Only when a local check also finds no real words, as with the translator's flag."),
    B("decisions.sound_tags", "Name unrecognized sound tags", "Types a tag like [door creaks] so reaction and background coverage can use it."),
    B("decisions.rewrite_check", "Check timing rewrites", "Rejects a shortened line that dropped a name or a number, or that the model is sure changed the meaning, before paying to regenerate it."),
    B("decisions.treatments", "Suggest phone, radio or distant", "From the line's own words. Review suggestions only; nothing is applied."),
    B("decisions.review_order", "Review the likeliest problems first", "Orders review by how much each line's findings and uncertain decisions need a listen."),
  ])]),
  tab("output", "Output", [group("Files", [
    T("dub.track_name_template", "New track name", "Use {language_name} for the language label."),
    B("dub.preserve_versions", "Keep completed dub versions", "Save independent copies so later generations cannot replace an earlier output."),
    T("dub.version_name", "Version name", "For example: LATAM · quiet storytelling. Completed outputs also receive a content ID."),
    P("paths.output_dir", "Output directory"),
    C("dub.output_codec", "Dubbed audio format", ["aac", "flac", "copy"]),
    T("dub.output_bitrate", "AAC bitrate"),
  ])]),
  tab("queue", "Queue & storage", [group("Storage", [R(P("paths.work_dir", "Work directory"))])]),
  tab("advanced", "Advanced", [group("Web UI & logging", [
    R(T("web.host", "Host")), R(N("web.port", "Port")),
    R(P("general.log_file", "Log file")),
  ])]),
  // Always last: version, links, update status and the star prompt. Nothing to save.
  tab("about", "About", [{ ...group("About", []), panel: "about" }]),
];

// Flat lookup of every settings field by its config key.
const FIELD_BY_KEY = {};
SECTIONS.forEach(t => t.groups.forEach(g => g.fields.forEach(f => { if (f.k) FIELD_BY_KEY[f.k] = f; })));

function isBoolField(f) { return f.t === "choice" && Array.isArray(f.o) && f.o[0] === "On"; }

const PLAN_FIELDS = [
  { k: "target_lang", l: "Dub into", t: "choice", dyn: true,
    h: "Applied when a dub is queued for this title." },
  ...["dub.target_locale", "dub.preset", "dub.voice_mode", "voicebox.default_engine", "dub.cast_group", "dub.character_map", "transcribe.whisper_model", "transcribe.diarize",
    "translate.locale", "translate.adaptation", "translate.direction", "translate.character_notes",
    "translate.adapt_region", "translate.slang", "translate.reuse_memory",
    "dub.version_name", "dub.preserve_versions",
    "dub.duration_match", "dub.ducking_ratio", "dub.track_name_template", "dub.dry_run",
    // Per-title bypass for boundary preparation; the detector thresholds stay global.
    "boundaries.trim", "boundaries.edge_fade_ms", "boundaries.edge_fade_in_ms",
    "boundaries.edge_fade_out_ms",
    // Which timing owner and whether coverage may place a sound are per-title
    // choices; the thresholds behind them stay global.
    "timing.mode", "timing.pacing", "coverage.mode",
    // Which space a show is played in, and how hard its exports are checked,
    // are per-title choices; the thresholds behind them stay global.
    "treatments.mode", "treatments.default", "delivery.mode"]
    .map(k => ({ ...FIELD_BY_KEY[k], t: isBoolField(FIELD_BY_KEY[k]) ? "bool" : FIELD_BY_KEY[k].t })),
];


// Fill language-driven choice fields from GET /api/languages. The hardcoded
// fallbacks stay intact when the catalog is unavailable or adds nothing new.
function applyLanguageOptions(langs) {
  if (!langs || !langs.length) return;
  const spanish = langs.filter(l => l.base === "es" && l.region && l.supported).map(l => l.id);
  const localeField = FIELD_BY_KEY["translate.locale"];
  if (spanish.length) localeField.o = ["auto", ...localeField.o.slice(1),
    ...spanish.filter(id => !localeField.o.includes(id))];
  const supported = langs.filter(l => l.supported).map(l => l.id);
  if (supported.length) FIELD_BY_KEY["dub.target_locale"].o = ["", ...supported];
}

// Fill the device choices from the hardware probe: each device some stage can
// use, plus whatever is configured now, so a saved choice never disappears.
function deviceChoices(hw) {
  const ids = (hw?.devices || []).filter(d => (d.usable_by || []).length).map(d => d.id);
  const cuda = ids.filter(id => id.startsWith("cuda:"));
  return ["auto", "cpu", ...(cuda.length ? ["cuda", ...cuda] : []), ...ids.filter(id => id === "mps")];
}

function applyDeviceOptions(hw, current = () => undefined) {
  if (!hw) return;
  const base = deviceChoices(hw);
  for (const key of ["compute.device", "compute.separate_device", "compute.diarize_device", "compute.transcribe_device"]) {
    const field = FIELD_BY_KEY[key];
    const opts = key === "compute.device" ? [...base] : ["inherit", ...base];
    const now = current(key);
    if (now && !opts.includes(now)) opts.push(now);
    field.o = opts;
  }
}

const MASK = /^•+$/;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// What POST /api/config takes for a draft: only the keys that differ from the
// saved copy, nested by section. `restart` says one of them is read at start.
function settingsPayload(saved, draft) {
  const payload = {};
  let restart = false;
  for (const [section, values] of Object.entries(draft || {})) {
    if (!values || typeof values !== "object") continue;
    for (const [key, raw] of Object.entries(values)) {
      const before = saved?.[section]?.[key];
      if (same(raw, before)) continue;
      const f = FIELD_BY_KEY[`${section}.${key}`];
      let val = raw;
      // A masked secret keeps the stored one: it is never sent. "" (Clear) is.
      if (f?.t === "secret" && MASK.test(raw)) continue;
      if (f?.t === "list" && typeof raw === "string") val = raw.split(",").map(x => x.trim()).filter(Boolean);
      if (f?.t === "json" && typeof raw === "string") {
        // A list setting (scene rules, custom voice models) stays a list of objects.
        const list = Array.isArray(before);
        try {
          // An emptied box is the empty list or dictionary, not a mistake.
          val = raw.trim() ? JSON.parse(raw) : list ? [] : {};
          const ok = list ? Array.isArray(val) && val.every(x => x && typeof x === "object" && !Array.isArray(x))
            : val && !Array.isArray(val) && typeof val === "object" && Object.values(val).every(x => typeof x === "string");
          if (!ok) throw new Error();
        } catch {
          return { error: `${f.l}: enter a JSON ${list ? "list of objects" : "object with text values"}.` };
        }
      }
      if (same(val, before)) continue;
      (payload[section] = payload[section] || {})[key] = val;
      restart = restart || Boolean(f?.restart);
    }
  }
  return { payload, restart };
}

// Each service URL with a Test button: the service POST /api/config/test/<service>
// knows it by, its secret's config key, and the name the secret travels under.
const TESTS = {
  "connect.radarr_url": ["radarr", "connect.radarr_api_key", "api_key"],
  "connect.sonarr_url": ["sonarr", "connect.sonarr_api_key", "api_key"],
  "connect.plex_url": ["plex", "connect.plex_token", "token"],
  "voicebox.base_url": ["voicebox"],
  "voicestudio.base_url": ["voicestudio", "voicestudio.api_key", "api_key"],
  "marcarr.url": ["marcarr", "marcarr.api_key", "api_key"],
};
const at = (doc, dotted) => dotted.split(".").reduce((o, k) => o?.[k], doc);

// What the Test button of the URL field `key` sends: the draft address and the
// draft secret, by the kit's rule. A typed secret goes as typed and a cleared
// one as "". The mask goes as the mask (the browser never holds the stored
// secret; the server fills it in), and only while the address is the saved
// one (the kit ignores spaces around it, a trailing slash and the case of the
// host): for a new address it goes as "", so the stored secret stays home
// (`heldBack`). `relatedKey` is the draft secret, whose change makes an
// earlier answer stale. Null when the field has no test.
function connectionTest(key, draft, saved = draft) {
  if (!TESTS[key]) return null;
  const [service, secretKey, name] = TESTS[key];
  const url = doc => String(at(doc, key) ?? "");
  const body = { url: url(draft) };
  if (!secretKey) return { service, body };
  const secret = at(draft, secretKey) ?? "";
  body[name] = secretForTest(secret, { savedSecret: at(saved, secretKey) ?? "", draftUrl: body.url, savedUrl: url(saved) });
  return { service, body, relatedKey: secret, heldBack: MASK.test(secret) && body[name] === "" };
}

// Marcarr's answer about each module Doblarr needs, as the kit's status rows.
// Pending: asked for, waiting for approval in Marcarr. Blocked: it cannot run.
// Degraded: it runs without an input it can do without (scenes without
// subtitles). Off: turned off on purpose.
function marcarrModules(status) {
  return Object.entries(status?.modules || {}).map(([name, m]) => {
    const blocked = m.blocked_by || [], without = m.degraded_by || [];
    const degraded = m.enabled && (m.effective === "degraded" || without.length > 0);
    const off = (m.effective || m.state || m.status) === "off" && !blocked.length;
    const pending = !m.enabled && [m.state, m.effective].includes("needs_approval");
    const state = pending ? "pending" : !m.enabled ? (off ? "off" : "blocked") : degraded ? "degraded" : "on";
    // Marcarr's reason names the steps; the lists are the fallback when it sends none.
    const why = m.reason || m.detail || (pending ? "Waiting for approval in Marcarr" : "")
      || (!m.enabled && blocked.length ? `Needs ${blocked.join(", ")}` : "")
      || (degraded && without.length ? `Runs without ${without.join(", ")}` : "");
    const reason = [(!m.enabled || degraded) && why, m.install].filter(Boolean).join(" · ");
    return { name, status: state, reason };
  });
}

export { SECTIONS, FIELD_BY_KEY, settingsPayload, connectionTest, marcarrModules, PLAN_FIELDS, isBoolField, applyLanguageOptions, applyDeviceOptions, deviceChoices };
