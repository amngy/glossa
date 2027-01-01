import './language-picker.css';
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { findLanguages, getRecentLanguages, languageOptions, likelyLanguages, rememberLanguages, type LanguageOption } from '@/lib/languages';

const DETECT: LanguageOption = { code: '', label: 'Detect automatically' };

/**
 * A language field you can type in: it lists the likely languages first, then all of them. Follows the
 * ARIA combobox pattern: the focus stays in the field, and `aria-activedescendant` names the marked option.
 * https://www.w3.org/WAI/ARIA/apg/patterns/combobox/
 */
export function LanguagePicker({ label, value, onPick, detect = false }: {
  /** For screen readers. */
  label: string;
  value: string;
  onPick: (code: string) => void;
  /** Offers to find the language by listening, whose code is empty. */
  detect?: boolean;
}) {
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  /** What was typed, or null while the list is closed. */
  const [query, setQuery] = useState<string | null>(null);
  const [marked, setMarked] = useState(0);
  const [recent, setRecent] = useState<string[]>([]);
  const open = query !== null;

  const options = [...(detect ? [DETECT] : []), ...languageOptions(value || undefined)];
  const byCode = new Map(options.map((option) => [option.code, option]));
  const likely = query ? [] : [...(detect ? [''] : []), ...likelyLanguages(value, recent)].flatMap((code) => byCode.get(code) ?? []);
  const groups = query
    ? [{ name: 'Languages found', options: findLanguages(options, query) }]
    : [
        { name: 'Suggested', options: likely },
        { name: 'All languages', options: options.filter((option) => !likely.includes(option)) },
      ];
  const shown = groups.flatMap((group) => group.options);

  useEffect(() => {
    if (open) list.current?.querySelector('[data-marked]')?.scrollIntoView({ block: 'nearest' });
  }, [open, marked, query]);

  const show = () => {
    if (open) return;
    setQuery('');
    setMarked(0);
    void getRecentLanguages().then(setRecent);
  };
  const close = () => setQuery(null);
  const pick = (option: LanguageOption | undefined) => {
    close();
    if (!option || option.code === value) return;
    // The one given up is likely to be wanted back.
    void rememberLanguages(option.code, value);
    onPick(option.code);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing) return;
    const move = { ArrowDown: 1, ArrowUp: -1, PageDown: 7, PageUp: -7 }[event.key];
    if (move) {
      if (!open) show();
      else setMarked(Math.max(0, Math.min(shown.length - 1, marked + move)));
    } else if (event.key === 'Enter' && open) pick(shown[marked]);
    else if (event.key === 'Enter') show();
    else if (event.key === 'Escape' && open) close();
    else return;
    // Escape would also close the popup.
    event.preventDefault();
    event.stopPropagation();
  };

  const optionId = (option: LanguageOption) => `${id}-${option.code || 'detect'}`;
  return (
    <div class="language-picker">
      <input
        type="text"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={open && shown[marked] ? optionId(shown[marked]) : undefined}
        autocomplete="off"
        spellcheck={false}
        placeholder={open ? 'Type to search' : 'Choose a language'}
        value={query ?? byCode.get(value)?.label ?? ''}
        onFocus={(event) => event.currentTarget.select()}
        onClick={show}
        onInput={(event) => {
          setQuery(event.currentTarget.value);
          setMarked(0);
        }}
        onKeyDown={onKeyDown}
        onBlur={close}
      />
      {open && (
        <div
          class="language-list"
          ref={list}
          id={`${id}-list`}
          role="listbox"
          aria-label={label}
          // Keeps the focus in the field, also when the scroll bar is dragged.
          onMouseDown={(event) => event.preventDefault()}
        >
          {groups.map(
            (group) =>
              group.options.length > 0 && (
                <div key={group.name} role="group" aria-label={group.name}>
                  {!query && (
                    <div class="language-group" aria-hidden="true">
                      {group.name}
                    </div>
                  )}
                  {group.options.map((option) => (
                    <div
                      key={option.code}
                      id={optionId(option)}
                      class="language-option"
                      role="option"
                      aria-selected={option.code === value}
                      data-marked={option === shown[marked] ? '' : undefined}
                      onClick={(event) => {
                        // The label around the field would click the field, which opens the list again.
                        event.preventDefault();
                        event.stopPropagation();
                        pick(option);
                      }}
                    >
                      {option.label}
                    </div>
                  ))}
                </div>
              ),
          )}
        </div>
      )}
      <span class="language-count" role="status">
        {query && (shown.length === 0 ? `No language matches “${query}”.` : `${shown.length} ${shown.length === 1 ? 'language' : 'languages'}`)}
      </span>
    </div>
  );
}
