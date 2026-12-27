// Fails when a built file that is loaded again and again has grown past its limit. Run after `pnpm build`.
// A limit is the size when it was set plus about a tenth (the content scripts have room for a second typeface). If something is worth the room, raise its limit in the
// same pull request and say what it bought.
import { readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const LIMITS = {
  // Loaded each time the browser starts the background worker, which is after every pause.
  'apps/extension/.output/chrome-mv3/background.js': 590,
  // Loaded in every YouTube tab, and in every page that shows Glossa over its video.
  'apps/extension/.output/chrome-mv3/content-scripts/youtube.js': 400,
  'apps/extension/.output/chrome-mv3/content-scripts/video.js': 410,
  'apps/player/dist/assets/index-*.js': 540,
};

const root = fileURLToPath(new URL('..', import.meta.url));
let failed = false;
for (const [pattern, limit] of Object.entries(LIMITS)) {
  const [folder, name] = [pattern.slice(0, pattern.lastIndexOf('/')), pattern.slice(pattern.lastIndexOf('/') + 1)];
  const [start, end = ''] = name.split('*');
  const files = readdirSync(`${root}${folder}`).filter((file) => (name.includes('*') ? file.startsWith(start) && file.endsWith(end) : file === name));
  if (files.length !== 1) throw new Error(`${pattern}: ${files.length} files. Is this list still right?`);
  const size = Math.round(statSync(`${root}${folder}/${files[0]}`).size / 1000);
  const over = size > limit;
  failed ||= over;
  console.log(`${over ? 'TOO BIG' : 'ok     '} ${pattern}: ${size} kB of ${limit}`);
}
if (failed) {
  console.error('Look for a library that came along with an import. If the size is worth it, raise the limit in scripts/check-sizes.mjs.');
  process.exit(1);
}
