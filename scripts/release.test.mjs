import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addSection, firefoxMetadata, githubNotes, newest, nextVersion, readChanges } from './release.mjs';

const OLD = '# Changelog\n\nIntro.\n\n## 0.8.0 (2027-01-01)\n\n- **New:** a thing.\n';

test('a new feature raises the middle number, anything else the last one', () => {
  const fixes = readChanges({ 'a.md': 'Fixed: one.\n', 'b.md': 'Better: two.\n' });
  assert.equal(nextVersion('0.8.9', fixes), '0.8.10');
  assert.equal(nextVersion('0.8.3', [...fixes, ...readChanges({ 'c.md': 'New: three.' })]), '0.9.0');
});

test('a line without its kind is refused', () => {
  assert.throws(() => readChanges({ 'a.md': 'Something changed.' }), /changes\/a\.md/);
});

test('the new version goes on top, new things first', () => {
  const changelog = addSection(OLD, '0.9.0', '2027-02-03', readChanges({ 'a.md': 'Fixed: one.\nNew: **Two.** More.\n' }));
  assert.equal(changelog, OLD.replace('## 0.8.0', '## 0.9.0 (2027-02-03)\n\n- **New:** **Two.** More.\n- **Fixed:** one.\n\n## 0.8.0'));
  assert.deepEqual(newest(changelog), { version: '0.9.0', body: '- **New:** **Two.** More.\n- **Fixed:** one.', previous: '0.8.0' });
});

test('the texts for GitHub and Firefox', () => {
  const release = { version: '0.8.1', previous: '0.8.0', body: '![List](docs/media/list.webp)\n\n- **New:** one\n  line.' };
  const notes = githubNotes(release);
  assert.match(notes, /^!\[List\]\(https:\/\/raw\.githubusercontent\.com\/amngy\/glossa\/v0\.8\.1\/docs\/media\/list\.webp\)\n\n- \*\*New:\*\* one line\.\n/);
  assert.match(notes, /compare\/v0\.8\.0\.\.\.v0\.8\.1/);
  const { name, version } = firefoxMetadata({ name: 'Glossa', version: { compatibility: ['firefox'], approval_notes: ['Tag v{version}', 'Build'] } }, release);
  assert.equal(name, 'Glossa');
  assert.deepEqual(version, { compatibility: ['firefox'], approval_notes: 'Tag v0.8.1\nBuild', release_notes: { 'en-US': '- New: one line.' } });
});
