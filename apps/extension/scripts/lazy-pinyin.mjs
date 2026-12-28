import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const NAME = 'pinyin-pro';
const ID = `\0lazy-${NAME}`;
const requireFromCore = createRequire(new URL('../../../packages/core/package.json', import.meta.url));

/**
 * Vite plugin: sets pinyin-pro up when Chinese text first needs it. As a plain import it builds its dictionary
 * each time the background worker starts, which Chrome does again and again, whatever the language. The worker
 * can't use `import()`, so the library's CommonJS build goes inside a function.
 */
export function lazyPinyin() {
  return {
    name: 'lazy-pinyin',
    enforce: 'pre',
    apply: 'build',
    resolveId: (id) => (id === NAME ? ID : undefined),
    load: (id) =>
      id === ID
        ? `let library;
function load() {
  const module = { exports: {} };
  (function (module, exports) {
${readFileSync(requireFromCore.resolve(NAME), 'utf8')}
  })(module, module.exports);
  return module.exports;
}
export const pinyin = (...args) => (library ??= load()).pinyin(...args);`
        : undefined,
  };
}
