import { createServer } from 'node:http'; import fs from 'node:fs';
import { chromium } from 'playwright'; import { nvda } from '@guidepup/guidepup';
const dist = '../apps/player/dist';
const wav = Buffer.alloc(44 + 8000 * 120); wav.write('RIFF', 0); wav.writeUInt32LE(36 + 8000 * 120, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28); wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write('data', 36); wav.writeUInt32LE(8000 * 120, 40); wav.fill(128, 44);
fs.writeFileSync('a.wav', wav);
const t = (s) => new Date(s * 1000).toISOString().slice(11, 23).replace('.', ',');
fs.writeFileSync('a.de.srt', [['Guten Morgen, wie geht es dir?', 0.1, 50], ['Wir gehen heute ins Kino.', 51, 58], ['Das Wetter ist schön.', 59, 66], ['Bis morgen!', 67, 90]].map(([x, a, b], i) => `${i + 1}\n${t(a)} --> ${t(b)}\n${x}\n`).join('\n'));
createServer((q, r) => { const f = dist + (q.url === '/' ? '/index.html' : q.url.split('?')[0]); if (!fs.existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : 'application/octet-stream' }); r.end(fs.readFileSync(f)); }).listen(4199);
const browser = await chromium.launch({ headless: false, channel: 'chrome', args: ['--start-maximized', '--force-renderer-accessibility'] });
const page = await browser.newPage({ viewport: null });
await page.goto('http://localhost:4199/');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const focus = () => page.evaluate(() => { let a = document.activeElement; while (a.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return `${a.className || a.tagName}|${(a.getAttribute('aria-label') ?? a.textContent).trim().slice(0, 30)}|paused=${document.querySelector('video,audio')?.paused}`; });
await page.locator('input[type=file]').first().setInputFiles(['a.wav', 'a.de.srt']); await wait(1500);
await nvda.start(); await page.bringToFront(); await wait(1500);
await page.locator('header button').first().focus();
const state = () => page.evaluate(() => { const f = (r, o = []) => { for (const e of r.querySelectorAll('*')) { if (e.matches('.glossa-announcer,.glossa-card')) o.push(e.className + ': ' + e.innerText.replace(/\s+/g, ' ')); if (e.shadowRoot) f(e.shadowRoot, o); } return o; }; const v = document.querySelector('video,audio'); return JSON.stringify([v?.currentTime, v?.paused, f(document)]); });
const step = async (name, act, ms = 1500) => { globalThis.said = []; await act(); await wait(ms); console.log(`## ${name}\n   focus: ${await focus()}\n   state: ${await state()}\n   said: ${JSON.stringify(globalThis.said)}`); };
try {
  for (let i = 0; i < 14; i++) { await step(`Tab ${i}`, () => nvda.press('Tab'), 1500); if ((await focus()).startsWith('glossa-word')) break; }
  await step('Right', () => nvda.press('ArrowRight'));
  await step('Right', () => nvda.press('ArrowRight'));
  await step('Enter', () => nvda.press('Enter'), 5000);
  await step('Tab in card', () => nvda.press('Tab'));
  await step('Tab in card', () => nvda.press('Tab'));
  await step('Escape', () => nvda.press('Escape'), 4000);
  await step('Escape', () => nvda.press('Escape'));
  await step('E from here', () => nvda.press('e'));
  await step('Escape', () => nvda.press('Escape'));
  await page.getByRole('button', { name: 'Settings', exact: true }).first().click();
  await page.locator('label', { hasText: 'Screen reader' }).locator('select').selectOption('original'); await wait(500);
  await page.locator('.settings-head button').click();
  await page.evaluate(() => { const v = document.querySelector('video,audio'); v.currentTime = 49; return v.play(); });
  await step('new lines aloud', async () => {}, 20000);
} finally { await nvda.stop(); await browser.close(); process.exit(0); }
