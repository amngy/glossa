const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  lrm: '',
  rlm: '',
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (entity[0] === '#') {
      const code =
        entity[1] === 'x' || entity[1] === 'X'
          ? Number.parseInt(entity.slice(2), 16)
          : Number.parseInt(entity.slice(1), 10);
      return code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    const name = entity.toLowerCase();
    return Object.hasOwn(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name]! : match;
  });
}

/**
 * Replaces every stretch from `open` to the next `close`. One pattern for both would search to the end again for each
 * `open` that is never closed: minutes in a file or page made for that. Both patterns need the `g` flag.
 */
export function cut(text: string, open: RegExp, close: RegExp, instead = ''): string {
  let kept = '';
  let at = 0;
  for (const { index } of text.matchAll(open)) {
    if (index < at) continue;
    close.lastIndex = index;
    if (!close.exec(text)) break;
    kept += text.slice(at, index) + instead;
    at = close.lastIndex;
  }
  return kept + text.slice(at);
}

export function stripTags(text: string): string {
  return cut(text, /</g, />/g);
}

/**
 * Removes sound descriptions such as "[Music]", "[Aplausos]" or a line that is
 * only "(door slams)", and the music-note symbols around sung lyrics. Square
 * brackets are the convention in any language; parentheses are only dropped
 * when they are the whole line, so ordinary asides in speech survive.
 */
function stripSoundCues(line: string): string {
  const withoutBrackets = cut(line, /\[/g, /\]/g, ' ').trim();
  if (/^\([^()]*\)$/.test(withoutBrackets)) return '';
  return withoutBrackets.replace(/[♪♫♬]/g, ' ');
}

/** No subtitle is this long. A page or a file could otherwise make the viewer's paid translator read a book. */
export const LONGEST_CUE = 1000;

/**
 * Normalizes raw cue text: removes markup (VTT voice/class spans, inline
 * timestamps, <i>/<b>) and sound descriptions, decodes entities, and tidies
 * whitespace while keeping intentional line breaks.
 */
export function cleanCueText(raw: string): string {
  return decodeEntities(stripTags(raw))
    .split('\n')
    .map((line) => stripSoundCues(line).replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, LONGEST_CUE);
}
