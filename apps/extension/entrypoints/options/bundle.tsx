import { browser } from '#imports';
import { apiLanguage, BrowserTranslator, isBrowserTranslatorSupported, languageName } from '@glossa/core';
import { useEffect, useState } from 'preact/hooks';
import { readingsPackFor, speechPackFor } from '@/lib/bundles';
import { JAPANESE_READINGS, LANGUAGE_FINDER, type Pack } from '@/lib/packs';
import { needsTranslation } from '@/lib/setup';
import { rememberDownload } from '@/lib/setup-state';
import { TRANSLATION_MODEL_ORIGINS, translatorStatus } from '@/lib/translation-models';
import { DOWNLOAD_ENDED, isDownloading, startDownload, useDownload } from './downloads';
import { giveBackAccess } from './access';
import { useKept } from './kept';
import { packAccess, packKey, startPackDownload, usePackInstalled } from './packs';
import { startTranslatorDownload, TRANSLATOR_DOWNLOAD, translatorLanguage } from './translator';

/** The downloads one language needs, shown together and fetched with one click. */

export interface Item {
  id: 'finder' | 'speech' | 'translator' | 'readings';
  /** The language it's for, if one. */
  language: string;
  label: string;
  title: string;
  note?: string;
  warning?: string;
  /** Unknown where the browser fetches it itself. */
  mb?: number;
  /** Undefined while it's being checked. */
  installed: boolean | undefined;
  unavailable?: boolean;
  pack?: Pack;
  translate?: { from: string; to: string };
}

const megabytes = (mb: number) => `${Math.max(1, Math.round(mb))} MB`;
const itemKey = (item: Item): string => (item.pack ? packKey(item.pack) : import.meta.env.FIREFOX ? TRANSLATOR_DOWNLOAD : 'browser-translator');

interface TranslatorState {
  installed: boolean;
  mb?: number;
  unavailable?: boolean;
}

/** Whether the built-in translator is ready for these languages: Glossa's own in Firefox, else the browser's. */
function useTranslator(from: string, to: string, wanted: boolean): TranslatorState | undefined {
  const [state, setState] = useKept<TranslatorState | undefined>(`bundle-translator:${from}>${to}`, undefined);
  useEffect(() => {
    if (!wanted) return;
    let active = true;
    const check = async () => {
      let next: TranslatorState;
      if (import.meta.env.FIREFOX) {
        const { availability, missingBytes } = await translatorStatus(apiLanguage(from), apiLanguage(to));
        next = { installed: availability === 'available', mb: missingBytes / 1e6, unavailable: availability === 'unavailable' };
      } else {
        const availability = await new BrowserTranslator().availability(from, to);
        next = { installed: availability === 'available', unavailable: availability === 'unavailable' };
      }
      if (active) setState(next);
    };
    void check();
    window.addEventListener(DOWNLOAD_ENDED, check);
    return () => {
      active = false;
      window.removeEventListener(DOWNLOAD_ENDED, check);
    };
  }, [from, to, wanted]);
  return state;
}

export interface BundleOptions {
  /** Empty for none: then just what finds the language. */
  language: string;
  /** Also what hears the language, so that a video in another one is noticed. */
  finder?: boolean;
  native: string;
  /** Suggest the small speech pack. */
  slow: boolean;
  /** Whether the built-in translator is the one in use. */
  builtIn: boolean;
}

/** What `language` needs. */
export function useBundle({ language, finder = !language, native, slow, builtIn }: BundleOptions): Item[] {
  const best = speechPackFor(language);
  const bestInstalled = usePackInstalled(best);
  // A slow computer that has the large pack already keeps using it.
  const speech = bestInstalled ? best : speechPackFor(language, slow);
  const finderInstalled = usePackInstalled(LANGUAGE_FINDER);
  const readings = language ? readingsPackFor(language) : undefined;
  const speechInstalled = usePackInstalled(speech);
  // An earlier version of the pack does the job until it's updated.
  const olderInstalled = usePackInstalled(speech.replaces ?? speech);
  const readingsInstalled = usePackInstalled(JAPANESE_READINGS);
  const translate = builtIn && needsTranslation(language, native);
  const translator = useTranslator(language, native, translate);

  const items: Item[] = [];
  if (language) {
    items.push({
      id: 'speech',
      language,
      label: 'Speech',
      title: speech.languages ? `Best pack for ${languageName(language)}` : `Small pack for ${languageName(language)}`,
      note: speech.languages ? 'Writes subtitles from the sound, on this computer.' : 'Writes subtitles from the sound, on this computer. The small pack makes more mistakes.',
      mb: speech.sizeMB,
      installed: speechInstalled || olderInstalled,
      pack: speech,
    });
  }
  if (translate) {
    const japanese = apiLanguage(language) === 'ja';
    const missing = !import.meta.env.FIREFOX && !isBrowserTranslatorSupported();
    items.push({
      id: 'translator',
      language,
      label: 'Translation',
      title: `Built in: ${languageName(language)} → ${languageName(native)}`,
      note: missing
        ? 'This browser has no built-in translator. Choose another one under Advanced.'
        : translator?.unavailable
          ? 'The built-in translator doesn’t know these languages. Choose another one under Advanced.'
          : import.meta.env.FIREFOX
            ? 'Free, and stays on this computer.'
            : 'Free, and stays on this computer. Your browser fetches it.',
      warning: japanese && import.meta.env.FIREFOX ? 'Rough for spoken Japanese: the meaning often gets lost. An AI translates it far better.' : undefined,
      mb: translator?.installed ? undefined : translator?.mb,
      installed: translator?.installed,
      unavailable: missing || translator?.unavailable,
      translate: { from: language, to: native },
    });
  }
  if (readings) {
    items.push({
      id: 'readings',
      language,
      label: 'Readings',
      title: 'Furigana or romaji over Japanese',
      mb: readings.sizeMB,
      installed: readingsInstalled,
      pack: readings,
    });
  }
  if (finder) {
    items.push({
      id: 'finder',
      language: '',
      label: 'Language finder',
      title: 'Hears which language is spoken',
      note: 'Listens for a few seconds, on this computer, so you don’t have to pick the language.',
      mb: LANGUAGE_FINDER.sizeMB,
      installed: finderInstalled,
      pack: LANGUAGE_FINDER,
    });
  }
  return items;
}

export const canDownload = (item: Item): boolean => item.installed === false && !item.unavailable;

/**
 * Fetches `items`, and asks for `alsoOrigins`. Call it straight from a click: the browser asks once, for all of it.
 * Resolves to false if the viewer's no kept a download from starting.
 */
export function downloadAll(items: Item[], alsoOrigins: string[] = []): Promise<boolean> {
  const permissions = new Set<'tabCapture'>();
  const origins = new Set(alsoOrigins);
  const translator = items.find((item) => item.translate);
  for (const item of items) {
    if (!item.pack) continue;
    const access = packAccess(item.pack);
    access.permissions.forEach((permission) => permissions.add(permission));
    access.origins.forEach((origin) => origins.add(origin));
  }
  if (translator && import.meta.env.FIREFOX) TRANSLATION_MODEL_ORIGINS.forEach((origin) => origins.add(origin));
  // The browser's own translator has to be asked while the click still counts.
  if (translator && !import.meta.env.FIREFOX) {
    const { from, to } = translator.translate!;
    startDownload('browser-translator', () => new BrowserTranslator().translate({ text: 'a', from, to }).finally(giveBackAccess));
  }
  const asked =
    permissions.size || origins.size
      ? browser.permissions.request({ permissions: [...permissions], origins: [...origins] }).catch(() => false)
      : Promise.resolve(true);
  if (translator && import.meta.env.FIREFOX) startTranslatorDownload(translator.translate!.from, translator.translate!.to, asked);
  return asked.then((granted) => {
    for (const language of new Set(items.map((item) => item.language))) if (language) void rememberDownload(language);
    for (const { pack } of items) {
      // Packs from sites that let anyone fetch them come either way; the popup asks for the rest again later.
      if (pack && (granted || !pack.origins)) startPackDownload(pack);
    }
    return granted || !items.some((item) => item.pack?.origins || (item.translate && import.meta.env.FIREFOX));
  });
}

function ItemRow({ item, chosen, choose }: { item: Item; chosen: boolean; choose?: (on: boolean) => void }) {
  const running = useDownload(itemKey(item));
  // One key serves every language's translator in Firefox, so its news may be about another one.
  const shared = item.translate && import.meta.env.FIREFOX;
  const other = !!shared && !!running.download?.what && running.download.what !== item.language;
  const download = other ? undefined : running.download;
  const error = shared && translatorLanguage() !== item.language ? undefined : running.error;
  const size = item.mb === undefined ? '' : megabytes(item.mb);
  return (
    <div class="bundle-item">
      <span class="bundle-label">{item.label}</span>
      <div>
        {choose && canDownload(item) && !download && !other ? (
          <label class="switch">
            <input type="checkbox" checked={chosen} onChange={(event) => choose(event.currentTarget.checked)} />
            <span>{item.title}</span>
          </label>
        ) : (
          <span>{item.title}</span>
        )}
        <span class="muted small block">
          {size && !item.installed ? `${size}, once. ` : ''}
          {item.note}
        </span>
        {item.warning && <span class="error small block">{item.warning}</span>}
        {item.installed && <span class="ok small block">Installed.</span>}
        {other && !item.installed && <span class="muted small block">Can start once the other language is done.</span>}
        {download && (
          <div class="progress">
            <progress value={download.total ? download.done : undefined} max={download.total || 1} />
            <span class="muted small">Downloading. Keep this page open.</span>
          </div>
        )}
        {error && <span class="error small block">{error}</span>}
      </div>
    </div>
  );
}

export function ItemList({ items, skipped, choose }: { items: Item[]; skipped?: ReadonlySet<string>; choose?: (id: string, on: boolean) => void }) {
  return (
    <div class="bundle">
      {items.map((item) => (
        <ItemRow key={item.id} item={item} chosen={!skipped?.has(item.id)} choose={choose && ((on) => choose(item.id, on))} />
      ))}
    </div>
  );
}

/** One language's downloads with their button. `only`: tick just this one, for a link about it. */
export function LanguageDownloads({ onDone, only, ...options }: BundleOptions & { only?: Item['id']; onDone?: () => void }) {
  const items = useBundle(options);
  const [changed, setSkipped] = useState<ReadonlySet<string> | null>(null);
  const [refused, setRefused] = useState(false);
  // Followed here as well as in the rows, so that the button goes while its downloads run.
  useDownload('');
  const skipped = changed ?? new Set(only && items.some((item) => item.id === only) ? items.filter((item) => item.id !== only).map((item) => item.id) : []);
  const open = items.filter((item) => canDownload(item) && !isDownloading(itemKey(item)));
  const wanted = open.filter((item) => !skipped.has(item.id));
  const total = wanted.reduce((sum, item) => sum + (item.mb ?? 0), 0);
  const choose = (id: string, on: boolean) => setSkipped(new Set(on ? [...skipped].filter((one) => one !== id) : [...skipped, id]));

  const download = () => {
    setRefused(false);
    void downloadAll(wanted).then((started) => {
      if (started) onDone?.();
      else setRefused(true);
    });
  };

  return (
    <>
      <ItemList items={items} skipped={skipped} choose={open.length > 1 ? choose : undefined} />
      {open.length > 0 && (
        <div class="row">
          <button class="button primary" type="button" disabled={wanted.length === 0} onClick={download}>
            Download{total >= 1 ? ` (${megabytes(total)})` : ''}
          </button>
        </div>
      )}
      {refused && <p class="error">Your browser didn’t allow all of it. Press Download again and choose Allow.</p>}
    </>
  );
}
