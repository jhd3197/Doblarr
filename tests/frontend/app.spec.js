import { test, expect } from '@playwright/test';
import { mockLibraryItems } from './title-mocks.js';
import { FIELD_BY_KEY } from '../../ui/src/lib/settings-model.js';

const LIBRARY = {
  target_languages: ['en', 'es'], counts: { needs_dub: 1 }, warnings: [],
  items: [{ title: 'Test Film', year: 2024, tmdb_id: 42, original: 'ko',
    source: 'Radarr', label: 'needs-dub', missing: ['en'], audio_langs: ['ko'] }],
};

test.beforeEach(async ({ page }) => {
  await page.route('**/api/library', route => route.fulfill({ json: LIBRARY }));
  await mockLibraryItems(page, LIBRARY);
});

test('an unknown address says so instead of landing on Overview', async ({ page }) => {
  await page.goto('/no-such-page');
  await expect(page.getByText('Page not found.')).toBeVisible();
  await page.getByRole('link', { name: '← Overview' }).click();
  await expect(page).toHaveURL(/\/$/);
});

test('the first visit follows the OS theme and a saved choice wins', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/settings/voices');
  await expect(page.locator('#app')).toHaveAttribute('data-theme', 'dark');
  await page.locator('[data-theme-set="light"]').click();
  await page.reload();
  await expect(page.locator('#app')).toHaveAttribute('data-theme', 'light');
});

test('nested routes load modules and save real settings', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/settings/voices');
  const field = page.locator('.frow').filter({ hasText: 'Voice approach' });
  await field.getByRole('button', { name: 'preset', exact: true }).click();
  const saved = page.waitForResponse(r => r.url().endsWith('/api/config') && r.request().method() === 'POST');
  await page.locator('#saveSettings').click();
  expect((await (await saved).json()).config.dub.voice_mode).toBe('preset');
  await expect(page.locator('#saveStatus')).toHaveText('Saved ✓');
  await page.reload();
  await expect(field.getByRole('button', { name: 'preset', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});

test('translation region and named versions persist in settings', async ({ page }) => {
  await page.goto('/settings/translate');
  await page.locator('.frow').filter({ hasText: 'Spanish region' })
    .getByRole('button', { name: 'es-419', exact: true }).click();
  let saved = page.waitForResponse(r => r.url().endsWith('/api/config') && r.request().method() === 'POST');
  await page.locator('#saveSettings').click();
  expect((await (await saved).json()).config.translate.locale).toBe('es-419');
  await page.goto('/settings/output');
  await page.locator('.frow').filter({ hasText: 'Version name' }).locator('input').fill('LATAM quiet');
  saved = page.waitForResponse(r => r.url().endsWith('/api/config') && r.request().method() === 'POST');
  await page.locator('#saveSettings').click();
  const config = (await (await saved).json()).config;
  expect(config.dub.version_name).toBe('LATAM quiet');
  expect(config.dub.preserve_versions).toBe(true);
  await page.reload();
  await expect(page.locator('.frow').filter({ hasText: 'Version name' }).locator('input')).toHaveValue('LATAM quiet');
});

test('finished dubs show independent script and dub identities', async ({ page }) => {
  await page.route('**/api/jobs', route => route.fulfill({ json: { counts: { done: 1 }, jobs: [{
    id: 'version-test', title: 'Test Film', source_lang: 'en', target_lang: 'es',
    status: 'done', progress: 100, version_name: 'LATAM <quiet>',
    version_id: 'abc123456789ffff', translation_id: 'def123456789ffff',
  }] } }));
  await page.goto('/dubs');
  await expect(page.locator('#dubsBody')).toContainText('LATAM <quiet> · abc123456789');
  await expect(page.locator('#dubsBody')).toContainText('Script def123456789');
  await expect(page.locator('#dubsBody quiet')).toHaveCount(0);
});

test('failed manual enqueue keeps the form open and displays the server error', async ({ page }) => {
  await page.route('**/api/jobs', route => route.request().method() === 'POST'
    ? route.fulfill({ status: 503, json: { error: 'Queue unavailable' } }) : route.continue());
  await page.goto('/dubs');
  await page.locator('#newDubBtn').click();
  await page.locator('#ndTitle').fill('Test Film');
  await page.locator('#ndQueue').click();
  await expect(page.locator('#newDubModal')).toBeVisible();
  await expect(page.locator('#ndStatus')).toHaveText('Queue unavailable');
  await expect(page.locator('#ndQueue')).toBeEnabled();
});

test('every editable settings field has a backend config key', async ({ request }) => {
  const config = await (await request.get('/api/config')).json();
  for (const key of Object.keys(FIELD_BY_KEY)) {
    const [section, name] = key.split('.');
    expect(config[section], key).toHaveProperty(name);
  }
});

test('title plans save and accompany queued jobs from a deep link', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/title/tmdb-42');
  const field = page.locator('#planFields .frow').filter({ hasText: 'Voice approach' });
  const saved = page.waitForResponse(r => r.url().endsWith('/api/plan') && r.request().method() === 'PUT');
  await field.getByRole('button', { name: 'preset', exact: true }).click();
  expect((await saved).ok()).toBe(true);
  await expect(page.locator('#planStatus')).toHaveText('Saved ✓');
  const queued = page.waitForResponse(r => r.url().endsWith('/api/jobs') && r.request().method() === 'POST');
  await page.locator('#tpQueue').click();
  expect((await (await queued).json()).job.overrides).toEqual({ 'dub.voice_mode': 'preset' });
  await expect(page.locator('#tpQueue')).toHaveText('Queued ✓');
  await page.reload();
  await expect(field.getByRole('button', { name: 'preset', exact: true })).toHaveAttribute('aria-pressed', 'true');

  // Numeric per-title overrides (boundary preparation) round-trip too.
  const fade = page.locator('#planFields .frow').filter({ hasText: 'Edge fade (ms)' });
  const savedFade = page.waitForResponse(r => r.url().endsWith('/api/plan') && r.request().method() === 'PUT');
  await fade.locator('input[type="number"]').fill('8');
  await fade.locator('input[type="number"]').blur();
  expect((await savedFade).ok()).toBe(true);
  await page.reload();
  await expect(fade.locator('input[type="number"]')).toHaveValue('8');
  expect(errors).toEqual([]);
});


test('movie tabs have persistent deep links and normalize unsupported tabs', async ({ page }) => {
  await page.goto('/title/tmdb-42');
  await expect(page).toHaveURL(/\/title\/tmdb-42\/plan$/);
  for (const tab of ['voices', 'jobs', 'meta', 'plan']) {
    await page.locator(`[data-dtab="${tab}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/title/tmdb-42/${tab}$`));
    await page.reload();
    await expect(page.locator(`[data-dtab="${tab}"]`)).toHaveAttribute('aria-current', 'page');
  }
  await page.goto('/title/tmdb-42/episodes');
  await expect(page).toHaveURL(/\/title\/tmdb-42\/plan$/);
});

test('the Hardware tab shows the probe and offers its devices', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/hardware*', route => route.fulfill({ json: {
    source: 'torch', torch: { installed: true, version: '2.8.0', cuda: '12.4', cuda_available: true },
    devices: [{ id: 'cuda:0', kind: 'cuda', index: 0, name: 'Test GPU', total_bytes: 8 * 1024 ** 3,
      free_bytes: 6 * 1024 ** 3, usable_by: ['separate', 'diarize', 'transcribe'] }],
    libraries: { demucs: true }, notes: [], memory: [],
  } }));
  await page.goto('/settings/hardware');
  await expect(page.locator('#settingsGroups')).toContainText('cuda:0 — Test GPU');
  const device = page.locator('.frow').filter({ hasText: 'Default device' });
  await expect(device.getByRole('button', { name: 'cuda:0', exact: true })).toBeVisible();
  await expect(page.locator('#workerStatus')).toHaveText('worker online · cuda:0');
  expect(errors).toEqual([]);
});

test('the Marcarr group shows the registration status read-only', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.route('**/api/marcarr/status', route => route.fulfill({ json: {
    configured: true, registered: true, error: '', needs: ['shots', 'scenes', 'faces'],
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
    } } }));
  await page.goto('/settings/connections');
  const status = page.locator('#marcarrStatus');
  await expect(status).toContainText('Registered with Marcarr.');
  await expect(status).toContainText('Last heartbeat: ');
  await expect(status).toContainText('Registered without the callback: Marcarr refused the registration with base_url');
  await expect(status).toContainText('shots: on');
  await expect(status).toContainText('scenes: on, degraded. Runs without subtitles');
  await expect(status).toContainText('faces: blocked. Needs shots is turned off in Settings');
  await expect(status.locator('input, button')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
