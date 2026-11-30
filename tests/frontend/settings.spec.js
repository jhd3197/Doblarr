import { test, expect } from '@playwright/test';

// The settings page follows the shared settings spec: one shell, one draft for
// the whole page, sections addressed as ?section=<id>.

const SECTIONS = ['General', 'Access', 'Marcarr', 'Connections', 'Plex labels', 'Research', 'Discovery',
  'Transcript', 'Translation', 'Voices', 'Timing & mix', 'Envelopes', 'Hardware', 'Decisions', 'Output',
  'Queue & storage', 'Advanced', 'About'];

const nav = page => page.getByRole('navigation', { name: 'Settings' });
const bar = page => page.locator('.msk-save');
const save = page => page.getByRole('button', { name: 'Save changes' });
// The kit's own themed dialog (leave prompt, confirmations), not the app's and not the browser's.
const kitDialog = page => page.locator('.msk-page .msk-dialog[role="dialog"]');

// The server's own config with `patch` laid over it. A save is answered here
// (`fail` answers it with an error instead), so no spec changes what the next
// one loads. Returns the bodies the page posted.
async function mockConfig(page, patch = {}, fail = null) {
  const posted = [];
  let config = null;
  const merge = changes => {
    for (const [section, values] of Object.entries(changes)) config[section] = { ...config[section], ...values };
  };
  await page.route('**/api/config', async route => {
    if (!config) {
      config = await (await route.fetch({ method: 'GET', postData: null })).json();
      merge(patch);
    }
    if (route.request().method() !== 'POST') return route.fulfill({ json: config });
    posted.push(route.request().postDataJSON());
    if (fail) return route.fulfill({ status: 400, json: { error: fail } });
    merge(posted.at(-1));
    return route.fulfill({ json: { ok: true, saved_to: 'config.yaml', config } });
  });
  return posted;
}

test('the sidebar lists the sections in the shared order', async ({ page }) => {
  await page.goto('/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await expect(nav(page).getByRole('button')).toHaveText(SECTIONS);
  await expect(page).toHaveURL(/\/settings\?section=general$/);
  await expect(nav(page).locator('[aria-current="page"]')).toHaveText('General');
  await expect(page.locator('.msk-badge')).toHaveCount(0);  // nothing waits for a restart
  // About is always last, with Advanced in the shared slot just before it.
  await expect(nav(page).getByRole('button').last()).toHaveText('About');
  await expect(nav(page).getByRole('button').nth(-2)).toHaveText('Advanced');
});

test('a section is addressed by ?section=, and older links still land on it', async ({ page }) => {
  const current = nav(page).locator('[aria-current="page"]');
  await page.goto('/settings?section=voices');
  await expect(current).toHaveText('Voices');
  await expect(page.getByRole('heading', { name: 'Voice casting' })).toBeVisible();

  for (const [link, id, label] of [
    ['/settings?tab=hardware', 'hardware', 'Hardware'],
    ['/settings/translate', 'translate', 'Translation'],
    ['/settings/plexlabels', 'plex-labels', 'Plex labels'],
    ['/settings?section=plexlabels', 'plex-labels', 'Plex labels'],
    ['/settings/no-such-section', 'general', 'General'],
  ]) {
    await page.goto(link);
    await expect(page).toHaveURL(new RegExp(`/settings\\?section=${id}$`));
    await expect(current).toHaveText(label);
  }

  await nav(page).getByRole('button', { name: 'Connections' }).click();
  await expect(page).toHaveURL(/\/settings\?section=connections$/);
  await expect(page.getByRole('heading', { name: 'Radarr & Sonarr' })).toBeVisible();
  await expect(page.getByLabel('Plex URL')).toBeVisible();  // Plex's server settings live in Connections
});

test('links inside the app use the section address', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Hardware settings' }).click();
  await expect(page).toHaveURL(/\/settings\?section=hardware$/);
  await expect(page.locator('.navitem[aria-current="page"]')).toHaveText('Settings');
});

test('a secret shows as dots and is sent back only when a new one is typed', async ({ page }) => {
  const posted = await mockConfig(page, {
    connect: { radarr_url: 'http://radarr.test:7878', radarr_api_key: '••••••', sonarr_api_key: '' },
    voicestudio: { api_key: '••••••', timeout_seconds: 600 },
  });
  await page.goto('/settings?section=connections');
  const radarr = page.locator('.msk-field').filter({ hasText: 'Radarr API key' });
  await expect(radarr.locator('.msk-mask')).toHaveText(/^•+$/);
  await expect(radarr.locator('input')).toHaveCount(0);
  await expect(page.locator('.msk-field').filter({ hasText: 'Sonarr API key' })).toContainText('Not set');

  // Another setting of the same config section changes; its key stays out of the save.
  await page.getByLabel('VoiceStudio timeout (seconds)').fill('900');
  await expect(bar(page)).toContainText('Unsaved changes');
  await bar(page).getByRole('button', { name: 'Discard' }).click();
  // Change alone does not touch the draft, and a typed-then-emptied box means "keep the stored one".
  await radarr.getByRole('button', { name: 'Change' }).click();
  await expect(radarr.locator('input[type="password"]')).toBeFocused();
  await expect(bar(page)).toContainText('All changes saved');
  await radarr.locator('input[type="password"]').fill('half-typed');
  await expect(bar(page)).toContainText('Unsaved changes');
  await radarr.locator('input[type="password"]').fill('');
  await expect(bar(page)).toContainText('All changes saved');
  await page.getByLabel('VoiceStudio timeout (seconds)').fill('900');
  await save(page).click();
  await expect(bar(page)).toContainText('All changes saved');
  expect(posted).toEqual([{ voicestudio: { timeout_seconds: 900 } }]);
  await expect(radarr.locator('.msk-mask')).toHaveText(/^•+$/);  // the save closed the editor

  await radarr.getByRole('button', { name: 'Change' }).click();
  await radarr.locator('input[type="password"]').fill('a-new-key');
  await save(page).click();
  await expect(bar(page)).toContainText('All changes saved');
  expect(posted[1]).toEqual({ connect: { radarr_api_key: 'a-new-key' } });
});

test('Clear on a secret sends an empty value, and Discard undoes it', async ({ page }) => {
  const posted = await mockConfig(page, {
    connect: { radarr_url: 'http://radarr.test:7878', radarr_api_key: '••••••', sonarr_api_key: '' },
  });
  await page.goto('/settings?section=connections');
  const radarr = page.locator('.msk-field').filter({ hasText: 'Radarr API key' });
  const sonarr = page.locator('.msk-field').filter({ hasText: 'Sonarr API key' });
  await expect(sonarr.getByRole('button', { name: 'Clear' })).toHaveCount(0);  // nothing stored, nothing to clear

  await radarr.getByRole('button', { name: 'Clear' }).click();
  await expect(radarr).toContainText('Not set');
  await expect(bar(page)).toContainText('Unsaved changes');
  await bar(page).getByRole('button', { name: 'Discard' }).click();
  await expect(radarr.locator('.msk-mask')).toHaveText(/^•+$/);
  await expect(bar(page)).toContainText('All changes saved');
  expect(posted).toEqual([]);

  await radarr.getByRole('button', { name: 'Clear' }).click();
  await save(page).click();
  await expect(bar(page)).toContainText('All changes saved');
  expect(posted).toEqual([{ connect: { radarr_api_key: '' } }]);
  await expect(radarr).toContainText('Not set');
  await expect(radarr.getByRole('button', { name: 'Clear' })).toHaveCount(0);
});

test('Cancel closes an opened secret editor and puts the stored secret back', async ({ page }) => {
  const posted = await mockConfig(page, {
    connect: { radarr_url: 'http://radarr.test:7878', radarr_api_key: '••••••', sonarr_api_key: '' },
  });
  await page.goto('/settings?section=connections');
  const radarr = page.locator('.msk-field').filter({ hasText: 'Radarr API key' });
  const sonarr = page.locator('.msk-field').filter({ hasText: 'Sonarr API key' });
  await expect(radarr.getByRole('button', { name: 'Cancel' })).toHaveCount(0);  // only on an open editor

  // Opened and left alone: Cancel closes it, and the page was never dirty.
  await radarr.getByRole('button', { name: 'Change' }).click();
  await expect(radarr.getByRole('button', { name: 'Clear' })).toBeVisible();  // a stored key can still be cleared from here
  await radarr.getByRole('button', { name: 'Cancel' }).click();
  await expect(radarr.locator('input')).toHaveCount(0);
  await expect(radarr.locator('.msk-mask')).toHaveText(/^•+$/);
  await expect(bar(page)).toContainText('All changes saved');

  // Typed, then Cancel: the typed key is dropped and the stored one stays.
  await radarr.getByRole('button', { name: 'Change' }).click();
  await radarr.locator('input').fill('typed-by-mistake');
  await expect(bar(page)).toContainText('Unsaved changes');
  await radarr.getByRole('button', { name: 'Cancel' }).click();
  await expect(radarr.locator('.msk-mask')).toHaveText(/^•+$/);
  await expect(bar(page)).toContainText('All changes saved');

  // A secret that was never set: Cancel goes back to "Not set", with nothing to clear.
  await sonarr.getByRole('button', { name: 'Set' }).click();
  await expect(sonarr.getByRole('button', { name: 'Clear' })).toHaveCount(0);
  await sonarr.locator('input').fill('typed-by-mistake');
  await sonarr.getByRole('button', { name: 'Cancel' }).click();
  await expect(sonarr).toContainText('Not set');
  await expect(bar(page)).toContainText('All changes saved');
  expect(posted).toEqual([]);
});

test('clearing the API key asks before it leaves the API open', async ({ page }) => {
  const posted = await mockConfig(page, { web: { api_key: '••••••' } });
  await page.goto('/settings?section=access');
  // The typed key sits inside the Access panel, not in a section of its own.
  await expect(page.locator('.msk-main .msk-section')).toHaveCount(1);
  await page.locator('.msk-field').filter({ hasText: 'Paste a key of your own' }).getByRole('button', { name: 'Clear' }).click();
  let native = 0;
  page.on('dialog', dialog => { native += 1; return dialog.dismiss(); });
  await save(page).click();
  const dialog = kitDialog(page);
  await expect(dialog.getByRole('heading', { name: 'Remove the API key?' })).toBeVisible();
  await expect(dialog).toContainText('anyone who can reach Doblarr can use its API');
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  await expect(page.locator('#appDialog')).toHaveCount(0);  // the kit's dialog, not the app's
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect(posted).toEqual([]);
  await expect(bar(page)).toContainText('Unsaved changes');
  // Escape cancels too.
  await save(page).click();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(posted).toEqual([]);
  await save(page).click();
  // Removing the key is destructive: the confirm button is the kit's danger button, not its primary one.
  await expect(dialog.getByRole('button', { name: 'Remove key' })).toHaveClass(/msk-danger/);
  await expect(dialog.getByRole('button', { name: 'Remove key' })).not.toHaveClass(/msk-pri/);
  await dialog.getByRole('button', { name: 'Remove key' }).click();
  expect(native).toBe(0);
  await expect(bar(page)).toContainText('All changes saved');
  expect(posted).toEqual([{ web: { api_key: '' } }]);
});

// Answers POST /api/config/test/<service> in the browser; returns what the page sent.
async function mockTests(page, answer) {
  const sent = [];
  await page.route('**/api/config/test/*', async route => {
    const service = route.request().url().split('/').pop();
    sent.push([service, route.request().postDataJSON()]);
    return route.fulfill(await answer(service, sent.at(-1)[1]));
  });
  return sent;
}

test('a URL is tested as drafted: typed address, stored, cleared or typed secret', async ({ page }) => {
  const posted = await mockConfig(page, { connect: {
    radarr_url: 'http://radarr.test:7878', radarr_api_key: '••••••',
    sonarr_url: 'http://sonarr.test:8989', sonarr_api_key: '••••••',
    plex_url: 'http://plex.test:32400', plex_token: '••••••' },
  voicebox: { base_url: 'http://voicebox.test:17493' },
  voicestudio: { base_url: 'http://studio.test:8000', api_key: '' } });
  const sent = await mockTests(page, (service, body) => (service === 'voicestudio'
    ? { status: 422, json: { error: 'VoiceStudio: enter an http:// or https:// address' } }
    : { json: body.api_key === '' ? { ok: false, message: 'Sonarr refused the key (401)' }
      : { ok: true, message: `Connected to ${service} 5.2` } }));
  await page.goto('/settings?section=connections');
  const row = label => page.locator('.msk-field').filter({ has: page.getByLabel(label, { exact: true }) });
  const secret = label => page.locator('.msk-field').filter({ hasText: label });
  const test = label => row(label).getByRole('button', { name: 'Test' });

  // The mask stands for the stored key: the server fills it in.
  await test('Radarr URL').click();
  await expect(row('Radarr URL').locator('.msk-status')).toHaveText('Connected to radarr 5.2');
  await expect(row('Radarr URL').locator('.msk-dot-ok')).toBeVisible();
  expect(sent.at(-1)).toEqual(['radarr', { url: 'http://radarr.test:7878', api_key: '••••••' }]);

  // An answer is about the address and the key as they were: a changed key drops it.
  await secret('Radarr API key').getByRole('button', { name: 'Change' }).click();
  await expect(row('Radarr URL').locator('.msk-status')).toBeVisible();  // opening the editor changes nothing
  await secret('Radarr API key').locator('input').fill('another-key');
  await expect(row('Radarr URL').locator('.msk-status')).toHaveCount(0);
  await test('Radarr URL').click();
  await expect(row('Radarr URL').locator('.msk-status')).toBeVisible();
  expect(sent.at(-1)).toEqual(['radarr', { url: 'http://radarr.test:7878', api_key: 'another-key' }]);
  await secret('Radarr API key').getByRole('button', { name: 'Cancel' }).click();
  await expect(row('Radarr URL').locator('.msk-status')).toHaveCount(0);

  // An edited address drops the old answer too. The stored key is never sent to a
  // new address: the mask goes as an empty secret, and the answer says why.
  await test('Radarr URL').click();
  await expect(row('Radarr URL').locator('.msk-status')).toBeVisible();
  await page.getByLabel('Radarr URL').fill('http://radarr.test:9999');
  await expect(row('Radarr URL').locator('.msk-status')).toHaveCount(0);
  await test('Radarr URL').click();
  await expect(row('Radarr URL').locator('.msk-status'))
    .toHaveText('Sonarr refused the key (401). The saved key is not sent to a new address; enter it again');
  expect(sent.at(-1)).toEqual(['radarr', { url: 'http://radarr.test:9999', api_key: '' }]);

  // The draft address and a typed key are tested, and nothing is saved.
  await secret('Radarr API key').getByRole('button', { name: 'Change' }).click();
  await secret('Radarr API key').locator('input').fill('typed-key');
  await test('Radarr URL').click();
  await expect(row('Radarr URL').locator('.msk-status')).toBeVisible();
  expect(sent.at(-1)).toEqual(['radarr', { url: 'http://radarr.test:9999', api_key: 'typed-key' }]);

  // A cleared key is tested as empty: the stored one is not put back.
  await secret('Sonarr API key').getByRole('button', { name: 'Clear' }).click();
  await test('Sonarr URL').click();
  await expect(row('Sonarr URL').locator('.msk-status')).toHaveText('Sonarr refused the key (401)');
  await expect(row('Sonarr URL').locator('.msk-dot-bad')).toBeVisible();
  expect(sent.at(-1)).toEqual(['sonarr', { url: 'http://sonarr.test:8989', api_key: '' }]);

  await test('Plex URL').click();
  await expect(row('Plex URL').locator('.msk-status')).toHaveText('Connected to plex 5.2');
  expect(sent.at(-1)).toEqual(['plex', { url: 'http://plex.test:32400', token: '••••••' }]);
  await test('voicebox URL').click();
  await expect(row('voicebox URL').locator('.msk-status')).toHaveText('Connected to voicebox 5.2');
  expect(sent.at(-1)).toEqual(['voicebox', { url: 'http://voicebox.test:17493' }]);
  // A refused request shows as a failed test.
  await test('VoiceStudio URL').click();
  await expect(row('VoiceStudio URL').locator('.msk-status')).toHaveText('VoiceStudio: enter an http:// or https:// address');
  await expect(row('VoiceStudio URL').locator('.msk-dot-bad')).toBeVisible();
  expect(posted).toEqual([]);
});

test('a JSON setting shows its parse error, blocks the save, and can be formatted', async ({ page }) => {
  const posted = await mockConfig(page, { translate: { glossary: { Kaito: 'Kaito' }, character_notes: {} } });
  await page.goto('/settings?section=translate');
  const box = page.getByLabel('Names and terminology');
  const row = page.locator('.msk-field').filter({ has: box });
  const format = row.getByRole('button', { name: 'Format' });
  await expect(box).toHaveValue('{\n  "Kaito": "Kaito"\n}');
  await expect(row.locator('.msk-field-error')).toHaveCount(0);

  await box.fill('{"Kaito": "Kaito", ');
  await expect(row.locator('.msk-field-error')).not.toBeEmpty();
  await expect(box).toHaveAttribute('aria-invalid', 'true');
  await expect(format).toBeDisabled();
  await save(page).click();
  await expect(page.locator('.msk-error')).toContainText('Names and terminology: enter a JSON object');
  expect(posted).toEqual([]);
  await expect(bar(page)).toContainText('Unsaved changes');

  await box.fill('{"Kaito":"Kaito","Mina":"Mina"}');
  await expect(row.locator('.msk-field-error')).toHaveCount(0);
  await format.click();
  await expect(box).toHaveValue('{\n  "Kaito": "Kaito",\n  "Mina": "Mina"\n}');
  await save(page).click();
  await expect(bar(page)).toContainText('All changes saved');
  await expect(page.locator('.msk-error')).toHaveCount(0);
  expect(posted).toEqual([{ translate: { glossary: { Kaito: 'Kaito', Mina: 'Mina' } } }]);

  // An emptied box is not a mistake: no error, nothing to format, and it saves as the empty dictionary.
  await box.fill('  ');
  await expect(row.locator('.msk-field-error')).toHaveCount(0);
  await expect(box).not.toHaveAttribute('aria-invalid', 'true');
  await expect(format).toBeDisabled();
  await save(page).click();
  await expect(page.locator('.msk-error')).toHaveCount(0);
  expect(posted.at(-1)).toEqual({ translate: { glossary: {} } });
  // The help text sits under the box, however short it is.
  const boxBottom = (await box.boundingBox()).y + (await box.boundingBox()).height;
  expect((await row.locator('.msk-control > .msk-hint').boundingBox()).y).toBeGreaterThanOrEqual(boxBottom);
});

test('leaving settings with unsaved changes asks first; sections switch freely', async ({ page }) => {
  await mockConfig(page, { dub: { teaser_minutes: 3 } });
  await page.goto('/dubs');
  const dialog = kitDialog(page);
  const teaser = page.getByLabel('Teaser length (minutes)');

  // A clean page leaves at once.
  await page.locator('.navitem[data-page="Settings"]').click();
  await expect(teaser).toHaveValue('3');
  await page.goBack();
  await expect(page).toHaveURL(/\/dubs$/);
  await page.goForward();
  await teaser.fill('8');

  // The browser's back button is guarded.
  await page.goBack();
  await expect(dialog.getByRole('heading', { name: 'Leave settings?' })).toBeVisible();
  await expect(page.locator('#appDialog')).toHaveCount(0);  // the kit's prompt, not the app's dialog
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page).toHaveURL(/\/settings\?section=general$/);
  await expect(teaser).toHaveValue('8');

  // Moving between sections is not leaving.
  await nav(page).getByRole('button', { name: 'Connections' }).click();
  await expect(page).toHaveURL(/section=connections$/);
  await expect(dialog).toHaveCount(0);
  await nav(page).getByRole('button', { name: 'General' }).click();

  // A sidebar link asks; Cancel stays and keeps the edit.
  await page.locator('.navitem[data-page="Library"]').click();
  await expect(dialog).toContainText('Leave settings?');
  await expect(dialog).toContainText('You have unsaved changes');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/settings\?section=general$/);
  await expect(teaser).toHaveValue('8');
  await expect(bar(page)).toContainText('Unsaved changes');

  // Leave goes, and the edit is gone on return.
  await page.locator('.navitem[data-page="Library"]').click();
  await dialog.getByRole('button', { name: 'Leave' }).click();
  await expect(page).toHaveURL(/\/library$/);
  await page.locator('.navitem[data-page="Settings"]').click();
  await expect(teaser).toHaveValue('3');
  await expect(bar(page)).toContainText('All changes saved');
});

test('About is the kit panel: version, update check, data folder, logs, links and the star prompt', async ({ page }) => {
  let answer = { current: '0.1.0', latest: '9.0.0', status: 'available', url: 'https://github.com/jhd3197/Doblarr/releases' };
  let asked = 0;
  await page.route('**/api/updates', route => { asked += 1; return route.fulfill({ json: answer }); });
  await mockConfig(page, { paths: { work_dir: '/data/harbor/work' }, general: { log_file: null } });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/settings?section=about');
  const main = page.locator('.msk-main');
  const row = label => main.locator('.msk-field').filter({ has: page.locator('.msk-label', { hasText: new RegExp(`^${label}$`) }) });

  // One section, with the kit's rows in the kit's order, and no card of its own for the star.
  await expect(main.locator('.msk-section')).toHaveCount(1);
  await expect(main.getByRole('heading', { name: 'About', exact: true })).toBeVisible();
  await expect(main.locator('.msk-label')).toHaveText(['Version', 'Updates', 'Data folder', 'Logs', 'Links']);
  await expect(main.locator('.msk-card')).toHaveCount(0);
  await expect(main.locator('input, select, textarea')).toHaveCount(0);  // nothing to save here

  await expect(row('Version').locator('.msk-mono')).toHaveText(/^\d+\.\d+\.\d+/);
  await expect(row('Data folder').locator('.msk-mono')).toHaveText('/data/harbor/work');
  await row('Data folder').getByRole('button', { name: 'Copy path' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('/data/harbor/work');
  // No log file named: the log is under the data folder.
  await expect(row('Logs').locator('.msk-mono')).toHaveText('/data/harbor/work/logs/doblarr.log');
  for (const [name, href] of [['GitHub', 'https://github.com/jhd3197/Doblarr'], ['Issues', 'https://github.com/jhd3197/Doblarr/issues'],
    ['Documentation', 'https://github.com/jhd3197/Doblarr#readme'], ['Releases', 'https://github.com/jhd3197/Doblarr/releases']]) {
    await expect(row('Links').getByRole('link', { name, exact: true })).toHaveAttribute('href', href);
  }

  // GitHub is asked only on the button.
  // The note is the row's hint (the kit's updatesHint), under the button; no status until an answer.
  const note = row('Updates').locator('.msk-hint', { hasText: 'Asks GitHub for the latest release, only when you press Check.' });
  await expect(note).toBeVisible();
  await expect(main.locator('#updateStatus')).toHaveCount(0);
  expect(asked).toBe(0);
  await row('Updates').getByRole('button', { name: 'Check', exact: true }).click();
  await expect(main.locator('#updateStatus')).toHaveText(/Doblarr 9\.0\.0 is available/);
  await expect(note).toBeVisible();  // the answer does not replace it
  await expect(row('Updates').getByRole('link', { name: 'Release notes' })).toBeVisible();
  answer = { current: '0.1.0', latest: '', status: 'unknown', url: answer.url };
  await row('Updates').getByRole('button', { name: 'Check', exact: true }).click();
  await expect(main.locator('#updateStatus')).toHaveText(/Could not find out/);
  await expect(bar(page)).toContainText('All changes saved');

  // The star prompt has the sidebar card's words and remembers the click the same way.
  await expect(row('Links')).toContainText("Please don't forget to star the repo. It's free and helps the project go a long way.");
  // "Star on GitHub" is the last of the kit's own links, before the sentence.
  await expect(row('Links').getByRole('link')).toHaveText(['GitHub', 'Issues', 'Documentation', 'Releases', 'Star on GitHub']);
  await expect(row('Links').getByRole('link', { name: 'Star on GitHub' })).toHaveAttribute('href', 'https://github.com/jhd3197/Doblarr');
  expect(await page.evaluate(() => localStorage.getItem('doblarr.starNudge.starred'))).toBeNull();
  const popup = page.context().waitForEvent('page');
  await row('Links').getByRole('link', { name: 'Star on GitHub' }).click();
  await (await popup).close();
  expect(await page.evaluate(() => localStorage.getItem('doblarr.starNudge.starred'))).toBe('1');

  await page.setViewportSize({ width: 390, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('the save bar follows the draft: unsaved, discard, save', async ({ page }) => {
  const posted = await mockConfig(page, { dub: { teaser_minutes: 3 }, connect: { plex_token: '••••••' } });
  await page.goto('/settings?section=general');
  await expect(bar(page)).toContainText('All changes saved');
  await expect(bar(page).getByRole('button', { name: 'Saved' })).toBeDisabled();
  await expect(bar(page).getByRole('button', { name: 'Discard' })).toHaveCount(0);

  const teaser = page.getByLabel('Teaser length (minutes)');
  await teaser.fill('7');
  await expect(bar(page)).toContainText('Unsaved changes');
  await expect(save(page)).toBeEnabled();
  await bar(page).getByRole('button', { name: 'Discard' }).click();
  await expect(teaser).toHaveValue('3');
  await expect(bar(page)).toContainText('All changes saved');

  // Discard also closes an open secret editor.
  await nav(page).getByRole('button', { name: 'Connections' }).click();
  const token = page.locator('.msk-field').filter({ hasText: 'Plex token' });
  await token.getByRole('button', { name: 'Change' }).click();
  await token.locator('input').fill('half-typed');
  await bar(page).getByRole('button', { name: 'Discard' }).click();
  await expect(token.locator('input')).toHaveCount(0);
  await expect(token.locator('.msk-mask')).toHaveText(/^•+$/);

  await nav(page).getByRole('button', { name: 'General' }).click();
  await teaser.fill('9');
  await page.getByRole('switch', { name: 'Dry run' }).click();
  await save(page).click();
  await expect(bar(page)).toContainText('All changes saved');
  await expect(bar(page).getByRole('button', { name: 'Saved' })).toBeDisabled();
  expect(posted).toHaveLength(1);
  expect(Object.keys(posted[0])).toEqual(['dub']);
  expect(Object.keys(posted[0].dub).sort()).toEqual(['dry_run', 'teaser_minutes']);
  expect(posted[0].dub.teaser_minutes).toBe(9);
  await expect(teaser).toHaveValue('9');
});

test('switching sections keeps unsaved edits, and one save sends them all', async ({ page }) => {
  const posted = await mockConfig(page, { dub: { teaser_minutes: 3, version_name: '' } });
  await page.goto('/settings?section=general');
  await page.getByLabel('Teaser length (minutes)').fill('5');
  await nav(page).getByRole('button', { name: 'Output', exact: true }).click();
  await expect(bar(page)).toContainText('Unsaved changes');
  await page.getByLabel('Version name').fill('Harbor Lights quiet');
  await page.getByLabel('Dubbed audio format').getByRole('button', { name: 'flac' }).click();
  await nav(page).getByRole('button', { name: 'General' }).click();
  await expect(page.getByLabel('Teaser length (minutes)')).toHaveValue('5');
  await nav(page).getByRole('button', { name: 'Output', exact: true }).click();
  await expect(page.getByLabel('Version name')).toHaveValue('Harbor Lights quiet');
  await save(page).click();
  await expect(bar(page)).toContainText('All changes saved');
  expect(posted).toEqual([{ dub: { teaser_minutes: 5, version_name: 'Harbor Lights quiet', output_codec: 'flac' } }]);
});

test('a failed save keeps the draft and shows what the server said', async ({ page }) => {
  const posted = await mockConfig(page, { dub: { teaser_minutes: 3 } }, 'dub.teaser_minutes: must be at least 0');
  await page.goto('/settings?section=general');
  const teaser = page.getByLabel('Teaser length (minutes)');
  await teaser.fill('-4');
  await save(page).click();
  await expect(page.locator('#saveError')).toHaveText('dub.teaser_minutes: must be at least 0');
  // The message sits in the shell's error slot, above the sections.
  await expect(page.locator('.msk-page > .msk-error[role="alert"]')).toHaveText('dub.teaser_minutes: must be at least 0');
  await nav(page).getByRole('button', { name: 'Voices' }).click();
  await expect(page.locator('.msk-error')).toBeVisible();  // it belongs to the page, not to a section
  await nav(page).getByRole('button', { name: 'General' }).click();
  expect(posted).toEqual([{ dub: { teaser_minutes: -4 } }]);
  await expect(bar(page)).toContainText('Unsaved changes');
  await expect(save(page)).toBeEnabled();
  await expect(teaser).toHaveValue('-4');
  await bar(page).getByRole('button', { name: 'Discard' }).click();
  await expect(page.locator('#saveError')).toHaveCount(0);
  await expect(teaser).toHaveValue('3');
});

test('the Marcarr section shows the connection, the registration and a pill per module', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await mockConfig(page, { marcarr: { url: 'http://marcarr.test:7470', api_key: '••••••', register_key: '' } });
  await page.route('**/api/marcarr/status', route => route.fulfill({ json: {
    configured: true, registered: true, error: '', needs: ['shots', 'scenes', 'faces', 'tags'],
    last_heartbeat: '2026-03-04T05:06:07+00:00',
    fallback: 'Marcarr refused the registration with base_url, webhook_url (link-local addresses are not called); registered without them',
    dropped: ['base_url', 'webhook_url'],
    modules: {
      shots: { status: 'available', enabled: true, state: 'on', detail: 'On in Settings', install: '',
        effective: 'on', reason: 'On in Settings', blocked_by: [], degraded_by: [] },
      scenes: { status: 'available', enabled: true, state: 'on', detail: '', install: '',
        effective: 'degraded', reason: '', blocked_by: [], degraded_by: ['subtitles'] },
      faces: { status: 'available', enabled: false, state: 'blocked', detail: 'Needs shots is turned off in Settings', install: '',
        effective: 'blocked', reason: 'Needs shots is turned off in Settings', blocked_by: ['shots'], degraded_by: [] },
      tags: { status: 'available', enabled: false, state: 'off', detail: '', install: '',
        effective: 'off', reason: 'Off in Settings', blocked_by: [], degraded_by: [] },
      places: { status: 'available', enabled: false, state: 'needs_approval', detail: '', install: '',
        effective: 'needs_approval', reason: '', blocked_by: [], degraded_by: [] },
    } } }));
  let answered = () => {};
  const held = new Promise(resolve => { answered = resolve; });
  const sent = await mockTests(page, async () => {
    await held;  // the first answer waits, to see the button while it does
    return { json: { ok: true, message: 'Connected to Marcarr 0.3.3' } };
  });
  await page.goto('/settings?section=marcarr');
  // The panel's three rows carry Doblarr's own labels.
  await expect(page.locator('.msk-main .msk-label').first()).toHaveText('Marcarr URL');
  await expect(page.locator('.msk-main .msk-label').nth(1)).toHaveText('Marcarr API key');
  await expect(page.locator('.msk-main .msk-label').nth(2)).toHaveText('Marcarr register key');
  await expect(page.getByLabel('Marcarr URL', { exact: true })).toHaveValue('http://marcarr.test:7470');
  await expect(page.locator('.msk-field').filter({ hasText: 'Marcarr API key' }).locator('.msk-mask')).toHaveText(/^•+$/);
  await expect(page.locator('.msk-field').filter({ hasText: 'Marcarr register key' })).toContainText('Not set');
  // The register key carries Doblarr's own help text, in the panel's row.
  await expect(page.locator('.msk-field').filter({ hasText: 'Marcarr register key' }))
    .toContainText('used to tell Marcarr that Doblarr is connected');
  // The toggle sits inside the panel, after the module rows.
  await expect(page.locator('.msk-main .msk-section')).toHaveCount(1);
  await expect(page.locator('.msk-main .msk-field').last().getByRole('switch', { name: 'Use Marcarr for shots and scenes' })).toBeVisible();

  const url = page.locator('.msk-field').filter({ has: page.getByLabel('Marcarr URL', { exact: true }) });
  await url.getByRole('button', { name: 'Test' }).click();
  // The field says so itself while the answer is on its way.
  await expect(url.getByRole('button', { name: 'Testing…' })).toBeDisabled();
  answered();
  await expect(url.locator('.msk-status')).toHaveText('Connected to Marcarr 0.3.3');
  expect(sent).toEqual([['marcarr', { url: 'http://marcarr.test:7470', api_key: '••••••' }]]);
  // A changed key makes the answer stale; a new address is tested without the stored key.
  const apiKey = page.locator('.msk-field').filter({ hasText: 'Marcarr API key' });
  await apiKey.getByRole('button', { name: 'Change' }).click();
  await apiKey.locator('input').fill('another-key');
  await expect(url.locator('.msk-status')).toHaveCount(0);
  await apiKey.getByRole('button', { name: 'Cancel' }).click();
  await page.getByLabel('Marcarr URL', { exact: true }).fill('http://marcarr.test:7999');
  await url.getByRole('button', { name: 'Test' }).click();
  await expect(url.locator('.msk-status')).toBeVisible();
  expect(sent.at(-1)).toEqual(['marcarr', { url: 'http://marcarr.test:7999', api_key: '' }]);
  await bar(page).getByRole('button', { name: 'Discard' }).click();

  const status = page.locator('#marcarrStatus');
  await expect(status).toContainText('Registered with Marcarr.');
  await expect(status).toContainText('Last heartbeat: ');
  await expect(status).toContainText('Registered without the callback: Marcarr refused the registration with base_url');
  await expect(status.locator('input, button')).toHaveCount(0);

  const row = name => page.locator('.msk-field').filter({ has: page.locator('.msk-label', { hasText: new RegExp(`^${name}$`) }) });
  await expect(row('shots').locator('.msk-pill')).toHaveText('On');
  await expect(row('shots').locator('.msk-pill')).toHaveClass(/msk-pill-on/);
  await expect(row('shots').locator('.msk-hint')).toHaveCount(0);
  await expect(row('scenes').locator('.msk-pill')).toHaveText('Degraded');
  await expect(row('scenes')).toContainText('Runs without subtitles');
  await expect(row('faces').locator('.msk-pill')).toHaveText('Blocked');
  await expect(row('faces')).toContainText('Needs shots is turned off in Settings');
  await expect(row('tags').locator('.msk-pill')).toHaveText('Off');
  await expect(row('tags').locator('.msk-pill')).toHaveClass(/msk-pill-off/);
  await expect(row('places').locator('.msk-pill')).toHaveText('Pending');
  await expect(row('places')).toContainText('Waiting for approval in Marcarr');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  // Connections no longer carries Marcarr.
  await nav(page).getByRole('button', { name: 'Connections' }).click();
  await expect(page.locator('.msk-main')).not.toContainText('Marcarr');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('a saved listen port asks for a restart, and config keys can be shown', async ({ page }) => {
  const posted = await mockConfig(page, { web: { port: 6363 } });
  await page.goto('/settings?section=advanced');
  await expect(page.locator('.settings-key')).toHaveCount(0);
  await page.getByRole('switch', { name: 'Show config keys' }).click();
  await expect(page.locator('.settings-key')).toHaveText(['web.host', 'web.port', 'general.log_file']);
  await expect(page.locator('.msk-label .settings-key')).toHaveCount(3);  // under the label, not in the help text
  // A field keeps its plain name for assistive tech, with the key shown or not.
  await expect(page.getByRole('textbox', { name: 'Host', exact: true })).toBeVisible();
  await expect(page.getByRole('spinbutton', { name: 'Port', exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Log file', exact: true })).toBeVisible();
  await nav(page).getByRole('button', { name: 'Connections' }).click();
  await expect(page.getByRole('textbox', { name: 'Radarr URL', exact: true })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Speech service', exact: true })
    .or(page.getByRole('group', { name: 'Speech service', exact: true }))).toBeVisible();
  await page.locator('.msk-field').filter({ hasText: 'Radarr API key' }).getByRole('button', { name: /Change|Set/ }).click();
  await expect(page.getByLabel('Radarr API key', { exact: true })).toBeFocused();
  await expect(page.getByRole('switch', { name: 'Refresh Plex after dubbing', exact: true })).toBeVisible();
  // The Marcarr panel's rows too: the keys go under Doblarr's labels.
  await nav(page).getByRole('button', { name: 'Marcarr' }).click();
  await expect(page.locator('.settings-key')).toHaveText(['marcarr.url', 'marcarr.api_key', 'marcarr.register_key', 'marcarr.use_for_vision']);
  await expect(page.locator('.msk-label', { hasText: 'Marcarr URL' }).locator('.settings-key')).toHaveText('marcarr.url');
  await expect(page.locator('.msk-label', { hasText: 'Marcarr register key' }).locator('.settings-key')).toHaveText('marcarr.register_key');
  await nav(page).getByRole('button', { name: 'Translation' }).click();
  await expect(page.getByRole('textbox', { name: 'Names and terminology', exact: true })).toBeVisible();
  await nav(page).getByRole('button', { name: 'Advanced' }).click();
  await expect(bar(page)).toContainText('All changes saved');  // a page preference, not a setting
  await page.getByLabel('Port').fill('7000');
  await expect(page.locator('.msk-badge')).toHaveCount(0);
  await save(page).click();
  await expect(page.locator('.msk-badge')).toHaveText('Restart required');
  expect(posted).toEqual([{ web: { port: 7000 } }]);
});

test('Access says whether a key is set and can make a new one', async ({ page }) => {
  const posted = await mockConfig(page, { web: { api_key: '' } });
  await page.goto('/settings?section=access');
  await expect(page.getByRole('heading', { name: 'Access', exact: true })).toBeVisible();
  await expect(page.locator('.msk-main')).toContainText('No admin key yet.');
  await expect(page.locator('.msk-field').filter({ hasText: 'API key' }).last()).toContainText('Not set');
  // The kit asks in its own dialog, not the browser's; Cancel makes no key.
  let native = 0;
  page.on('dialog', dialog => { native += 1; return dialog.dismiss(); });
  await page.getByRole('button', { name: 'New admin key' }).click();
  await expect(kitDialog(page).getByRole('heading', { name: 'Make a new admin key?' })).toBeVisible();
  await kitDialog(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(kitDialog(page)).toHaveCount(0);
  expect(posted).toEqual([]);
  await page.getByRole('button', { name: 'New admin key' }).click();
  await expect(kitDialog(page).getByRole('button', { name: 'Make new key' })).toHaveClass(/msk-danger/);  // the old key stops working
  await kitDialog(page).getByRole('button', { name: 'Make new key' }).click();
  expect(native).toBe(0);
  await expect(page.locator('.msk-main')).toContainText('An admin key is set.');
  expect(posted).toHaveLength(1);
  const key = posted[0].web.api_key;
  expect(key).toMatch(/^[\w-]{32}$/);
  await expect(page.locator('.msk-main')).toContainText(key);
  expect(await page.evaluate(() => localStorage.getItem('doblarr_api_key'))).toBe(key);  // this browser stays signed in
  await expect(bar(page)).toContainText('All changes saved');
});

// The kit takes its accent from --kit-accent, which Doblarr sets to its own red
// for the whole app (ui/src/styles/base/tokens.css). The kit's default yellow
// must not show on any control, in either theme.
const YELLOW = 'rgb(245, 213, 71)';
for (const [theme, accent, danger] of [
  ['light', 'rgb(194, 65, 42)', 'rgb(179, 38, 30)'],
  ['dark', 'rgb(255, 106, 80)', 'rgb(255, 138, 128)'],
]) {
  test(`the kit's controls are Doblarr's red in the ${theme} theme, not the kit's yellow`, async ({ page }) => {
    await mockConfig(page, { web: { api_key: '••••••' } });
    await page.goto('/settings?section=advanced');
    await page.locator(`[data-theme-set="${theme}"]`).click();
    await expect(page.locator('.msk-page')).toHaveClass(new RegExp(`t-${theme}`));
    // The app's own primary button is the reference: the kit's controls match it.
    await expect(page.locator('.btn-primary').first()).toHaveCSS('background-color', accent);

    // A toggle that is on, and the focus ring of the control after it.
    const toggle = page.getByRole('switch', { name: 'Show config keys' });
    await toggle.click();
    await expect(toggle).toHaveCSS('background-color', accent);
    await page.locator('.msk-main input').first().focus();
    await page.keyboard.press('Tab');
    const focused = page.locator('.msk-page :focus-visible');
    await expect(focused).toHaveCSS('outline-style', 'solid');
    await expect(focused).toHaveCSS('outline-color', accent);

    // The primary button and the unsaved note, once the draft is dirty.
    await nav(page).getByRole('button', { name: 'Access' }).click();
    await page.locator('.msk-field').filter({ hasText: 'Paste a key of your own' }).getByRole('button', { name: 'Clear' }).click();
    await expect(save(page)).toHaveCSS('background-color', accent);
    await expect(page.locator('.msk-save-dirty')).toHaveCSS('color', accent);

    // Leave, in the unsaved-changes dialog.
    await page.locator('.navitem[data-page="Library"]').click();
    const leave = kitDialog(page).getByRole('button', { name: 'Leave' });
    await expect(leave).toHaveCSS('background-color', accent);
    await kitDialog(page).getByRole('button', { name: 'Cancel' }).click();

    // The confirm button of a destructive ConfirmDialog is Doblarr's danger red.
    await save(page).click();
    const remove = kitDialog(page).getByRole('button', { name: 'Remove key' });
    await expect(remove).toHaveCSS('background-color', danger);

    // Nothing drawn on the page, the dialog included, has the kit's yellow or resolves an accent to it.
    const yellow = await page.evaluate(wanted => {
      const found = [];
      for (const el of document.querySelectorAll('#app, #app *')) {
        const style = getComputedStyle(el);
        const values = ['color', 'background-color', 'border-top-color', 'outline-color', '--kit-accent', '--kit-accent-hover', '--accent']
          .map(name => style.getPropertyValue(name).trim().toLowerCase());
        if (values.some(v => v === wanted || v === '#f5d547')) found.push(el.className || el.tagName);
      }
      return found;
    }, YELLOW);
    expect(yellow).toEqual([]);
    await kitDialog(page).getByRole('button', { name: 'Cancel' }).click();
  });
}

test("the sidebar's star card is coloured with the kit accent", async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#starNudge')).toBeVisible();
  await expect(page.locator('#starNudge .star-nudge-title span')).toHaveCSS('color', 'rgb(194, 65, 42)');
  await expect(page.locator('#starNudge')).toHaveCSS('border-top-color', 'color(srgb 0.760784 0.254902 0.164706 / 0.35)');
  await page.locator('[data-theme-set="dark"]').click();
  await expect(page.locator('#starNudge .star-nudge-title span')).toHaveCSS('color', 'rgb(255, 106, 80)');
});
