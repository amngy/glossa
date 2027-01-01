import { invoke } from '@tauri-apps/api/core';
import type { Settings } from '@/lib/settings';
import { qualityOf, type Quality } from '@/lib/setup';

/** What the app's setup knows about this PC and suggests for it. */

/** From src-tauri/src/speech/setup.rs. 0 and null: not known. */
export interface Pc {
  /** Processor threads. */
  cores: number;
  memoryBytes: number;
  /** The graphics card with the most memory of its own. */
  card: { name: string; memoryBytes: number } | null;
}

/** Read and used on this PC only; never stored or sent. */
export const checkPc = () => invoke<Pc>('pc_check');

const GIB = 1024 ** 3;
/** Windows reports a little less than the size on the box, so "6 GB" and "16 GB" are asked for generously. */
const ROOMY_CARD = 5.5 * GIB;
const ROOMY_MEMORY = 12 * GIB;
const LITTLE_MEMORY = 7 * GIB;

export interface Suggestion {
  /** Translate and explain with Gemma. */
  gemma: boolean;
  /** Check each sentence a second time. */
  second: boolean;
  /** Gemma wouldn't fit. */
  littleMemory: boolean;
}

/**
 * A card with 6 GB or more takes Gemma (about 3 GB of it) beside speech recognition. These limits aren't measured
 * on other PCs than one with 8 GB; Gemma also times itself after the download and leaves live lines alone if slow.
 */
export function suggest({ memoryBytes, card }: Pc): Suggestion {
  const roomyCard = (card?.memoryBytes ?? 0) >= ROOMY_CARD;
  const littleMemory = memoryBytes > 0 && memoryBytes < LITTLE_MEMORY;
  return { gemma: roomyCard && (!memoryBytes || memoryBytes >= ROOMY_MEMORY), second: roomyCard && !littleMemory, littleMemory };
}

const gigabytesOf = (bytes: number) => Math.round(bytes / GIB);

export function describePc({ cores, memoryBytes, card }: Pc): string {
  return [
    // Graphics built into the processor have next to no memory of their own. No card at all: it couldn't be read.
    card && (card.memoryBytes >= GIB ? `${card.name} with ${gigabytesOf(card.memoryBytes)} GB` : 'no graphics card with its own memory'),
    memoryBytes && `${gigabytesOf(memoryBytes)} GB of memory`,
    cores && `${cores} processor threads`,
  ]
    .filter(Boolean)
    .join(', ');
}

/** As `qualityOf`, with the app's own Gemma counting as "Free and private": it runs on this PC. */
export function appQuality(settings: Settings): Quality {
  const quality = qualityOf(settings);
  return settings.ai.provider === 'on-device' && quality === 'own' && (settings.translator === 'ai' || settings.translator === 'browser') ? 'private' : quality;
}

export const usesGemma = ({ translator, ai }: Settings): boolean => translator === 'ai' && ai.provider === 'on-device';

/** What's stored for "Free and private" with or without Gemma. Other choices stay as they are. */
export function withGemma(settings: Settings, gemma: boolean): Pick<Settings, 'translator' | 'ai'> {
  const { translator, ai } = settings;
  if (appQuality(settings) !== 'private') return { translator, ai };
  if (gemma) return { translator: 'ai', ai: { ...ai, provider: 'on-device' } };
  return { translator: 'browser', ai: ai.provider === 'on-device' ? { ...ai, provider: 'none' } : ai };
}

/**
 * What the setup stores for its answers. Gemma is taken out only when its box was unticked: left alone, what's set
 * stays, such as Gemma that only explains, or Gemma that couldn't be asked about just now.
 */
export function choiceToStore(draft: Settings, before: Settings, gemmaOn: boolean, unticked: boolean): Pick<Settings, 'translator' | 'ai'> {
  if (gemmaOn || (unticked && (usesGemma(draft) || usesGemma(before)))) return withGemma(draft, gemmaOn);
  return { translator: draft.translator, ai: draft.ai };
}

/** What Parakeet knows (src-tauri/src/speech/parakeet.rs). */
const SECOND_MODEL_LANGUAGES = 'bg cs da de el en es et fi fr hr hu it lt lv mt nl pl pt ro ru sk sl sv uk'.split(' ');

/** The model that checks each sentence again, for this language. */
export function secondPart(language: string): 'japanese' | 'second' | null {
  const base = language.split('-')[0]!;
  if (base === 'ja') return 'japanese';
  return !language || SECOND_MODEL_LANGUAGES.includes(base) ? 'second' : null;
}
