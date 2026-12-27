import fs from 'node:fs';
const f = 'node_modules/@guidepup/guidepup/lib/windows/NVDA/NVDAClient.js';
const at = 'this.#socket.on("data", (data) => {';
const s = fs.readFileSync(f, 'utf8'); if (!s.includes(at)) throw new Error('no match');
fs.writeFileSync(f, s.replace(at, at + ' for (const l of data.split("\\n")) try { const m = JSON.parse(l); if (m.type === "speak") (globalThis.said ??= []).push(m.sequence.filter((x) => typeof x === "string").join(" ")); } catch {}'));
