import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
mkdirSync('out', { recursive: true });
const urls = [
  'https://www.lightshowgen.com/',
  'https://www.lightshowgen.com/interior/',
  'https://keepblinking.com/',
  'https://lightcue.io/',
  'https://evlightshows.com/',
  'https://lightmytesla.com/',
  'https://lightmytesla.com/blog/tesla-light-show-generator',
  'https://thatteslalightshow.com/',
  'https://lightshowcreator.com/',
  'https://apps.apple.com/us/app/tlgen-lightshow-gen-for-tesla/id6759994689',
  'https://chadesheppard.com/tesla-light-show',
];
const browser = await chromium.launch();
let i = 0;
for (const url of urls) {
  const name = String(++i).padStart(2, '0') + '-' + new URL(url).hostname.replace(/^www\./, '');
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    await page.goto(url, { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {});
    await page.waitForTimeout(2500);
    const text = await page.evaluate(() => document.body.innerText);
    const controls = await page.evaluate(() => [...document.querySelectorAll('button, [role=button], select, input, label, a')].map((e) => (e.innerText || e.getAttribute('aria-label') || e.getAttribute('placeholder') || '').trim()).filter(Boolean).slice(0, 400).join(' | '));
    writeFileSync(`out/${name}.txt`, `${url}\n\n${text}\n\nCONTROLS: ${controls}\n`);
    await page.screenshot({ path: `out/${name}.png` });
    console.log('ok', url, text.length);
  } catch (e) {
    console.log('fail', url, e.message);
  }
  await page.close();
}
await browser.close();
