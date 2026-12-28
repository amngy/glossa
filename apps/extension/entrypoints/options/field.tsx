import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';

export function Field({ label, hint, children }: { label: string; hint?: ComponentChildren; children: ComponentChildren }) {
  return (
    <label class="field">
      <span class="field-label">{label}</span>
      {children}
      {hint && <span class="muted field-hint">{hint}</span>}
    </label>
  );
}

export function Section({ title, intro, children }: { title: string; intro?: ComponentChildren; children: ComponentChildren }) {
  return (
    <section class="section">
      <h2>{title}</h2>
      {intro && <p class="muted section-intro">{intro}</p>}
      {children}
    </section>
  );
}

export function Switch({ label, hint, checked, onChange }: { label: string; hint?: ComponentChildren; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label class="switch">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.currentTarget.checked)} />
      <span>
        {label}
        {hint && <span class="muted small block">{hint}</span>}
      </span>
    </label>
  );
}

/** A few options next to each other, for choices with short names. */
export function Segments<T extends string | number>({
  label,
  name,
  value,
  options,
  onChange,
}: {
  label: string;
  name: string;
  value: T;
  options: readonly (readonly [value: T, label: string])[];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset class="segments">
      <legend class="field-label">{label}</legend>
      <div class="segments-row">
        {options.map(([option, text]) => (
          <label key={option}>
            <input type="radio" name={name} checked={option === value} onChange={() => onChange(option)} />
            <span>{text}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Settings few people need. Open from the start if one of them has been changed, so nothing in use is hidden. */
export function More({ label = 'More options', about, used, children }: { label?: string; about?: string; used: boolean; children: ComponentChildren }) {
  const [open] = useState(used);
  return (
    <details class="more" open={open}>
      <summary>
        {label}
        {about && <span class="muted more-about">{about}</span>}
      </summary>
      <div class="more-body">{children}</div>
    </details>
  );
}

/** One of a few ways to do something, with its setup under it once chosen. */
export function Choice({
  name,
  checked,
  onSelect,
  title,
  description,
  children,
}: {
  name: string;
  checked: boolean;
  onSelect: () => void;
  title: string;
  description: ComponentChildren;
  children?: ComponentChildren;
}) {
  return (
    <div class={`choice${checked ? ' choice-selected' : ''}`}>
      <label class="choice-head">
        <input type="radio" name={name} checked={checked} onChange={onSelect} />
        <span>
          <strong>{title}</strong>
          <span class="muted choice-description">{description}</span>
        </span>
      </label>
      {checked && children && <div class="choice-body">{children}</div>}
    </div>
  );
}
