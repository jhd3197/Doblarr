import { useState } from 'react';
import { redirect, useLocation, useNavigate, useOutletContext } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import {
  AuthPanel, Field, MarcarrConnectionPanel, NumberField, PathField, SecretField, Segmented, SelectField,
  SettingsCard, SettingsSection, SettingsShell, TextField, ToggleField, UrlField,
  searchWithSection, sectionFromSearch, useDraft,
} from '@marcarr/settings-kit';
import '@marcarr/settings-kit/tokens.css';
import '@marcarr/settings-kit/settings.css';
import './settings.css';
import { configQuery, ensure, hardwareQuery, languagesQuery, marcarrQuery, queryClient } from '../lib/queries.js';
import { api } from '../lib/api.js';
import { safeSet } from '../lib/storage.js';
import { applyDeviceOptions, isBoolField, marcarrModules, SECTIONS, settingsPayload } from '../lib/settings-model.js';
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

const MARCARR_KEYS = { url: 'url', apiKey: 'api_key', registerKey: 'register_key' };

function MarcarrPanel({ values, set, reset }) {
  const { data: st } = useQuery(marcarrQuery);
  return (
    <MarcarrConnectionPanel url={values.url || ''} apiKey={values.api_key || ''} registerKey={values.register_key || ''}
      onChange={patch => set('marcarr', Object.fromEntries(Object.entries(patch).map(([k, v]) => [MARCARR_KEYS[k], v])))}
      status={<MarcarrStatus st={st} />} modules={marcarrModules(st)} reset={reset} />
  );
}

// One setting, as the kit field its type calls for.
function Setting({ field: f, value, onChange, showKeys, reset }) {
  const hint = f.h || showKeys
    ? <>{f.h}{showKeys && <code className="settings-key">{f.k}</code>}</> : undefined;
  const text = value === undefined || value === null ? '' : value;
  const common = { label: f.l, hint, onChange };
  if (f.t === 'secret') return <SecretField {...common} value={text} reset={reset} />;
  if (f.t === 'url') return <UrlField {...common} value={String(text)} />;
  if (f.t === 'path') return <PathField {...common} value={String(text)} />;
  // An emptied number is "unset", as the server stores it.
  if (f.t === 'number') return <NumberField {...common} value={text} onChange={v => onChange(v === '' ? null : v)} />;
  if (f.t === 'list') return <TextField {...common} mono value={Array.isArray(text) ? text.join(', ') : String(text)} />;
  if (f.t === 'json') {
    return (
      <Field label={f.l} top hint={hint}>
        <textarea className="msk-input msk-mono" rows={4} aria-label={f.l}
          value={typeof text === 'string' ? text : JSON.stringify(text, null, 2)} onChange={e => onChange(e.target.value)} />
      </Field>
    );
  }
  if (f.t === 'choice') {
    if (isBoolField(f)) return <ToggleField label={f.l} on={Boolean(value)} onChange={onChange} description={hint} />;
    if (f.o.length <= 3 && !f.emptyLabel) {
      return (
        <Field label={f.l} hint={hint}>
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
  const { data: config } = useQuery(configQuery);
  useQuery(hardwareQuery);  // a refreshed probe changes the device choices drawn here
  const { saved, draft, set, dirty, discard, commit, reset } = useDraft(config);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [showKeys, setShowKeys] = useState(false);
  const [restart, setRestart] = useState(false);
  const [renewed, setRenewed] = useState(false);
  const current = SECTIONS.find(s => s.id === sectionFromSearch(location.search, IDS));

  async function save() {
    const { payload, restart: atStart, error: invalid } = settingsPayload(saved, draft);
    if (invalid) { setError(invalid); return; }
    setError('');
    // Only an opened, empty secret box differs: nothing to send, the stored values stand.
    if (!Object.keys(payload).length) { discard(); return; }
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

  function group(g, i) {
    if (g.panel === 'access') {
      return <AuthPanel key="access" adminSet={renewed || Boolean(saved.web?.api_key)} onRenewAdminKey={renewKey}
        description="Every request to Doblarr's API carries this key (web.api_key in config.yaml), as the X-Api-Key header." />;
    }
    if (g.panel === 'marcarr') return <MarcarrPanel key="marcarr" values={draft.marcarr || {}} set={set} reset={reset} />;
    return (
      <SettingsSection key={g.title} id={`${current.id}-${i}`} title={g.title}>
        {g.desc && <p className="msk-hint settings-desc">{g.desc}</p>}
        {g.fields.map(f => {
          if (f.t === 'info') return <HardwareInfo key={f.id} field={f} />;
          const [section, key] = f.k.split('.');
          return <Setting key={f.k} field={f} value={draft[section]?.[key]} showKeys={showKeys} reset={reset}
            onChange={v => set(section, { [key]: v })} />;
        })}
      </SettingsSection>
    );
  }

  return (
    <SettingsShell className={theme === 'dark' ? 't-dark' : 't-light'} sections={SECTIONS} active={current.id}
      onSelect={id => navigate(`/settings${searchWithSection(location.search, id)}`)}
      dirty={dirty} saving={saving} onSave={save} onDiscard={() => { setError(''); discard(); }}
      restartRequired={restart}>
      {error && <p className="settings-error" role="alert" id="saveError">{error}</p>}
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
