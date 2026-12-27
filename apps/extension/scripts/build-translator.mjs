// Builds the Firefox version's own translator (packages/translator, Rust) as WebAssembly into public/translator/.
// Chrome has a translator built in, so only the Firefox scripts run this. It needs Rust: https://rustup.rs
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TARGET = 'wasm32-unknown-unknown';
const here = dirname(fileURLToPath(import.meta.url));
const crate = join(here, '..', '..', '..', 'packages', 'translator');
const out = join(here, '..', 'public', 'translator');

const run = (command, args) => spawnSync(command, args, { cwd: crate, stdio: 'inherit' });

if (spawnSync('cargo', ['--version']).error) {
  console.error('The Firefox version of Glossa includes a translator written in Rust. Install Rust from https://rustup.rs and run this again.');
  process.exit(1);
}
// Does nothing if it's there. Rust that didn't come from rustup has its own way to add it.
run('rustup', ['target', 'add', TARGET]);
const { status } = run('cargo', ['build', '--release', '--locked', '--target', TARGET]);
if (status !== 0) process.exit(status ?? 1);

mkdirSync(out, { recursive: true });
copyFileSync(join(crate, 'target', TARGET, 'release', 'glossa_translator.wasm'), join(out, 'translator.wasm'));
