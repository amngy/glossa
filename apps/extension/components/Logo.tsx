/** The mark: a capital gamma, for γλῶσσα, and two dots that read as a colon ("word: meaning"). Same drawing as assets/icon.svg. */
export function Logo({ size }: { size: number }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} aria-hidden="true">
      <rect width="64" height="64" rx="5" fill="#1746b0" />
      <path d="M15 51c1.6-3 2-6 2-10V23c0-4-.4-7-2-10h32c-1 3.4-1 7 0 11-3-3-6-3.6-10-3.6H25.4V41c0 4 .4 7 2 10z" fill="#fff" />
      <circle cx="42" cy="35" r="3.8" fill="#ff8d78" />
      <circle cx="42" cy="47" r="3.8" fill="#ff8d78" />
    </svg>
  );
}

/** The top of the settings pages. */
export function PageHeader() {
  return (
    <header class="page-header">
      <Logo size={60} />
      <div>
        <h1>Glossa</h1>
        <p>
          <span lang="grc">γλῶσσα</span>: tongue, language, a word that needs explaining
        </p>
      </div>
    </header>
  );
}
