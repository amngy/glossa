// Points the website's download buttons straight at the newest release's files, and says which version that is.
// Run by pages.yml on a copy that is only published, never committed. A button whose file the release doesn't
// have (yet) keeps its link to the release page.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const [dir = 'site', releasesFile] = process.argv.slice(2);
const releases = JSON.parse(readFileSync(releasesFile, 'utf8'));
// The repository also has a release that only holds the translation models.
const release = releases.find((r) => !r.draft && !r.prerelease && /^v\d/.test(r.tag_name));
if (!release) throw new Error('No release of Glossa found.');

for (const name of readdirSync(dir).filter((file) => file.endsWith('.html'))) {
  const path = `${dir}/${name}`;
  let found = false;
  const html = readFileSync(path, 'utf8').replace(/href="[^"]*" data-file="([^"]*)"/g, (link, suffix) => {
    const asset = release.assets.find((a) => a.name.endsWith(suffix));
    if (!asset) {
      console.log(`::warning::${release.tag_name} has no file ending in ${suffix}`);
      return link;
    }
    found = true;
    return `href="${asset.browser_download_url}" data-file="${suffix}"`;
  });
  // Only name a version where a button gives that version's file.
  writeFileSync(path, found ? html.replace(/<span data-version><\/span>/g, `<span data-version> · version ${release.tag_name.slice(1)}</span>`) : html);
}
console.log(`Download buttons point at ${release.tag_name}.`);
