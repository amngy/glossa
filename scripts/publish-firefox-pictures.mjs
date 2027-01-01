// Replaces the pictures on Glossa's addons.mozilla.org page with the .png files in store/firefox, in the order of their
// names. Run by release.yml when they changed. With --check it only says what the store has. https://mozilla.github.io/addons-server/topics/api/addons.html
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

const API = process.env.WEB_EXT_AMO_BASE_URL ?? 'https://addons.mozilla.org/api/v5/';
const ADDON = `${API}addons/addon/${encodeURIComponent('{4f6f1c2e-8a7b-4c39-9d0e-6b2f3a1c5e77}')}/`;
const folder = new URL('../store/firefox/', import.meta.url);

/** Mozilla takes each signed token only once. */
function token() {
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: process.env.WEB_EXT_API_KEY, jti: randomUUID(), iat: now, exp: now + 120 };
  const unsigned = [{ alg: 'HS256', typ: 'JWT' }, claims].map((part) => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.');
  return `${unsigned}.${createHmac('sha256', process.env.WEB_EXT_API_SECRET).update(unsigned).digest('base64url')}`;
}

async function call(method, path = '', body) {
  const response = await fetch(ADDON + path, { method, body, headers: { Authorization: `JWT ${token()}` } });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path || 'the add-on'} answered ${response.status}: ${text}`);
  return text && JSON.parse(text);
}

const { previews: old, status, current_version: current } = await call('GET');
if (process.argv.includes('--check')) {
  console.log(`addons.mozilla.org: the keys work. Newest version: ${current?.version ?? 'none'}. Status: ${status} ("nominated" means waiting for review).`);
  process.exit();
}
const pictures = readdirSync(folder).filter((name) => name.endsWith('.png')).sort();
if (!pictures.length) throw new Error('There are no pictures in store/firefox.');
// The new ones first: if something fails, the page still has pictures.
for (const [position, name] of pictures.entries()) {
  const form = new FormData();
  form.set('image', new File([readFileSync(new URL(name, folder))], name, { type: 'image/png' }));
  form.set('position', String(position));
  await call('POST', 'previews/', form);
}
for (const { id } of old) await call('DELETE', `previews/${id}/`);
console.log(`addons.mozilla.org shows ${pictures.length} new pictures.`);
