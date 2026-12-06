// Checks song search against the real catalogs in Chromium and WebKit
// (Safari's engine): Apple working, Apple blocked (as by an ad blocker),
// Apple rate-limited, and both catalogs blocked. Run by
// .github/workflows/song-search-check.yml against a local build at
// http://localhost:4173/ (override with SITE). Needs network access to
// itunes.apple.com and api.deezer.com, so it doesn't run in `npm test`.
import { chromium, webkit } from 'playwright';

const SITE = process.env.SITE ?? 'http://localhost:4173/';
const QUERY = 'one more time daft punk';

const scenarios = [
  { name: 'Apple working', expect: 'Apple Music', setup: async () => {} },
  {
    name: 'Apple blocked',
    expect: 'Deezer',
    setup: (page) => page.route(/itunes\.apple\.com/, (r) => r.abort('blockedbyclient')),
  },
  {
    name: 'Apple rate-limited',
    expect: 'Deezer',
    setup: (page) => page.route(/itunes\.apple\.com\/search/, (r) => r.fulfill({ status: 403, body: 'Forbidden' })),
  },
  {
    name: 'both blocked',
    expect: 'error',
    setup: async (page) => {
      await page.route(/itunes\.apple\.com/, (r) => r.abort('blockedbyclient'));
      await page.route(/api\.deezer\.com/, (r) => r.abort('blockedbyclient'));
    },
  },
];

let failed = 0;
let section = '';
// On GitHub, problems also become annotations, so they can be read through the API.
const log = (message, problem = false) => {
  console.log(message);
  if (problem && process.env.GITHUB_ACTIONS) console.log(`::error title=${section}::${message.replace(/\n/g, ' ')}`);
};
const check = (ok, message) => {
  log(`${ok ? '✓' : '✗'} ${message}`, !ok);
  if (!ok) failed++;
};

for (const [engineName, engine] of [['Chromium', chromium], ['WebKit', webkit]]) {
  const browser = await engine.launch();
  for (const s of scenarios) {
    section = `${engineName}: ${s.name}`;
    const page = await browser.newPage();
    page.on('pageerror', (e) => check(false, `page error: ${e.message}`));
    await s.setup(page);
    await page.goto(SITE);
    await page.waitForSelector('.topbar');
    await page.keyboard.press('Control+k');
    await page.waitForSelector('[role="combobox"]');
    const start = Date.now();
    await page.keyboard.type(QUERY);
    if (s.expect === 'error') {
      const shown = await page
        .getByText("Couldn't reach the music catalogs")
        .waitFor({ timeout: 20000 })
        .then(() => true, () => false);
      check(shown, `explains the failure (${Date.now() - start} ms)`);
      check(await page.isVisible('button:has-text("Try again")'), 'offers Try again');
    } else {
      const row = await page.waitForSelector('[role="option"]', { timeout: 20000 }).catch(() => null);
      check(!!row, `shows results (${Date.now() - start} ms after typing started)`);
      if (row) {
        const link = await page.textContent('[role="option"] .song-apple');
        // Apple sometimes rate-limits shared CI machines; Deezer then answers, which is fine.
        const okSource = s.expect === 'Apple Music' ? /Apple Music|Deezer/.test(link ?? '') : link?.includes(s.expect);
        check(!!okSource, `results come from ${s.expect} (“${link?.trim()}”)`);
        await page.locator('[role="option"] button').first().click();
        // CI machines are slow to start audio; give it up to 8 s to get going.
        await page
          .waitForFunction(() => (document.querySelector('audio')?.currentTime ?? 0) > 0.5, null, { timeout: 8000 })
          .catch(() => {});
        const t = await page.evaluate(() => document.querySelector('audio')?.currentTime ?? 0);
        check(t > 0.5, `preview plays (${t.toFixed(1)} s in)`);
      }
    }
    await page.close();
  }
  await browser.close();
}
// Starting a show from the 30-second clip (an Apple result is matched on
// Deezer and its MP3 preview downloaded), then auto-generating it.
for (const [engineName, engine] of [['Chromium', chromium], ['WebKit', webkit]]) {
  section = `${engineName}: show from the 30-second clip`;
  const browser = await engine.launch();
  const page = await browser.newPage();
  page.on('pageerror', (e) => check(false, `page error: ${e.message}`));
  page.on('requestfailed', (r) => /deezer|dzcdn/.test(r.url()) && log(`request failed: ${r.url().slice(0, 160)} ${r.failure()?.errorText}`, true));
  page.on('response', (r) => /deezer|dzcdn/.test(r.url()) && log(`response ${r.status()} ${r.url().slice(0, 160)}`, r.status() >= 400));
  // The catalogs sometimes throttle a runner that has just made a dozen searches: try a few times before calling it a failure.
  let found = false;
  for (let attempt = 1; attempt <= 3 && !found; attempt++) {
    await page.goto(SITE);
    await page.waitForSelector('.topbar');
    await page.keyboard.press('Control+k');
    await page.waitForSelector('[role="combobox"]');
    await page.keyboard.type(QUERY);
    found = await page.waitForSelector('[role="option"]', { timeout: 25000 }).then(() => true, () => false);
    if (!found) {
      log(`no results on attempt ${attempt}: ${((await page.textContent('.song-results').catch(() => '')) ?? '').trim().slice(0, 200)}`);
      await page.waitForTimeout(20000);
    }
  }
  check(found, 'finds the song to make a clip from');
  if (!found) {
    await browser.close();
    continue;
  }
  await page.locator('[role="option"]').first().click();
  await page.click('button:has-text("Use the 30-second clip")');
  const closed = await page
    .waitForSelector('.quickstart, .toast', { timeout: 30000 })
    .then(() => true, () => false);
  check(closed, 'starts a show from the clip');
  if (!closed) log(`error shown: ${(await page.textContent('.song-file-error').catch(() => null)) ?? '(none)'}`, true);
  const transport = (await page.textContent('.transport')) ?? '';
  check(/\/\s*0:(29|30)\.\d/.test(transport), `show is about 30 s long (“${transport.trim()}”)`);
  check((await page.textContent('.file-menu .menu-trigger'))?.includes('30 s clip') ?? false, 'top bar marks it as a clip');
  // And auto-generate a show for it.
  if (closed) {
    // The show builds itself once the clip has been analysed.
    const toast = await page.waitForSelector('.toast', { timeout: 75000 }).then((t) => t.textContent(), () => null);
    check(/[\d,]+ effects for the/.test(toast ?? ''), `auto-generates a show (“${toast?.trim().slice(0, 60)}”)`);
  }
  await browser.close();
}

// "Surprise me": a known song from a genre, found in the catalog and offered with its clip.
{
  section = 'Chromium: Surprise me';
  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.on('pageerror', (e) => check(false, `page error: ${e.message}`));
  await page.goto(SITE);
  await page.waitForSelector('.topbar');
  await page.keyboard.press('Control+k');
  await page.waitForSelector('.song-surprise');
  await page.selectOption('.song-surprise select', 'rock');
  let title = null;
  for (let attempt = 1; attempt <= 3 && !title; attempt++) {
    await page.click('.song-surprise button');
    title = await page.waitForSelector('.song-card-title', { timeout: 25000 }).then((t) => t.textContent(), () => null);
    if (!title) {
      log(`attempt ${attempt}: no song picked (${(await page.textContent('.song-empty-title').catch(() => null)) ?? 'no message'})`, true);
      await page.click('.song-retry').catch(() => {});
      await page.waitForTimeout(8000);
    }
  }
  check(!!title, `picks a rock song (“${title}”)`);
  if (title) check((await page.locator('.song-reroll').count()) === 1, 'offers another song');
  await browser.close();
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll song search checks passed');
process.exit(failed ? 1 : 0);
