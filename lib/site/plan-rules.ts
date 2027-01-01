const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * Sections between the opening and the closing with too little to tell.
 * Only different facts count, and only when most of their words are on the job sheet,
 * so that a planner can't fill a section by repeating or inventing something.
 */
export function thinSections(sections: unknown, scope: Record<string, unknown>): string[] {
  const sheet = new Set(words(JSON.stringify([scope.facts, scope.deliverables, scope.audience, scope.goal, scope.project_title])));
  const used = new Set<string>();
  const thin: string[] = [];
  for (const section of (Array.isArray(sections) ? sections : []).slice(1, -1)) {
    let count = 0;
    for (const fact of Array.isArray(section?.facts) ? section.facts : []) {
      const parts = typeof fact === 'string' ? [...new Set(words(fact))].sort() : [];
      const key = parts.join(' ');
      if (!key || used.has(key) || parts.filter((word) => sheet.has(word)).length * 2 < parts.length) continue;
      used.add(key);
      count += 1;
    }
    if (count < 2) thin.push(String(section?.name));
  }
  return thin;
}

const code = (value: unknown) => (typeof value === 'string' ? value.trim().toLowerCase().slice(0, 2) : '');

/** Empty when the page is in the right language. `found` is the language that the checking agent read in the text. */
export function languageProblem({ agreed, marked, found }: { agreed: unknown; marked: unknown; found: unknown }): string {
  if (code(agreed) && code(marked) !== code(agreed)) {
    return `The page has to be in the language "${code(agreed)}", but site.json says "${code(marked)}". Write all text in "${code(agreed)}".`;
  }
  return code(found) && code(found) !== code(marked) ? `site.json says "${code(marked)}", but the text is in "${code(found)}".` : '';
}
