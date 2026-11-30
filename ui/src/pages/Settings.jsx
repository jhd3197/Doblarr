import { useState } from 'react';
import { redirect, useBlocker, useLocation, useNavigate, useOutletContext } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import {
  AuthPanel, Field, MarcarrConnectionPanel, NumberField, PathField, SecretField, Segmented, SelectField,
  SettingsCard, SettingsSection, SettingsShell, TextAreaField, TextField, ToggleField, UrlField,
  searchWithSection, sectionFromSearch, useDraft, useUnsavedGuard,
} from '@marcarr/settings-kit';
import '@marcarr/settings-kit/tokens.css';
import '@marcarr/settings-kit/settings.css';
import './settings.css';
import { configQuery, ensure, hardwareQuery, languagesQuery, marcarrQuery, queryClient, statusQuery } from '../lib/queries.js';
import { api } from '../lib/api.js';
import { confirmDialog } from '../lib/dialogs.js';
import { safeSet } from '../lib/storage.js';
import { REPO_URL, STARRED_KEY } from '../lib/star.js';
import { applyDeviceOptions, connectionTest, isBoolField, marcarrModules, SECTIONS, settingsPayload } from '../lib/settings-model.js';
import { hardwareDetails } from '../lib/hardware.js';

const IDS = SECTIONS.map(s => s.id);
// Ids older links still carry.
const LEGACY = { plexlabels: 'plex-labels' };
// The address of a section; also where /settings/<id> links of earlier releases land.
export const sectionUrl = id => `/settings?section=${encodeURIComponent(LEGACY[id] || id)}`;

const configValue = (config, dotted) =>
  dotted.split('.').reduce((o, k) => (o && o[k] !== undefined ? o[k] : undefined), config);

export async function settingsLoader({ request }) {
  const url = new URL(request.url);
  const asked = new URLSearchParams(url.search);
  for (const name of ['section', 'tab']) if (LEGACY[asked.get(name)]) asked.set(name, LEGACY[asked.get(name)]);
  const id = sectionFromSearch(asked.toString(), IDS);
  // One address per section: ?tab=, a legacy id and an unknown one all land on ?section=<id>.
  if (url.searchParams.get('section') !== id || url.searchParams.has('tab'))
    throw redirect(`/settings${searchWithSection(url.search, id)}`);
  // Locale and device choices come from the language catalog and the hardware probe.
  const [config, , hw] = await Promise.all([ensure(configQuery), ensure(languagesQuery), ensure(hardwareQuery)]);
  applyDeviceOptions(hw, key => configValue(config, key));
  return null;
}

// The browser sends the key it has stored; a key changed here replaces it.
function rememberKey(key) {
  safeSet('doblarr_api_key', key);
  window.dispatchEvent(new Event('doblarr-api-key'));
}

function HardwareInfo({ field }) {
  const { data: hw } = useQuery(hardwareQuery);
  async function refresh() {
    const report = await api('hardware?refresh=1').catch(() => null);
    const config = queryClient.getQueryData(['config']);
    applyDeviceOptions(report, key => configValue(config, key));
    queryClient.setQueryData(['hardware'], report);  // the sidebar and Overview card follow
  }
  return (
    <Field label={field.l} top hint={field.h}>
      <div className="settings-status msk-mono" id="hardwareInfo">
        {hardwareDetails(hw, hw?.memory).map(line => <div key={line}>{line}</div>)}
      </div>
      <button type="button" className="msk-btn msk-sm" onClick={refresh}>Refresh</button>
    </Field>
  );
}

// Read-only: whether Doblarr is registered with Marcarr; the modules follow as status rows.
function MarcarrStatus({ st }) {
  if (!st) return <div className="settings-status msk-hint" id="marcarrStatus">Status unavailable.</div>;
  const head = !st.configured ? 'Not configured.'
    : st.registered ? `Registered with Marcarr${st.needs.length ? '' : '; no modules needed'}.`
      : 'Not registered yet.';
  return (
    <div className="settings-status msk-hint" id="marcarrStatus">
      <div>{head}</div>
      {st.error && <div>Last error: {st.error}</div>}
      {st.fallback && <div>Registered without the callback: {st.fallback}</div>}
      {st.last_heartbeat && <div>Last heartbeat: {new Date(st.last_heartbeat).toLocaleString()}</div>}
    </div>
  );
}

// Tries the draft address of a URL field without saving it; the server answers {ok, message}.
const runTest = (key, draft) => {
  const { service, body } = connectionTest(key, draft);
  return api(`config/test/${service}`, { method: 'POST', json: body });
};

const MARCARR_KEYS = { url: 'url', apiKey: 'api_key', registerKey: 'register_key' };

// The kit's panel takes the test's state from outside, unlike a UrlField of its own.
function MarcarrPanel({ draft, set, reset, children }) {
  const { data: st } = useQuery(marcarrQuery);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState(null);
  const values = draft.marcarr || {};
  async function test() {
    setTesting(true);
    const r = await runTest('marcarr.url', draft).catch(err => ({ ok: false, message: err.message }));
    setResult({ ok: Boolean(r.ok), text: r.message });
    setTesting(false);
  }
  return (
    <MarcarrConnectionPanel url={values.url || ''} apiKey={values.api_key || ''} registerKey={values.register_key || ''}
      onChange={patch => {
        setResult(null);  // the answer was about the address and key as they were
        set('marcarr', Object.fromEntries(Object.entries(patch).map(([k, v]) => [MARCARR_KEYS[k], v])));
      }}
      onTest={test} testing={testing} result={result}
      status={<MarcarrStatus st={st} />} modules={marcarrModules(st)} reset={reset}>
      {children}
    </MarcarrConnectionPanel>
  );
}

const UPDATE_TEXT = {
  current: u => `Doblarr ${u.current} is the latest release.`,
  available: u => `Doblarr ${u.latest} is available; this is ${u.current}.`,
  unknown: () => 'Could not find out: GitHub did not answer, or there is no release yet.',
};

// Always the last section: version, update status, links, where the data is, and the star prompt.
function About({ config }) {
  const { data: status } = useQuery(statusQuery);
  const [update, setUpdate] = useState(null);  // null: not asked; 'checking'; else the server's answer
  async function check() {
    setUpdate('checking');
    setUpdate(await api('updates').catch(() => ({ status: 'unknown' })));
  }
  const link = (href, text) => <a className="msk-btn msk-sm" href={href} target="_blank" rel="noopener noreferrer">{text}</a>;
  return (
    <>
      <SettingsSection id="about" title="About">
        <Field label="Version"><span className="msk-mono" id="aboutVersion">{status?.version || 'unknown'}</span></Field>
        <Field label="Updates" hint="Asks GitHub for the latest release, only when you press the button.">
          <span id="updateStatus" className="settings-update" data-state={update?.status || ''}>
            {!update ? 'Not checked.' : update === 'checking' ? 'Checking…' : (UPDATE_TEXT[update.status] || UPDATE_TEXT.unknown)(update)}
          </span>
          <button type="button" className="msk-btn msk-sm" disabled={update === 'checking'} onClick={check}>Check for updates</button>
          {update?.status === 'available' && link(update.url, 'Release notes')}
        </Field>
        <Field label="Links">
          {link(REPO_URL, 'GitHub')}{link(`${REPO_URL}/issues`, 'Issues')}
          {link(`${REPO_URL}#readme`, 'Documentation')}{link(`${REPO_URL}/releases`, 'Releases')}
        </Field>
        <PathField label="Data folder" value={config.paths?.work_dir || ''} />
        <PathField label="Log file" value={config.general?.log_file || 'Not set'} />
      </SettingsSection>
      <SettingsSection id="about-star" title="Enjoying Doblarr?">
        <SettingsCard>
          <Field label={<><span aria-hidden="true">★</span> Star the repo</>}>
            <span className="msk-hint settings-star">Please don&apos;t forget to star the repo. It&apos;s free and helps the project go a long way.</span>
            <a className="msk-btn msk-pri" href={REPO_URL} target="_blank" rel="noopener noreferrer" data-star-go
              onClick={() => safeSet(STARRED_KEY, '1')}>Star on GitHub</a>
          </Field>
        </SettingsCard>
      </SettingsSection>
    </>
  );
}

// One setting, as the kit field its type calls for.
function Setting({ field: f, value, onChange, showKeys, reset, onTest }) {
  // The config key sits under the label; the field keeps its plain name for assistive tech.
  const label = showKeys ? <>{f.l}<code className="settings-key">{f.k}</code></> : f.l;
  const hint = f.h || undefined;
  const text = value === undefined || value === null ? '' : value;
  const common = { label, hint, onChange };
  if (f.t === 'secret') return <SecretField {...common} aria-label={f.l} value={text} reset={reset} />;
  if (f.t === 'url') return <UrlField {...common} value={String(text)} onTest={onTest} />;
  if (f.t === 'path') return <PathField {...common} value={String(text)} />;
  // An emptied number is "unset", as the server stores it.
  if (f.t === 'number') return <NumberField {...common} value={text} onChange={v => onChange(v === '' ? null : v)} />;
  if (f.t === 'list') return <TextField {...common} mono value={Array.isArray(text) ? text.join(', ') : String(text)} />;
  if (f.t === 'json') {
    return <TextAreaField {...common} json
      value={typeof text === 'string' ? text : JSON.stringify(text, null, 2)} />;
  }
  if (f.t === 'choice') {
    if (isBoolField(f)) return <ToggleField label={label} aria-label={f.l} on={Boolean(value)} onChange={onChange} description={hint} />;
    if (f.o.length <= 3 && !f.emptyLabel) {
      return (
        <Field label={label} hint={hint}>
          <Segmented label={f.l} value={text} options={f.o.map(o => [o, o])} onChange={onChange} />
        </Field>
      );
    }
    // A saved choice the list no longer offers stays selectable.
    const choices = f.o.includes(text) ? f.o : [...f.o, text];
    return <SelectField {...common} value={String(text)}
      options={choices.map(o => ({ value: o, label: o === '' && f.emptyLabel ? f.emptyLabel : o }))} />;
  }
  return <TextField {...common} value={String(text)} />;
}

export function Settings() {
  const theme = useOutletContext();
  const location = useLocation();
  const navigate = useNavigate();
  const { data: config, error: loadError } = useQuery(configQuery);
  useQuery(hardwareQuery);  // a refreshed probe changes the device choices drawn here
  const { saved, draft, set, dirty, discard, commit, reset } = useDraft(config);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [showKeys, setShowKeys] = useState(false);
  const [restart, setRestart] = useState(false);
  const [renewed, setRenewed] = useState(false);
  const current = SECTIONS.find(s => s.id === sectionFromSearch(location.search, IDS));

  // Leaving for another page with unsaved edits asks first (the app's own dialog; the
  // kit has no prompt). Moving between ?section= values stays on this path and is free.
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    dirty && currentLocation.pathname !== nextLocation.pathname);
  useUnsavedGuard({
    when: dirty,  // also keeps the browser's warning before a reload or a closed tab
    blocker,
    onBlock: async ({ proceed, reset: stay }) => {
      const leave = await confirmDialog({ title: 'Leave settings?', confirmLabel: 'Leave', danger: true,
        message: 'You have unsaved changes. They are lost if you leave this page.' });
      if (leave) proceed(); else stay();
    },
  });

  async function save() {
    const { payload, restart: atStart, error: invalid } = settingsPayload(saved, draft);
    if (invalid) { setError(invalid); return; }
    setError('');
    // Only the spelling differs (a reformatted JSON box, a retyped list): nothing to send.
    if (!Object.keys(payload).length) { discard(); return; }
    if (payload.web?.api_key === '' && !await confirmDialog({ title: 'Remove the API key?', confirmLabel: 'Remove key', danger: true,
      message: 'Without a key, anyone who can reach Doblarr can use its API, until it restarts and makes a new one.' })) return;
    setSaving(true);
    try {
      const data = await api('config', { method: 'POST', json: payload });
      if (payload.web?.api_key) rememberKey(payload.web.api_key);
      queryClient.setQueryData(['config'], data.config);
      queryClient.invalidateQueries({ queryKey: ['library'] });  // connect.* may have changed
      queryClient.invalidateQueries({ queryKey: ['marcarr'] });  // registers again on a new URL or key
      commit(data.config);
      if (atStart) setRestart(true);
    } catch (err) {
      setError(err.message);  // the draft stays as typed
    } finally {
      setSaving(false);
    }
  }

  // A generated key is saved at once, apart from the draft, and shown once by the panel.
  async function renewKey() {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    const key = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_');
    await api('config', { method: 'POST', json: { web: { api_key: key } } });
    rememberKey(key);
    setRenewed(true);
    return key;
  }

  const fields = list => list.map(f => {
    if (f.t === 'info') return <HardwareInfo key={f.id} field={f} />;
    const [section, key] = f.k.split('.');
    return <Setting key={f.k} field={f} value={draft[section]?.[key]} showKeys={showKeys} reset={reset}
      onChange={v => set(section, { [key]: v })}
      onTest={connectionTest(f.k, draft) ? () => runTest(f.k, draft) : undefined} />;
  });

  function group(g, i) {
    if (g.panel === 'access') {
      return (
        <AuthPanel key="access" adminSet={renewed || Boolean(saved.web?.api_key)} onRenewAdminKey={renewKey}
          description="Every request to Doblarr's API carries this key (web.api_key in config.yaml), as the X-Api-Key header.">
          {fields(g.fields)}
        </AuthPanel>
      );
    }
    // The panel draws the URL and the two keys itself; the rest go inside it, after the modules.
    if (g.panel === 'marcarr') {
      return <MarcarrPanel key="marcarr" draft={draft} set={set} reset={reset}>{fields(g.fields.slice(3))}</MarcarrPanel>;
    }
    if (g.panel === 'about') return <About key="about" config={saved} />;
    return (
      <SettingsSection key={g.title} id={`${current.id}-${i}`} title={g.title}>
        {g.desc && <p className="msk-hint settings-desc">{g.desc}</p>}
        {fields(g.fields)}
      </SettingsSection>
    );
  }

  const failure = error || loadError?.message;
  return (
    <SettingsShell className={theme === 'dark' ? 't-dark' : 't-light'} sections={SECTIONS} active={current.id}
      onSelect={id => navigate(`/settings${searchWithSection(location.search, id)}`)}
      dirty={dirty} saving={saving} onSave={save} onDiscard={() => { setError(''); discard(); }}
      restartRequired={restart} error={failure ? <span id="saveError">{failure}</span> : undefined}>
      {draft && saved && current.groups.map(group)}
      {draft && current.id === 'advanced' && (
        <SettingsSection id="advanced-page" title="This page">
          <SettingsCard>
            <ToggleField label="Show config keys" on={showKeys} onChange={setShowKeys}
              description="Show each setting's config.yaml key under its help text." />
          </SettingsCard>
        </SettingsSection>
      )}
    </SettingsShell>
  );
}
