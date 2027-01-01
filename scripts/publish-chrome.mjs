// Uploads a package to the Chrome Web Store and sends it to Google for review; once approved it goes live by itself.
// Run by release.yml: node scripts/publish-chrome.mjs <zip> <version>. Without them it only says what the store has.
// https://developer.chrome.com/docs/webstore/using-api. The API can't change the store page's texts and pictures.
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';

const API = process.env.CHROME_API ?? 'https://chromewebstore.googleapis.com';
const ITEM = `publishers/${process.env.CHROME_PUBLISHER_ID}/items/klnibggdamnhabbedfiflkcnnefbmolk`;
const [zip, version] = process.argv.slice(2);

async function call(url, options) {
  const response = await fetch(url, options);
  const text = await response.text();
  if (!response.ok) throw new Error(`${new URL(url).pathname} answered ${response.status}: ${text}`);
  return JSON.parse(text);
}

/** Signs in as the service account whose key file is the secret. */
async function accessToken() {
  const account = JSON.parse(process.env.CHROME_SERVICE_ACCOUNT);
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: account.client_email, scope: 'https://www.googleapis.com/auth/chromewebstore', aud: account.token_uri, iat: now, exp: now + 3600 };
  const unsigned = [{ alg: 'RS256', typ: 'JWT' }, claims].map((part) => Buffer.from(JSON.stringify(part)).toString('base64url')).join('.');
  const assertion = `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(account.private_key, 'base64url')}`;
  const body = new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion });
  return (await call(account.token_uri, { method: 'POST', body })).access_token;
}

const headers = { Authorization: `Bearer ${await accessToken()}` };
const status = () => call(`${API}/v2/${ITEM}:fetchStatus`, { headers });
const versionOf = (revision) => revision?.distributionChannels?.[0]?.crxVersion;

const { publishedItemRevisionStatus: published, submittedItemRevisionStatus: submitted } = await status();
if (!zip) {
  const say = (revision) => (revision ? `${versionOf(revision)} (${revision.state})` : 'nothing');
  console.log(`Chrome Web Store: the keys work. Published: ${say(published)}. Sent in: ${say(submitted)}.`);
  process.exit();
}
if ([published, submitted].some((revision) => versionOf(revision) === version && !['REJECTED', 'CANCELLED'].includes(revision.state))) {
  console.log(`${version} is already in the Chrome Web Store or on its way.`);
  process.exit();
}
if (submitted?.state === 'PENDING_REVIEW') {
  throw new Error(`Google is still reviewing ${versionOf(submitted)}. Run this job again once that's done.`);
}

let { uploadState } = await call(`${API}/upload/v2/${ITEM}:upload`, { method: 'POST', headers, body: readFileSync(zip) });
for (let tries = 0; uploadState === 'IN_PROGRESS' && tries < 60; tries++) {
  await new Promise((done) => setTimeout(done, Number(process.env.CHROME_POLL_MS ?? 5000)));
  uploadState = (await status()).lastAsyncUploadState;
}
if (uploadState !== 'SUCCEEDED') throw new Error(`The upload ended as ${uploadState}.`);

const { state, warningInfo } = await call(`${API}/v2/${ITEM}:publish`, {
  method: 'POST',
  headers: { ...headers, 'Content-Type': 'application/json' },
  body: JSON.stringify({ publishType: 'DEFAULT_PUBLISH' }),
});
for (const { description } of warningInfo?.warnings ?? []) console.log(`::warning::${description}`);
console.log(`Chrome Web Store: ${version} is ${state}.`);
