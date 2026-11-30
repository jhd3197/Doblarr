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
  await expect(page.locator('.msk-page')).toHaveClass(/t-dark/);  // the settings kit follows the app theme
  await page.locator('[data-theme-set="light"]').click();
  await expect(page.locator('.msk-page')).toHaveClass(/t-light/);
  await page.reload();
  await expect(page.locator('#app')).toHaveAttribute('data-theme', 'light');
});

test('nested routes load modules and save real settings', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/settings?section=voices');
  const field = page.locator('.msk-field').filter({ hasText: 'Voice approach' });
  await field.getByRole('button', { name: 'preset', exact: true }).click();
  const saved = page.waitForResponse(r => r.url().endsWith('/api/config') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Save changes' }).click();
  expect((await (await saved).json()).config.dub.voice_mode).toBe('preset');
  await expect(page.locator('.msk-save')).toContainText('All changes saved');
  await page.reload();
  await expect(field.getByRole('button', { name: 'preset', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});

test('translation region and named versions persist in settings', async ({ page }) => {
  await page.goto('/settings?section=translate');
  await page.getByLabel('Spanish region').selectOption('es-419');
  let saved = page.waitForResponse(r => r.url().endsWith('/api/config') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Save changes' }).click();
  expect((await (await saved).json()).config.translate.locale).toBe('es-419');
  await page.getByRole('button', { name: 'Output', exact: true }).click();
  await page.getByLabel('Version name').fill('LATAM quiet');
  saved = page.waitForResponse(r => r.url().endsWith('/api/config') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Save changes' }).click();
  const config = (await (await saved).json()).config;
  expect(config.dub.version_name).toBe('LATAM quiet');
  expect(config.dub.preserve_versions).toBe(true);
  await page.reload();
  await expect(page.getByLabel('Version name')).toHaveValue('LATAM quiet');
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

test('the Hardware section shows the probe and offers its devices', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/hardware*', route => route.fulfill({ json: {
    source: 'torch', torch: { installed: true, version: '2.8.0', cuda: '12.4', cuda_available: true },
    devices: [{ id: 'cuda:0', kind: 'cuda', index: 0, name: 'Test GPU', total_bytes: 8 * 1024 ** 3,
      free_bytes: 6 * 1024 ** 3, usable_by: ['separate', 'diarize', 'transcribe'] }],
    libraries: { demucs: true }, notes: [], memory: [],
  } }));
  await page.goto('/settings?section=hardware');
  await expect(page.locator('#hardwareInfo')).toContainText('cuda:0 — Test GPU');
  await expect(page.getByLabel('Default device').locator('option')).toHaveText(['auto', 'cpu', 'cuda', 'cuda:0']);
  await expect(page.locator('#workerStatus')).toHaveText('worker online · cuda:0');
  expect(errors).toEqual([]);
});
