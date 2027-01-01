# Glossa — project guide

Open-source (AGPL) interactive subtitles for language learners: a browser extension (WXT + Preact,
Manifest V3) on top of YouTube and other video sites. Public repo: https://github.com/amngy/glossa.

<!-- Keep this file short. It loads into every session; details belong in the README, issues and git log. -->

## Where things live
- **Open work: [GitHub Issues](https://github.com/amngy/glossa/issues).** Anything the owner flags (a bug,
  an idea, "we should…") becomes an issue right away, with what they said, what you found, which files,
  and any decision made. Don't keep plans, roadmaps or checklists as files in the repo; they go stale.
- **Layout and features:** `docs/` (keep it in sync when behaviour changes). `README.md` is the short page for
  visitors who aren't technical: details go in `docs/`, not there. Contributing: `CONTRIBUTING.md`.
- `packages/core`: platform-independent logic, **no browser APIs** (subtitle parsing, segmentation,
  providers, prompts, vocab export). `apps/extension`: everything browser-specific.
- `apps/extension/components/overlay/`: the overlay shared by every site; each site has its own
  controller (`entrypoints/youtube.content/`, `entrypoints/video.content/`) extending `SubtitleController`.
- `apps/desktop`: Tauri app (#58) that imports that overlay and `lib/` unchanged; `#imports` resolves to
  `src/shim/imports.ts` there. A new `#imports` use in the overlay's import graph needs a stand-in there.
  Rust needs `libwebkit2gtk-4.1-dev` to build on Linux; `pnpm build` only builds its pages.
- `site/`: the public website (plain HTML, no build), published to GitHub Pages by `pages.yml`, which points the
  download buttons at the latest release's files (`scripts/site-downloads.mjs`) and gives every file a version in its
  address (`scripts/site-versions.mjs`), so browsers don't mix old and new ones. No requests to other hosts, no
  tracking. It is written for people who aren't technical, and describes the latest release only, so check its steps
  and pictures at each release.
- `packages/translator`: the built-in translator (Rust, Mozilla's Firefox models), a dependency of the Windows app and
  WebAssembly in the extension's Firefox build, which therefore needs Rust. Chrome uses its own translator.
- `apps/player`: the web player (PWA). It builds the overlay and `lib/settings`, `lib/messages`, `lib/vocab-store`
  straight from `apps/extension`, with `#imports` pointed at `apps/player/src/platform.ts`. Overlay code that
  uses a new WXT API needs a stand-in there; `pnpm typecheck` and `pnpm build` catch it.

## Communication
Direct and concise: what changed, what was verified (with results), the recommended next step.

## Guardrails
1. **Privacy is the product.** No Glossa server, no analytics, no tracking. A new outgoing request must be
   one the user chose (their translator or AI model) and must be listed in `docs/privacy.md`.
   API keys stay in `local:secrets` and are only read by the background worker and the settings page
   (which shows them for editing); content scripts never see them.
   **Local first:** every feature needs a path that runs on the user's machine (on-device model, browser
   API, local Ollama). A remote server or service is an opt-in extra, off by default, for a server the
   user hosts or an existing one they connect. Check "local" browser APIs for hidden remote paths (e.g.
   speech voices that are not `localService`). Downloaded models are opt-in. Say what leaves the machine
   in every issue and PR.
2. **AI goes through `ChatModel`** (`packages/core/src/providers/types.ts`); prompts live in `prompts.ts`.
   After any prompt or model-call change, run the translation check and report before/after numbers:
   `pnpm --filter @glossa/core eval <ollama-model…>` (cases in `packages/core/eval/ja-en.json`; the
   pass check is rough, so read the outputs too).
3. **English** for UI strings, code, comments, commits and docs. UI copy is plain and short.
4. **Never commit build output or downloaded model files** (`.output/`, `.wxt/`, `public/webllm/`).

## Sessions, branches, commits
Several Claude sessions may run at once in this folder.
- **Stage by explicit path**, never `git add -A` / `.` / `-u`; "commit all" means the files you edited.
- In a shared checkout, re-check `git symbolic-ref --short HEAD` right before committing; never
  `checkout`, `stash`, `reset` or `rebase` there. For longer work, use a worktree:
  `git worktree add ../glossa-wt-<topic> -b <topic> origin/main` (then `pnpm install` there).
- Before editing a file another session is working on, message that session first.
- Work on a branch (`feat/`, `fix/`, `docs/`, `chore/`) and open a PR with `Closes #N`; the owner merges.
  Don't push to `main` unless the owner asks.
- A PR that changes something people notice adds a line to `changes/` (see its README). When a bundle of them is ready, open
  the version PR with `node scripts/release.mjs prepare`: merging it publishes the release and sends it to the stores, so
  never change a version number in any other PR. Steps: `docs/development.md` → Releases.
- **Commit messages are the record.** Subject: imperative, ≤ 72 chars. Body: why (the problem, not the
  patch), measurements where they exist (`25/40 → 30/40`, `40 s → 0.2 s per line`), what was rejected
  and why, and what was *not* verified.

## Gates (the same commands CI runs)
```bash
pnpm test && pnpm typecheck && pnpm build && pnpm sizes
```
A green run in a shared checkout includes other sessions' uncommitted edits: evidence, not proof. Say so.
Overlay changes aren't covered by tests; check them in the browser (`pnpm dev`) or say they weren't.
