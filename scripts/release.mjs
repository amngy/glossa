// The version number and CHANGELOG.md. How a release works: docs/development.md.
//   check               every file has the same version, and the changelog starts with it
//   prepare [version]   moves the lines in changes/ into the changelog and sets the next version everywhere
//   notes               this version's text for GitHub's release page
//   firefox             this version's texts for addons.mozilla.org, as web-ext wants them
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const REPO = 'https://github.com/amngy/glossa';
const JSON_VERSION = /^(  "version": ")([^"]+)/m;
const VERSION_FILES = {
  'package.json': JSON_VERSION,
  'packages/core/package.json': JSON_VERSION,
  'apps/extension/package.json': JSON_VERSION,
  'apps/player/package.json': JSON_VERSION,
  'apps/desktop/package.json': JSON_VERSION,
  'apps/desktop/src-tauri/tauri.conf.json': JSON_VERSION,
  'apps/desktop/src-tauri/Cargo.toml': /^(name = "glossa-desktop"\nversion = ")([^"]+)/m,
  'apps/desktop/src-tauri/Cargo.lock': /^(name = "glossa-desktop"\nversion = ")([^"]+)/m,
};
const KINDS = ['New', 'Better', 'Fixed'];

/** The lines of the files in changes/, new things first. */
export function readChanges(files) {
  const changes = Object.entries(files).flatMap(([name, text]) =>
    text.split('\n').filter((line) => line.trim()).map((line) => {
      const [, kind, what] = /^(New|Better|Fixed): (\S.*)$/.exec(line.trim()) ?? [];
      if (!kind) throw new Error(`changes/${name}: each line starts with "New: ", "Better: " or "Fixed: ", not "${line}"`);
      return { kind, what };
    }),
  );
  return changes.sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
}

/** New features raise the middle number, everything else the last one. */
export function nextVersion(version, changes) {
  const [major, minor, patch] = version.split('.').map(Number);
  return changes.some(({ kind }) => kind === 'New') ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;
}

export function addSection(changelog, version, date, changes) {
  const section = [`## ${version} (${date})`, '', ...changes.map(({ kind, what }) => `- **${kind}:** ${what}`), '', ''].join('\n');
  const first = changelog.search(/^## /m);
  return changelog.slice(0, first) + section + changelog.slice(first);
}

/** The newest version in the changelog, the one before it, and what the newest one changed. */
export function newest(changelog) {
  const [, top, before = ''] = changelog.split(/^## /m);
  const [, version, body] = /^(\d+\.\d+\.\d+) \(\d{4}-\d\d-\d\d\)\n([^]*)$/.exec(top ?? '') ?? [];
  if (!version || !body.trim()) throw new Error('CHANGELOG.md has to start with "## 1.2.3 (2027-01-31)" and what changed.');
  return { version, body: body.trim(), previous: before.split(' ')[0] };
}

export function githubNotes({ version, body, previous }) {
  // GitHub shows the changelog's own line breaks on a release page, and finds no pictures by a path in the repository.
  const text = body.replace(/\n {2}(?=\S)/g, ' ').replaceAll('](docs/', `](https://raw.githubusercontent.com/amngy/glossa/v${version}/docs/`);
  return `${text}

**Download:** the \`-windows.exe\` file is the whole app (quit the old one first; if Windows warns you: **More info → Run anyway**). \`-chrome.zip\` is for Chrome, Edge and Brave. \`-firefox.zip\` isn't signed by Mozilla, so Firefox removes it when it closes. [How to install](${REPO}/blob/v${version}/docs/install.md)

**All code changes:** ${REPO}/compare/v${previous}...v${version}
`;
}

export function firefoxMetadata(listing, { version, body }) {
  const plain = body.replace(/\n {2}(?=\S)/g, ' ').replace(/!\[[^\]]*\]\([^)]*\)\s*/g, '').replaceAll('**', '');
  return {
    ...listing,
    version: {
      ...listing.version,
      release_notes: { 'en-US': plain },
      approval_notes: listing.version.approval_notes.join('\n').replaceAll('{version}', version),
    },
  };
}

const path = (file) => fileURLToPath(new URL(`../${file}`, import.meta.url));
const read = (file) => readFileSync(path(file), 'utf8');
const changeFiles = () => readdirSync(path('changes')).filter((name) => name.endsWith('.md') && name !== 'README.md');
const allChanges = () => readChanges(Object.fromEntries(changeFiles().map((name) => [name, read(`changes/${name}`)])));

/** Throws unless every file and the changelog have the same version. */
function check() {
  const { version } = newest(read('CHANGELOG.md'));
  for (const [file, pattern] of Object.entries(VERSION_FILES)) {
    const found = pattern.exec(read(file))?.[2];
    if (found !== version) throw new Error(`${file} has version ${found}, but CHANGELOG.md starts with ${version}.`);
  }
  allChanges();
  return version;
}

function prepare(wanted) {
  const current = check();
  const git = (...args) => execFileSync('git', args, { cwd: path('.'), encoding: 'utf8' }).trim();
  if (!git('ls-remote', '--tags', 'origin', `refs/tags/v${current}`)) {
    throw new Error(`${current} isn't released yet. Add to its part of CHANGELOG.md by hand instead.`);
  }
  const changes = allChanges();
  if (!changes.length) throw new Error('There is nothing in changes/, so nothing to release.');
  const version = wanted ?? nextVersion(current, changes);
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`"${version}" isn't a version like 1.2.3.`);

  for (const [file, pattern] of Object.entries(VERSION_FILES)) writeFileSync(path(file), read(file).replace(pattern, `$1${version}`));
  writeFileSync(path('CHANGELOG.md'), addSection(read('CHANGELOG.md'), version, new Date().toISOString().slice(0, 10), changes));
  for (const name of changeFiles()) rmSync(path(`changes/${name}`));
  check();

  git('fetch', '--quiet', 'origin', 'tag', `v${current}`);
  console.log(`${current} → ${version}

Merged since ${current}. Is everything people notice in CHANGELOG.md?
${git('log', '--first-parent', '--format=- %s%n  %b', `v${current}..HEAD`).replace(/\n\s*\n/g, '\n')}

Do these still describe Glossa? README.md, docs/, site/, store/firefox/`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, argument] = process.argv.slice(2);
  try {
    if (command === 'check') console.log(check());
    else if (command === 'prepare') prepare(argument);
    else if (command === 'notes') process.stdout.write(githubNotes(newest(read('CHANGELOG.md'))));
    else if (command === 'firefox') console.log(JSON.stringify(firefoxMetadata(JSON.parse(read('store/firefox/listing.json')), newest(read('CHANGELOG.md'))), null, 2));
    else throw new Error('Use check, prepare, notes or firefox.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
