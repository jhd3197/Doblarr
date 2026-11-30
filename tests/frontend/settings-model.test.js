import assert from 'node:assert/strict';
import test from 'node:test';

import { FIELD_BY_KEY, PLAN_FIELDS, SECTIONS, connectionTest, marcarrModules, settingsPayload } from '../../ui/src/lib/settings-model.js';
import { SOURCES } from '../../ui/src/lib/scene-player.js';

// Settings describe presentation only, so what these check is that every
// control a person can reach corresponds to a real config key and says what it
// does. A dial with no explanation is how a feature gets turned on by someone
// who could not have known what it would change.

const groupTitles = SECTIONS.flatMap(section => section.groups.map(g => g.title));

test('the new audio sections are reachable from the settings page', () => {
  assert.ok(groupTitles.includes('Scene space and devices'));
  assert.ok(groupTitles.includes('Export checks'));
});

test('every treatment and delivery control exists and is explained', () => {
  const keys = [
    'treatments.mode', 'treatments.default', 'treatments.intensity',
    'treatments.max_tail', 'treatments.scenes',
    'delivery.mode', 'delivery.profile', 'delivery.sample_rate', 'delivery.channels',
    'delivery.duration_tolerance', 'delivery.start_tolerance', 'delivery.target_lufs',
    'delivery.lufs_tolerance', 'delivery.true_peak_db', 'delivery.placement_samples',
    'delivery.check_original_streams',
  ];
  for (const key of keys) {
    const field = FIELD_BY_KEY[key];
    assert.ok(field, `${key} has no settings field`);
    assert.ok(field.l, `${key} has no label`);
  }
  // The two that change what is rendered or what is blocked have to explain it.
  assert.match(FIELD_BY_KEY['treatments.mode'].h, /never changes the acting/);
  assert.match(FIELD_BY_KEY['delivery.mode'].h, /withhold the saved version/);
});

test('an unset loudness target is described as measurement, not as a pass', () => {
  assert.match(FIELD_BY_KEY['delivery.target_lufs'].h, /Leave blank to measure only/);
  assert.match(FIELD_BY_KEY['delivery.target_lufs'].h, /never reported as a pass/);
  assert.match(FIELD_BY_KEY['delivery.true_peak_db'].h, /no broadcast or platform compliance/);
});

test('the treatment presets offered are exactly the ones the backend knows', () => {
  assert.deepEqual(FIELD_BY_KEY['treatments.default'].o,
    ['dry', 'room', 'distant', 'phone', 'radio']);
  assert.deepEqual(FIELD_BY_KEY['treatments.mode'].o, ['off', 'on']);
  assert.deepEqual(FIELD_BY_KEY['delivery.mode'].o, ['off', 'measure', 'enforce']);
});

test('a title can choose its own space and export policy', () => {
  const keys = PLAN_FIELDS.map(f => f.k);
  assert.ok(keys.includes('treatments.mode'));
  assert.ok(keys.includes('treatments.default'));
  assert.ok(keys.includes('delivery.mode'));
  // per-episode detail deliberately does not travel to a title plan
  assert.ok(!keys.includes('treatments.scenes'));
  assert.ok(!keys.includes('treatments.lines'));
});

test('the scene player offers the dry line and the treated line separately', () => {
  const kinds = SOURCES.map(s => s.kind);
  assert.ok(kinds.includes('dry'));
  assert.ok(kinds.includes('treated'));
  // both are single files, not views of the scene window, so switching to one
  // must not try to convert a scene position into a window offset
  for (const kind of ['dry', 'treated']) {
    assert.equal(SOURCES.find(s => s.kind === kind).window, undefined);
  }
  // and they sit next to the processed line rather than among the stems
  assert.ok(kinds.indexOf('dry') === kinds.indexOf('line') + 1);
});

test('the Hardware section holds the device and memory controls', () => {
  const hardware = SECTIONS.find(t => t.id === 'hardware');
  assert.ok(hardware, 'no Hardware section');
  const keys = hardware.groups.flatMap(g => g.fields.map(f => f.k).filter(Boolean));
  assert.deepEqual(keys, [
    'compute.device', 'compute.separate_device', 'compute.diarize_device',
    'compute.transcribe_device', 'compute.release_after_stage', 'compute.log_memory',
    'transcribe.compute_type', 'transcribe.keep_models_loaded', 'separate.chunk_seconds',
  ]);
  const info = hardware.groups[0].fields[0];
  assert.equal(info.t, 'info');
  assert.equal(info.k, undefined, 'a read-only block is never saved');
  assert.ok(!('hardware' in FIELD_BY_KEY));
  // moved, not duplicated: the Transcript section no longer offers them
  const speech = SECTIONS.find(t => t.id === 'speech').groups.flatMap(g => g.fields.map(f => f.k));
  assert.ok(!speech.includes('transcribe.device'));
  assert.ok(!speech.includes('transcribe.compute_type'));
  assert.ok(!speech.includes('transcribe.keep_models_loaded'));
});

test('device choices come from the probe, with a fallback and the saved value kept', async () => {
  const { applyDeviceOptions, deviceChoices } = await import('../../ui/src/lib/settings-model.js');
  assert.deepEqual(FIELD_BY_KEY['compute.device'].o, ['auto', 'cpu', 'cuda', 'mps']);
  assert.deepEqual(deviceChoices({ devices: [] }), ['auto', 'cpu']);
  const hw = { devices: [
    { id: 'cuda:0', usable_by: ['separate', 'diarize', 'transcribe'] },
    { id: 'cuda:1', usable_by: ['separate', 'diarize', 'transcribe'] },
    { id: 'cuda:2', usable_by: [] },
  ] };
  applyDeviceOptions(hw, key => (key === 'compute.separate_device' ? 'cuda:5' : undefined));
  assert.deepEqual(FIELD_BY_KEY['compute.device'].o, ['auto', 'cpu', 'cuda', 'cuda:0', 'cuda:1']);
  assert.deepEqual(FIELD_BY_KEY['compute.diarize_device'].o,
    ['inherit', 'auto', 'cpu', 'cuda', 'cuda:0', 'cuda:1']);
  assert.ok(FIELD_BY_KEY['compute.separate_device'].o.includes('cuda:5'));
  applyDeviceOptions(null);  // probe unavailable: choices stay as they were
  assert.ok(FIELD_BY_KEY['compute.device'].o.includes('cuda:0'));
});

test('steady pacing is a visible timing choice a title can make', () => {
  assert.deepEqual(FIELD_BY_KEY['timing.pacing'].o, ['speaker', 'off']);
  assert.match(FIELD_BY_KEY['timing.pacing'].h, /as earlier releases did/);
  for (const key of ['timing.pace_tolerance', 'timing.pace_local_range',
    'timing.pace_max_speedup', 'timing.pace_scene_gap']) assert.ok(FIELD_BY_KEY[key]?.h, key);
  assert.ok(PLAN_FIELDS.map(f => f.k).includes('timing.pacing'));
});

test('the translation prep pass is opt-in and says what it costs', () => {
  const field = FIELD_BY_KEY['translate.prepass'];
  assert.deepEqual(field.o, ['off', 'summary', 'summary_terms']);
  assert.match(field.h, /never enter the glossary on their own/);
  assert.match(field.h, /Costs extra requests/);
});

test('voices ease in and out, and each ease says when it applies', () => {
  for (const key of ['boundaries.edge_fade_in_ms', 'boundaries.edge_fade_out_ms']) {
    assert.match(FIELD_BY_KEY[key].h, /mid-sound/, key);
  }
  assert.deepEqual(FIELD_BY_KEY['boundaries.edge_fade_curve'].o, ['hsin', 'qsin', 'tri']);
  assert.match(FIELD_BY_KEY['dub.duck_attack_ms'].h, /eases them down/);
  const plan = PLAN_FIELDS.map(f => f.k);
  assert.ok(plan.includes('boundaries.edge_fade_in_ms') && plan.includes('boundaries.edge_fade_out_ms'));
});

test('title research is off by default and says what leaves the machine', () => {
  const field = FIELD_BY_KEY['research.enabled'];
  assert.ok(field, 'research.enabled has no settings field');
  assert.match(field.h, /Only the title or your question leaves this machine/);
  for (const key of ['research.model', 'research.depth', 'research.max_cost_usd',
    'research.opensubtitles_api_key', 'research.tmdb_api_key', 'research.kitsunekko_mirror']) {
    assert.ok(FIELD_BY_KEY[key], `${key} has no settings field`);
  }
});

test('sections follow the shared settings order, ids and labels', () => {
  assert.deepEqual(SECTIONS.map(s => [s.id, s.label]), [
    ['general', 'General'], ['access', 'Access'], ['marcarr', 'Marcarr'],
    ['connections', 'Connections'], ['plex-labels', 'Plex labels'],
    ['research', 'Research'], ['discovery', 'Discovery'], ['speech', 'Transcript'],
    ['translate', 'Translation'], ['voices', 'Voices'], ['audio', 'Timing & mix'],
    ['adaptive', 'Envelopes'], ['hardware', 'Hardware'], ['decisions', 'Decisions'],
    ['output', 'Output'], ['queue', 'Queue & storage'], ['advanced', 'Advanced'], ['about', 'About'],
  ]);
  // About is always last, with Advanced in the shared slot just before it; it saves nothing.
  assert.deepEqual(SECTIONS.at(-1).groups.flatMap(g => g.fields), []);
  // Marcarr's own fields left Connections for the Marcarr section.
  const keysOf = id => SECTIONS.find(s => s.id === id).groups.flatMap(g => g.fields.map(f => f.k));
  assert.deepEqual(keysOf('marcarr'),
    ['marcarr.url', 'marcarr.api_key', 'marcarr.register_key', 'marcarr.use_for_vision']);
  assert.ok(!keysOf('connections').some(k => k.startsWith('marcarr.')));
  assert.ok(keysOf('connections').includes('connect.plex_url'));
  assert.deepEqual(keysOf('access'), ['web.api_key']);
});

test('every key and token is a secret field', () => {
  const secrets = Object.values(FIELD_BY_KEY).filter(f => f.t === 'secret').map(f => f.k).sort();
  assert.deepEqual(secrets, ['connect.plex_token', 'connect.radarr_api_key', 'connect.sonarr_api_key',
    'marcarr.api_key', 'marcarr.register_key', 'research.opensubtitles_api_key',
    'research.tmdb_api_key', 'voicestudio.api_key', 'web.api_key']);
});

test('a save sends only what changed: never a masked secret, and "" for a cleared one', () => {
  const saved = {
    connect: { radarr_url: 'http://radarr:7878', radarr_api_key: '••••••', sonarr_api_key: '' },
    general: { target_languages: ['en', 'es'] },
    dub: { teaser_minutes: 3, dry_run: true },
    web: { host: '127.0.0.1', port: 6363, api_key: '••••••' },
  };
  const draft = structuredClone(saved);
  assert.deepEqual(settingsPayload(saved, draft), { payload: {}, restart: false });
  draft.dub.teaser_minutes = 5;
  draft.general.target_languages = 'en, es';  // retyped to the same list
  assert.deepEqual(settingsPayload(saved, draft), { payload: { dub: { teaser_minutes: 5 } }, restart: false });
  draft.connect.radarr_api_key = '';        // Clear pressed
  assert.deepEqual(settingsPayload(saved, draft),
    { payload: { dub: { teaser_minutes: 5 }, connect: { radarr_api_key: '' } }, restart: false });
  draft.connect.radarr_api_key = '••••••';  // Discard, or Change with nothing typed
  draft.connect.sonarr_api_key = 'new-key';
  draft.general.target_languages = 'en, fr ,';
  draft.web.port = 7000;
  assert.deepEqual(settingsPayload(saved, draft), { restart: true, payload: {
    dub: { teaser_minutes: 5 }, connect: { sonarr_api_key: 'new-key' },
    general: { target_languages: ['en', 'fr'] }, web: { port: 7000 },
  } });
});

test('a dictionary must be an object of text and a list setting a list of objects', () => {
  const saved = { translate: { glossary: {} }, treatments: { scenes: [] } };
  const send = (section, key, text) => settingsPayload(saved, { ...saved, [section]: { [key]: text } });
  assert.match(send('translate', 'glossary', 'not JSON').error, /Names and terminology: enter a JSON object/);
  assert.match(send('translate', 'glossary', '["Sora"]').error, /enter a JSON object/);
  assert.deepEqual(send('translate', 'glossary', '{"Sora": "Sora"}').payload, { translate: { glossary: { Sora: 'Sora' } } });
  assert.match(send('treatments', 'scenes', '{"start": 1}').error, /Scene rules: enter a JSON list of objects/);
  assert.deepEqual(send('treatments', 'scenes', '[{"start": 1, "end": 2, "preset": "phone"}]').payload,
    { treatments: { scenes: [{ start: 1, end: 2, preset: 'phone' }] } });
  // An emptied box is the empty dictionary or list, not a mistake.
  const full = { translate: { glossary: { Sora: 'Sora' } }, treatments: { scenes: [{ start: 1 }] } };
  assert.deepEqual(settingsPayload(full, { ...full, translate: { glossary: ' ' } }).payload, { translate: { glossary: {} } });
  assert.deepEqual(settingsPayload(full, { ...full, treatments: { scenes: '' } }).payload, { treatments: { scenes: [] } });
});

test('Marcarr modules become status rows with a short reason', () => {
  const module = extra => ({ status: 'available', enabled: true, state: 'on', detail: '', install: '',
    effective: 'on', reason: '', blocked_by: [], degraded_by: [], ...extra });
  assert.deepEqual(marcarrModules(null), []);
  assert.deepEqual(marcarrModules({ modules: {
    shots: module({ reason: 'On in Settings' }),
    scenes: module({ effective: 'degraded', degraded_by: ['subtitles'] }),
    faces: module({ enabled: false, state: 'blocked', effective: 'blocked', blocked_by: ['shots'] }),
    tags: module({ enabled: false, state: 'off', effective: 'off', reason: 'Off in Settings' }),
    cast: module({ enabled: false, state: 'missing', effective: '', install: 'pip install marcarr[cast]' }),
    places: module({ enabled: false, state: 'needs_approval', effective: 'needs_approval' }),
    plates: module({ effective: 'effective' }),
  } }), [
    { name: 'shots', status: 'on', reason: '' },
    { name: 'scenes', status: 'degraded', reason: 'Runs without subtitles' },
    { name: 'faces', status: 'blocked', reason: 'Needs shots' },
    { name: 'tags', status: 'off', reason: 'Off in Settings' },
    { name: 'cast', status: 'blocked', reason: 'pip install marcarr[cast]' },
    { name: 'places', status: 'pending', reason: 'Waiting for approval in Marcarr' },
    { name: 'plates', status: 'on', reason: '' },
  ]);
});

test('a URL test sends the draft address, and the secret by the kit rule', () => {
  const saved = {
    connect: { radarr_url: 'http://radarr.test:7878', radarr_api_key: '••••••',
      sonarr_url: 'http://sonarr.test:8989', sonarr_api_key: '••••••', plex_url: 'http://plex.test:32400', plex_token: '••••••' },
    voicebox: { base_url: 'http://voicebox.test:17493' },
    voicestudio: { base_url: 'http://studio.test:8000', api_key: null },
    marcarr: { url: 'http://marcarr.test:7470', api_key: '••••••', register_key: 'other' },
  };
  const draft = structuredClone(saved);
  const sent = key => { const t = connectionTest(key, draft, saved); return [t.service, t.body]; };
  // The mask stands for the stored key, which the server fills in: the browser never has it.
  // Spaces around the saved address, a trailing slash and the case of the host are not a new address.
  // The address goes as typed; the server strips it.
  for (const same of [' http://radarr.test:7878 ', 'http://radarr.test:7878/', 'HTTP://Radarr.Test:7878']) {
    draft.connect.radarr_url = same;
    assert.deepEqual(connectionTest('connect.radarr_url', draft, saved),
      { service: 'radarr', body: { url: same, api_key: '••••••' }, relatedKey: '••••••', heldBack: false });
  }
  // A new address never gets the stored key: the mask goes as an empty secret.
  draft.connect.radarr_url = 'http://elsewhere.test:7878';
  assert.deepEqual(connectionTest('connect.radarr_url', draft, saved),
    { service: 'radarr', body: { url: 'http://elsewhere.test:7878', api_key: '' }, relatedKey: '••••••', heldBack: true });
  draft.marcarr.url = 'http://marcarr.test:7470/other';
  assert.deepEqual(sent('marcarr.url'), ['marcarr', { url: 'http://marcarr.test:7470/other', api_key: '' }]);
  // A typed key goes as typed, to any address, and nothing is held back.
  draft.connect.radarr_api_key = 'typed';
  assert.deepEqual(connectionTest('connect.radarr_url', draft, saved),
    { service: 'radarr', body: { url: 'http://elsewhere.test:7878', api_key: 'typed' }, relatedKey: 'typed', heldBack: false });
  // A cleared key is tested as empty: the stored one is not put back.
  draft.connect.sonarr_api_key = '';
  assert.deepEqual(connectionTest('connect.sonarr_url', draft, saved),
    { service: 'sonarr', body: { url: 'http://sonarr.test:8989', api_key: '' }, relatedKey: '', heldBack: false });
  assert.deepEqual(sent('connect.plex_url'), ['plex', { url: 'http://plex.test:32400', token: '••••••' }]);
  // No secret at all, and one that was never set.
  assert.deepEqual(connectionTest('voicebox.base_url', draft, saved),
    { service: 'voicebox', body: { url: 'http://voicebox.test:17493' } });
  assert.deepEqual(sent('voicestudio.base_url'), ['voicestudio', { url: 'http://studio.test:8000', api_key: '' }]);
  assert.equal(connectionTest('translate.endpoint', draft, saved), null);
  // Every URL field has a test.
  assert.deepEqual(Object.values(FIELD_BY_KEY).filter(f => f.t === 'url' && !connectionTest(f.k, draft, saved)), []);
});
