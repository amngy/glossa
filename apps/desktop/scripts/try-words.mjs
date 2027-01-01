// Speaks to the built app the way a browser does for the extension (src-tauri/src/words.rs), after the app has
// run once: finds it through the registry, saves a list, and reads it back. Windows only.
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const HOST = 'com.glossa.words';
const ORIGIN = 'chrome-extension://ifjnjihdpegigjmpamidpemajjhabbme/';
const FIREFOX_ID = '{4f6f1c2e-8a7b-4c39-9d0e-6b2f3a1c5e77}';

const manifestOf = (browser) => {
  const output = execFileSync('reg', ['query', `HKCU\\Software\\${browser}\\NativeMessagingHosts\\${HOST}`, '/ve'], { encoding: 'utf8' });
  const file = /REG_SZ\s+(.+?)\r?\n/.exec(output)[1];
  return { file, manifest: JSON.parse(readFileSync(file, 'utf8')) };
};

function ask(program, args, requests) {
  return new Promise((resolve, reject) => {
    const host = spawn(program, args, { stdio: ['pipe', 'pipe', 'inherit'] });
    const chunks = [];
    const timer = setTimeout(() => (host.kill(), reject(new Error('The app didn’t answer.'))), 20_000);
    host.stdout.on('data', (chunk) => chunks.push(chunk));
    host.on('error', reject);
    host.on('close', () => {
      clearTimeout(timer);
      const replies = [];
      let rest = Buffer.concat(chunks);
      while (rest.length) {
        const length = rest.readUInt32LE(0);
        replies.push(JSON.parse(rest.subarray(4, 4 + length).toString('utf8')));
        rest = rest.subarray(4 + length);
      }
      resolve(replies);
    });
    for (const request of requests) {
      const body = Buffer.from(JSON.stringify(request));
      const length = Buffer.alloc(4);
      length.writeUInt32LE(body.length);
      host.stdin.write(Buffer.concat([length, body]));
    }
    host.stdin.end();
  });
}

for (const browser of ['Google\\Chrome', 'Microsoft\\Edge', 'BraveSoftware\\Brave-Browser']) {
  const { allowed_origins } = manifestOf(browser).manifest;
  if (!allowed_origins.includes(ORIGIN)) throw new Error(`${browser}: ${allowed_origins}`);
}
const { manifest: chrome } = manifestOf('Google\\Chrome');
const [first] = await ask(chrome.path, [ORIGIN, '--parent-window=0'], [{ type: 'read' }]);
if (first?.type !== 'text' || first.missing) throw new Error(`The app has no word list: ${JSON.stringify(first)}`);
const text = JSON.stringify({ format: 'glossa-words', version: 1, words: [], removed: { 'ja|駅': 1 }, known: {} });
const [written, stale] = await ask(chrome.path, [ORIGIN, '--parent-window=0'], [
  { type: 'write', text, version: first.version },
  { type: 'write', text: '', version: first.version },
]);
if (!written?.ok || stale?.ok !== false) throw new Error(`Saving went wrong: ${JSON.stringify([written, stale])}`);

const { file, manifest: firefox } = manifestOf('Mozilla');
const [again] = await ask(firefox.path, [file, FIREFOX_ID], [{ type: 'read' }]);
if (again?.part !== text) throw new Error(`Reading back went wrong: ${JSON.stringify(again)}`);

// Gemma goes the same way. Nothing is downloaded here, so there is only its state to ask for.
const [gemma] = await ask(chrome.path, [ORIGIN, '--parent-window=0'], [{ type: 'gemma-status', id: 7 }]);
if (gemma?.type !== 'gemma' || gemma.id !== 7 || !['missing', 'unsupported'].includes(gemma.state)) throw new Error(`Asking for Gemma went wrong: ${JSON.stringify(gemma)}`);
console.log('The app shares its words with Chrome, Edge, Brave and Firefox.');
