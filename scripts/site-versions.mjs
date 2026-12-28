// Gives every file the website loads an address that changes with its content, so a browser can't pair a new page
// with a stylesheet or picture it still holds from before. Run by pages.yml on a copy that is only published.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';

const dir = process.argv[2] ?? 'site';
// Quoted or url() references to media, fonts, scripts and stylesheets. Links between pages stay as they are.
const reference = /(["'(])((?:media|fonts)\/[\w./-]+|[\w-]+\.(?:css|js))(["')])/g;

const version = (file) => createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 8);

const files = readdirSync(dir);
// Scripts first and pages last: a file's own version must cover the versions written into it.
for (const extension of ['.js', '.css', '.html']) {
  for (const name of files.filter((file) => file.endsWith(extension))) {
    const text = readFileSync(`${dir}/${name}`, 'utf8').replace(reference, (match, open, path, close) => {
      if (!existsSync(`${dir}/${path}`)) throw new Error(`${name} refers to ${path}, which isn't there.`);
      return `${open}${path}?v=${version(`${dir}/${path}`)}${close}`;
    });
    writeFileSync(`${dir}/${name}`, text);
  }
}
