import { languageName, pickVoice } from '@glossa/core';

/** Browsers fill in their voice list a moment after startup; wait briefly for it instead of guessing. */
function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  const voices = speechSynthesis.getVoices();
  if (voices.length > 0) return Promise.resolve(voices);
  return new Promise((resolve) => {
    const done = () => {
      speechSynthesis.removeEventListener('voiceschanged', done);
      resolve(speechSynthesis.getVoices());
    };
    speechSynthesis.addEventListener('voiceschanged', done);
    setTimeout(done, 1000);
  });
}

/** Reads `text` aloud with a voice for `lang`. Returns false when this device has none. */
export async function speak(text: string, lang: string): Promise<boolean> {
  if (!('speechSynthesis' in window)) return false;
  const voice = pickVoice(await loadVoices(), lang);
  if (!voice) return false;
  speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.voice = voice;
  utterance.lang = voice.lang;
  utterance.rate = 0.9;
  speechSynthesis.speak(utterance);
  return true;
}

/** Where each system adds a voice. Browsers read the list of voices when they start. */
function whereToAddVoice(language: string): string {
  const system = navigator.userAgent;
  if (/Android/.test(system)) return `in Android’s settings: search for “Text-to-speech”, then install ${language} voice data`;
  if (/Windows/.test(system)) return `in Windows: Settings → Time & language → Speech → Add voices → ${language}. Then restart the browser`;
  if (/Mac/.test(system)) return `on your Mac: System Settings → Accessibility → Spoken Content → System voice → Manage Voices → ${language}. Then restart the browser`;
  return `to your system, for example the package espeak-ng. Then restart the browser`;
}

/** What to do when Listen finds no voice. `pack`: Glossa's offline voice speaks `lang` but isn't installed. */
export function noVoice(lang: string, pack: boolean): { message: string; page?: string } {
  const language = languageName(lang);
  const steps = whereToAddVoice(language);
  return pack
    ? { message: `Your computer has no ${language} voice. Install Glossa’s extra voice, or add one ${steps}.`, page: 'watching' }
    : { message: `Your computer has no ${language} voice. Add one ${steps}.` };
}
