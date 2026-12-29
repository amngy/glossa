// Drives the built Windows app through its own settings page: downloads, listens, deletes the downloads and
// downloads again. Temporary, not for main.
import { chromium } from 'playwright-core';
import { spawn, execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const data = path.join(process.env.LOCALAPPDATA, 'org.glossa.desktop');
const exe = path.resolve(process.env.APP);
const shots = path.resolve(process.env.SHOTS);
mkdirSync(shots, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lines = [];
const failures = [];
const log = (...a) => { const s = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '); console.log(s); lines.push(s.slice(0, 600)); };
const notice = (title) => { console.log(`::notice title=${title}::${lines.join('%0A').replace(/[\r\n]+/g, ' ')}`); lines = []; };
const check = (ok, what) => { log(ok ? 'PASS' : 'FAIL', what); if (!ok) failures.push(what); };

const ps = (script) => execFileSync('powershell', ['-NoProfile', '-Command', script]).toString().trim().split(/\r?\n/).filter(Boolean);
const processes = () => ps(`Get-CimInstance Win32_Process -Filter "Name='glossa-desktop.exe'" | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }`).map((l) => l.replace(/"[^"]*glossa-desktop\.exe"|\S*glossa-desktop\.exe/i, 'glossa'));
/** DLLs from the speech folder that a process has loaded: Windows won't delete those. */
const locked = () => ps(`Get-Process glossa-desktop -ErrorAction SilentlyContinue | ForEach-Object { $id = $_.Id; $_.Modules | Where-Object { $_.FileName -like '*\\org.glossa.desktop\\speech\\*' } | ForEach-Object { "$id $($_.ModuleName)" } }`);

/** Every file under Glossa's data folder but the web view's own, with its size, and its hash if small. */
function snapshot(dir = data, out = {}) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    const name = path.relative(data, file).replaceAll('\\', '/');
    if (name === 'EBWebView') continue;
    if (entry.isDirectory()) snapshot(file, out);
    else {
      const bytes = readFileSync(file);
      out[name] = `${bytes.length}${bytes.length < 50e6 ? ' ' + createHash('sha256').update(bytes).digest('hex').slice(0, 12) : ''}`;
    }
  }
  return out;
}
const byTop = (files) => { const t = {}; for (const [n, v] of Object.entries(files)) { const k = n.includes('/') ? n.split('/')[0] + '/' : n; t[k] ??= [0, 0]; t[k][0]++; t[k][1] += parseInt(v); } return Object.entries(t).map(([k, [c, s]]) => `${k} ${c} files ${(s / 1e6).toFixed(1)} MB`).join('; '); };

let app, browser;
async function launch() {
  app = spawn(exe, [], { env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9222' }, stdio: ['ignore', 'ignore', 'pipe'] });
  app.stderr.on('data', (d) => console.log('app:', String(d).trim()));
  for (let i = 0; i < 60; i++) {
    try { browser = await chromium.connectOverCDP('http://127.0.0.1:9222'); return; } catch { await sleep(1000); }
  }
  throw new Error('No debugging connection to the app');
}
const find = (name) => browser.contexts().flatMap((c) => c.pages()).find((p) => p.url().includes(name));
async function window_(name, tries = 40) {
  for (let i = 0; i < tries; i++) { const p = find(name); if (p) return p; await sleep(500); }
  return null;
}
async function settingsPage() {
  let page = await window_('settings.html');
  if (!page) {
    const overlay = (await window_('index.html')) ?? (await window_('tauri.localhost'));
    await overlay.evaluate(() => window.__TAURI_INTERNALS__.invoke('plugin:webview|create_webview_window', { options: { label: 'settings', url: 'settings.html', title: 'Glossa settings', width: 860, height: 760 } }));
    page = await window_('settings.html');
  }
  page.on('pageerror', (e) => log('page error:', e.message));
  await page.locator('nav a').first().waitFor({ timeout: 30000 });
  return page;
}
const tab = async (page, name) => { await page.locator('nav a', { hasText: name }).first().click(); await sleep(700); for (const d of await page.locator('details').all()) await d.evaluate((e) => (e.open = true)); await sleep(300); };
const text = async (page) => (await page.locator('body').innerText()).replace(/\s+/g, ' ');
const errors = async (page) => (await page.locator('.error:visible').allInnerTexts()).join(' | ');
const picker = (page, label) => page.getByRole('combobox', { name: label });
async function pick(page, label, language) {
  await picker(page, label).click();
  await picker(page, label).fill(language);
  await picker(page, label).press('Enter');
  await sleep(1000);
  log(`${label}: ${await picker(page, label).inputValue()}`);
}
async function downloaded(page, what, ready) {
  const started = Date.now();
  await sleep(3000);
  for (;;) {
    if (!(await page.locator('progress:visible').count()) && (await ready())) break;
    const error = await errors(page);
    if (!(await page.locator('progress:visible').count()) && /download|hash|couldn|failed/i.test(error)) throw new Error(`${what}: ${error}`);
    if (Date.now() - started > 600_000) throw new Error(`${what}: not done after 10 minutes. ${await text(page)}`);
    await sleep(3000);
  }
  log(`${what}: downloaded in ${Math.round((Date.now() - started) / 1000)} s`);
}
const listening = (page) => page.getByRole('button', { name: /^(Start|Stop) listening$/ });
const state = async (page) => `${(await listening(page).count()) ? await listening(page).innerText() : 'no listen button'}${(await errors(page)) ? ' | error: ' + (await errors(page)) : ''}`;
const downloadsLine = async (page) => (await text(page)).match(/Speech recognition: [\d.]+ GB on this PC\./)?.[0] ?? 'no Downloads line';

async function settingsNow(page) {
  await tab(page, 'Watching');
  return { listenTo: await picker(page, 'Language you listen to').inputValue(), into: await picker(page, 'Translate into').inputValue(), meaning: await page.getByLabel('Show the meaning under the word I pick').isChecked(), secret: await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('secrets_get')) };
}
const wordsOnDisk = () => { const list = JSON.parse(readFileSync(path.join(data, 'words.json'), 'utf8')); return `${list.words.map((w) => w.word).join(',')} known:${Object.keys(list.known).join(',')}`; };

try {
  log('before start, data folder exists:', String(existsSync(data)));
  await launch();
  let page = await settingsPage();
  await pick(page, 'Language you listen to', 'English');
  await pick(page, 'Translate into', 'German');
  await page.getByLabel('Show the meaning under the word I pick').click(); // away from the default
  await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('secrets_set', { value: '{"test":"kept-key"}' }));

  await tab(page, 'Saved words');
  const word = (w, lang) => ({ id: w, word: w, lang, sentence: `A line with ${w}.`, createdAt: Date.now() });
  await page.getByLabel('Backup file').setInputFiles({ name: 'words.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ format: 'glossa-words', version: 1, words: [word('library', 'en'), word('Buch', 'de')], removed: {}, known: { 'en|train': { known: true, at: Date.now() } } })) });
  await sleep(2000);
  log('words restored:', (await text(page)).match(/Added [^.]*\./)?.[0] ?? (await text(page)).slice(0, 300));
  await sleep(2000);
  log('words.json:', wordsOnDisk());

  mkdirSync(path.join(data, 'gemma'), { recursive: true });
  writeFileSync(path.join(data, 'gemma', 'stand-in-for-gemma.bin'), randomBytes(1_000_000));

  await tab(page, 'Translation and AI');
  const translator = page.locator('main button:visible', { hasText: /^Download \(/ }).first();
  if (await translator.count()) { await translator.click(); await downloaded(page, 'built-in translator en→de', async () => !(await translator.count())); }
  else log('no translator download button:', (await text(page)).slice(0, 300));
  notice('1 setup');

  await tab(page, 'Watching');
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  await downloaded(page, 'speech recognition', async () => (await listening(page).count()) > 0);
  await tab(page, 'Watching');
  for (const [label, name] of [['second model', /Check each sentence a second time \(/], ['music model', /Turn down music \(/]]) {
    const button = page.getByRole('button', { name });
    await button.click();
    await downloaded(page, label, async () => !(await button.count()));
  }
  await pick(page, 'Language you listen to', 'Japanese');
  await tab(page, 'Watching');
  const japanese = page.getByRole('button', { name: /Check each sentence a second time \(/ });
  await japanese.click();
  await downloaded(page, 'Japanese second model', async () => !(await japanese.count()));
  await pick(page, 'Language you listen to', 'English');
  await sleep(20_000);
  await tab(page, 'Watching');
  log('state:', await state(page));
  log(await downloadsLine(page));
  log('processes:', processes());
  log('DLLs in use from the speech folder:', locked());
  notice('2 downloaded');

  const before = snapshot();
  log('before delete:', byTop(before));
  log('speech files:', Object.keys(before).filter((n) => n.startsWith('speech/') && !n.includes('/bin/')).join(' '));
  await page.screenshot({ path: `${shots}/1-before-delete.png`, fullPage: true });
  await page.getByRole('button', { name: 'Delete downloads' }).click();
  await page.getByRole('button', { name: 'Yes, delete' }).click();
  await sleep(8000);
  const after = snapshot();
  log('after delete:', byTop(after));
  await page.screenshot({ path: `${shots}/2-after-delete.png`, fullPage: true });
  check(!existsSync(path.join(data, 'speech')), 'the speech folder is gone');
  const gone = Object.keys(before).filter((n) => !(n in after) && !n.startsWith('speech/'));
  const changed = Object.keys(before).filter((n) => n in after && before[n] !== after[n] && !n.startsWith('speech/'));
  check(gone.length === 0, `nothing outside speech/ was removed ${JSON.stringify(gone.slice(0, 10))}`);
  check(changed.length === 0, `nothing outside speech/ changed ${JSON.stringify(changed.slice(0, 10))}`);
  log('page:', (await text(page)).match(/Subtitles Glossa.{0,330}/)?.[0]);
  check(!(await errors(page)), `no error shown ${await errors(page)}`);
  check(!processes().some((p) => /--/.test(p)), `no helper process left ${JSON.stringify(processes())}`);
  check((await page.getByRole('button', { name: 'Download', exact: true }).count()) === 1, 'the Download button is back');
  const kept = await settingsNow(page);
  log('settings after delete:', kept);
  check(kept.listenTo === 'English' && kept.into.startsWith('German') && kept.meaning === false && kept.secret === '{"test":"kept-key"}', 'settings and the stored key stay');
  check(wordsOnDisk() === 'Buch,library known:en|train', `saved words stay (${wordsOnDisk()})`);
  notice('3 deleted');

  await page.evaluate(() => void window.__TAURI_INTERNALS__.invoke('quit')).catch(() => {});
  await sleep(5000);
  await browser.close().catch(() => {});
  check(processes().length === 0, 'the app quit');
  await launch();
  page = await settingsPage();
  const again = await settingsNow(page);
  log('settings after restart:', again);
  check(again.listenTo === 'English' && again.into.startsWith('German') && again.meaning === false && again.secret === '{"test":"kept-key"}', 'settings still there after a restart');
  await tab(page, 'Saved words');
  log('words page after restart:', (await text(page)).match(/Saved words \(\d+\)/)?.[0]);
  check((await text(page)).includes('Saved words (2)'), 'the two saved words are listed after a restart');
  await tab(page, 'Watching');
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  await downloaded(page, 'speech recognition again', async () => (await listening(page).count()) > 0);
  await sleep(20_000);
  await tab(page, 'Watching');
  log('state:', await state(page));
  log(await downloadsLine(page));
  log('processes:', processes());
  log('DLLs in use:', locked());
  check(locked().length > 0, 'the engine loads from the new download');
  await page.screenshot({ path: `${shots}/3-downloaded-again.png`, fullPage: true });
  // Once more, with only the engine loaded.
  await page.getByRole('button', { name: 'Delete downloads' }).click();
  await page.getByRole('button', { name: 'Yes, delete' }).click();
  await sleep(8000);
  check(!existsSync(path.join(data, 'speech')) && !(await errors(page)), `a second delete works ${await errors(page)}`);
  check(wordsOnDisk() === 'Buch,library known:en|train', 'saved words still there');
} catch (e) {
  check(false, `stopped: ${String(e.message ?? e).slice(0, 500)}`);
  try { const p = find('settings.html'); log('page:', (await text(p)).slice(0, 500)); await p.screenshot({ path: `${shots}/failed.png`, fullPage: true }); } catch {}
  log('processes:', processes());
} finally {
  log('failures:', failures.length, failures);
  notice('4 result');
  await browser?.close().catch(() => {});
  app?.kill();
  process.exit(failures.length ? 1 : 0);
}
