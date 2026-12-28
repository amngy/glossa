import { baseLanguage, languageName } from '../text/language';
import type { ExplainRequest, GlossRequest, LinesRequest, SubtitleContext, TranslationRequest } from './types';

export const TUTOR_SYSTEM_PROMPT = `You are a language tutor built into a subtitle reader. A learner watching a video tapped a word or a subtitle line and wants a quick explanation.

Write for someone glancing at a paused video: short and concrete, with no preamble or sign-off. Use plain text without Markdown headings or bold; short lines and "• " bullets are fine. Stay under 90 words.`;

/** The tutor prompt for answers in `explainIn`. Small models follow the language best when it's set here too. */
export function tutorSystemPrompt(explainIn: string): string {
  return `${TUTOR_SYSTEM_PROMPT}\n\nAlways write your answer in ${languageName(explainIn)}, whatever language the video is in.`;
}

/**
 * "Answer in <language>", written in that language. Small models tend to answer in English when told
 * in English to use another language, but follow the request when it's in the language itself.
 */
const ANSWER_IN: Record<string, string> = {
  ar: 'أجب باللغة العربية.',
  cs: 'Odpověz česky.',
  da: 'Svar på dansk.',
  de: 'Antworte auf Deutsch.',
  el: 'Απάντησε στα ελληνικά.',
  es: 'Responde en español.',
  fi: 'Vastaa suomeksi.',
  fr: 'Réponds en français.',
  he: 'ענה בעברית.',
  hi: 'हिंदी में उत्तर दें।',
  hu: 'Válaszolj magyarul.',
  id: 'Jawab dalam bahasa Indonesia.',
  it: 'Rispondi in italiano.',
  ja: '日本語で答えてください。',
  ko: '한국어로 답하세요.',
  nb: 'Svar på norsk.',
  nl: 'Antwoord in het Nederlands.',
  no: 'Svar på norsk.',
  pl: 'Odpowiedz po polsku.',
  pt: 'Responda em português.',
  ro: 'Răspunde în limba română.',
  ru: 'Отвечай по-русски.',
  sv: 'Svara på svenska.',
  th: 'ตอบเป็นภาษาไทย',
  tr: 'Türkçe cevap ver.',
  uk: 'Відповідай українською.',
  vi: 'Trả lời bằng tiếng Việt.',
  zh: '请用中文回答。',
};

/** Asks for the answer in `lang`, in English and, when known, in that language too. */
function answerIn(lang: string, what = 'explanation'): string {
  const instruction = `Write the ${what} in ${languageName(lang)}.`;
  const native = ANSWER_IN[baseLanguage(lang)];
  return native ? `${instruction} ${native}` : instruction;
}

export const TRANSLATOR_SYSTEM_PROMPT = `You are a professional subtitle translator. Translate the way a native speaker would say it in this scene: natural and idiomatic, never word for word.
- Keep the meaning, tone and register (casual, polite, rude, childish).
- Translate set phrases, greetings, idioms and sound words by what they mean in the situation, not literally.
- Japanese, Korean and Chinese often leave out who does what. Work it out from the nearby lines and add the words the translation needs.
- Use the nearby lines to pick the right meaning of words that have several, and to tell who a title like "sensei" refers to.
- A line can be just part of a sentence that goes on in the next line. Then translate only that part.
- Keep people's names, written in the target language's script.
Reply with the translation only: no quotes, notes, explanations or alternatives.`;

const GLOSS_SYSTEM_PROMPT = `You help a learner follow speech as it is spoken, the way a simultaneous interpreter works: piece by piece, in the speaker's order, without waiting for the end of the sentence.
You get numbered pieces of a sentence. Gloss each one on its own line, numbered like the input.
- Keep the speaker's order. Never move meaning from one piece to another, even if the result isn't fluent.
- Each gloss is a few words: what that piece means here. Give particles and endings only the meaning they add ("at the station", "to a friend", "met").
- Use the earlier part of the sentence only to pick the right meaning.
- Never name the grammar ("object", "particle"). If a piece adds nothing by itself, give the nearest word.
Reply with the numbered lines only: no notes, no full translation.`;

/** The gloss prompt for glosses in `to`. A small model otherwise takes over words from the English instructions. */
export function glossSystemPrompt(to: string): string {
  if (baseLanguage(to) === 'en') return GLOSS_SYSTEM_PROMPT;
  return GLOSS_SYSTEM_PROMPT.replace(
    'Reply with the numbered lines only',
    `- Every gloss is in ${languageName(to)}, also for a single small word. The examples above are in English only to explain the idea.\n$&`,
  );
}

export function buildGlossPrompt({ chunks, from, to, before }: GlossRequest): string {
  return [
    ...(before ? [`Earlier in the sentence, already glossed: "${before}"`, ''] : []),
    `Gloss these ${languageName(from)} pieces into ${languageName(to)}, in this order:`,
    ...chunks.map((chunk, i) => `${i + 1}. ${chunk}`),
    ...(baseLanguage(to) === 'en' ? [] : [answerIn(to, 'glosses')]),
  ].join('\n');
}

export const DICTIONARY_SYSTEM_PROMPT = `You are a dictionary built into a subtitle reader. A learner tapped a word and wants its dictionary entry.
Reply with one line per common meaning, each written as: part of speech | short definition
- Most words need one line; never more than three. Don't add lines for grammar notes.
- If the word is an inflected form (a conjugated verb, a plural, a case ending), give its base form first: "verb | form of <base form>: <meaning of the base form>". Work out the base form carefully from the word's ending.
- Example for Spanish "dijeron", in English: verb | form of decir: to say
- Keep each definition under 15 words.
- If you don't know the word, reply with "unknown".
No other text, no Markdown.`;

export function buildDictionaryPrompt(word: string, lang: string, definitionLanguage: string): string {
  return [
    `Language: ${languageName(lang)}`,
    `Word: "${word}"`,
    answerIn(definitionLanguage, 'definitions'),
  ].join('\n');
}

function quoted(label: string, lines: readonly string[] | undefined): string[] {
  return lines?.length ? [label, ...lines.map((line) => `"${line}"`)] : [];
}

function hasContext(context: SubtitleContext | undefined): boolean {
  return !!(context?.before.length || context?.after.length);
}

/** The subtitle line, framed by the lines around it when there are any. */
function lineWithContext(sentence: string, context: SubtitleContext | undefined): string[] {
  return [
    ...quoted('Lines before:', context?.before),
    `Subtitle line: "${sentence}"`,
    ...quoted('Lines after:', context?.after),
  ];
}

export function buildExplainPrompt(request: ExplainRequest): string {
  const videoLanguage = languageName(request.lang);
  const explainIn = languageName(request.explainIn);
  const contextNote = hasContext(request.context)
    ? ["The lines before and after are only there so you understand the situation. Don't explain or correct them."]
    : [];

  if (request.kind === 'word') {
    return [
      `Video language: ${videoLanguage}`,
      ...lineWithContext(request.sentence, request.context),
      `Word: "${request.word}" (in the subtitle line)`,
      '',
      `In ${explainIn}, explain:`,
      `• what "${request.word}" means in this line; if it is part of a set phrase or idiom, what the whole phrase means`,
      '• its dictionary form and how this form is made, only if it differs from the word as shown',
      '• one more thing, only if a learner would get the line wrong without it (tone, dialect, false friend)',
      "One short sentence per point, under 45 words in total. Leave out a point that doesn't apply instead of saying so, and don't explain other words or translate the whole line.",
      ...contextNote,
      answerIn(request.explainIn),
    ].join('\n');
  }

  return [
    `Video language: ${videoLanguage}`,
    ...lineWithContext(request.sentence, request.context),
    '',
    // Glossa already shows the line's translation (and a line in the viewer's own language needs none), so don't repeat it.
    baseLanguage(request.lang) === baseLanguage(request.explainIn)
      ? `In ${explainIn}, explain what a learner is most likely to misunderstand in this subtitle line: an idiom, slang, wordplay or tricky grammar. Don't restate or rephrase the whole line.`
      : `The viewer already sees a translation of this line, so don't translate it. In ${explainIn}, explain what a learner is most likely to misunderstand in this subtitle line: an idiom, slang or tricky grammar.`,
    '• One to three points, the most useful first, each one short sentence that starts with the words it explains, quoted from the subtitle line.',
    '• Fewer is better. Skip words that mean what they usually mean, and anything clear from the line itself.',
    '• If nothing in the line is tricky, just say so in a few words.',
    ...contextNote,
    answerIn(request.explainIn),
  ].join('\n');
}

export function buildTranslatePrompt({ text, from, to, sentence, context }: TranslationRequest): string {
  const source = languageName(from);
  const target = languageName(to);
  if (sentence) {
    return [
      ...quoted('Nearby lines, for context:', [...(context?.before ?? []), ...(context?.after ?? [])]),
      `Subtitle line: "${sentence}"`,
      '',
      `Translate the ${source} word "${text}" into ${target}, with the meaning it has in this line and situation.`,
      `If "${text}" is only part of a longer word or set phrase here (a verb stem, one word of an idiom), translate it as part of that phrase.`,
      `Reply with a short ${target} translation of "${text}" only (a word or a few words), not of the whole line.`,
    ].join('\n');
  }
  // The line to translate goes last, after the context, so small models don't translate the context too.
  return [
    ...quoted('Earlier lines, for context only:', context?.before),
    ...quoted('Later lines, for context only:', context?.after),
    ...(hasContext(context) ? [''] : []),
    hasContext(context)
      ? `Translate only this ${source} subtitle line into ${target}, even if its sentence goes on in the later lines:`
      : `Translate this ${source} subtitle line into ${target}:`,
    text,
  ].join('\n');
}

const LINES_RULE = `- You get numbered lines that follow each other. A sentence can go on over several lines: translate it as a whole, then divide it over the same lines.
Reply with one numbered line for each line you get, with its translation only: no quotes, notes, explanations or alternatives.`;

/** Several lines in one request: they are each other's context, and the instructions are sent once instead of with every line. */
export function linesPrompt({ lines, from, to, context }: LinesRequest): { system: string; prompt: string } {
  return {
    system: TRANSLATOR_SYSTEM_PROMPT.replace(/- A line can be just part[^\n]*\n/, '').replace(/Reply with the translation only.*$/s, LINES_RULE),
    prompt: [
      ...quoted('Earlier lines, for context only:', context?.before),
      ...quoted('Later lines, for context only:', context?.after),
      ...(hasContext(context) ? [''] : []),
      `Translate these ${lines.length} ${languageName(from)} subtitle lines into ${languageName(to)}:`,
      ...lines.map((line, i) => `${i + 1}. ${line.replace(/\s+/g, ' ')}`),
    ].join('\n'),
  };
}

/** Whether a model can translate several lines at once. Translation-only models know just their own format. */
export function takesLines(model: string): boolean {
  return !/hy-?mt|translategemma/i.test(model);
}

/**
 * Tencent's HY-MT formats, from its model card. Its context format exists only in Chinese ("translate
 * the text below into <language>; don't translate the text above"); the English wording made HY-MT
 * translate the context lines too.
 */
function buildHyMtPrompt({ text, to, sentence, context }: TranslationRequest): string {
  const nearby = sentence ? [sentence] : [...(context?.before ?? []), ...(context?.after ?? [])];
  return nearby.length
    ? `${nearby.join('\n')}\n参考上面的信息，把下面的文本翻译成${languageName(to, 'zh')}，注意不需要翻译上文，也不要额外解释：\n${text}`
    : `Translate the following segment into ${languageName(to)}, without additional explanation.\n\n${text}`;
}

/** Hy-MT 2 and 3 have an English format with context, also from the model card. */
function buildHyMt2Prompt({ text, to, sentence, context }: TranslationRequest): string {
  const target = languageName(to);
  const nearby = sentence ? [sentence] : [...(context?.before ?? []), ...(context?.after ?? [])];
  return nearby.length
    ? `[Background Information]\n${nearby.join('\n')}\n\nPlease translate the following text into ${target}, taking the provided background information into consideration.\n\n[Source Text]\n${text}`
    : `Translate the following text into ${target}. Note that you should **only output the translated result without any additional explanation**:\n\n${text}`;
}

/**
 * The system and user prompt for a translation by `model`. Dedicated translation models follow only
 * the format they were trained on, without a system prompt.
 */
export function translationPrompt(model: string, request: TranslationRequest): { system: string; prompt: string } {
  if (/hy-?mt-?[23]/i.test(model)) return { system: '', prompt: buildHyMt2Prompt(request) };
  if (/hy-?mt/i.test(model)) return { system: '', prompt: buildHyMtPrompt(request) };
  return { system: TRANSLATOR_SYSTEM_PROMPT, prompt: buildTranslatePrompt(request) };
}
