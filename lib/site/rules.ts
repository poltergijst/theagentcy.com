export type SiteFile = { path: string; content: string };

const MAX_FILES = 25;
const MAX_FILE_LENGTH = 60_000;

const EDITABLE = /^(app\/page\.tsx|app\/theme\.css|site\.json|components\/[A-Za-z][A-Za-z0-9-]*\.tsx)$/;
// Only import and export statements, so that page text such as: from "Utrecht" is fine.
const IMPORTS = /(?:^|;)\s*(?:import|export)\b[\w*{}\s,$]*?['"]([^'"]+)['"]/gm;
const ALLOWED_IMPORT = /^(react|next\/link|next\/image|@\/site\.json|@\/components\/[A-Za-z][A-Za-z0-9-]*|\.\/[A-Za-z][A-Za-z0-9-]*)$/;

// A landing page is static, so none of this belongs in one.
const FORBIDDEN_CODE: [RegExp, string][] = [
  [/\brequire\s*\(|\bimport\s*\(/, 'require() or a dynamic import'],
  [/['"]use server['"]/, 'server code'],
  [/\bprocess\s*(\.|\?\.|\[)\s*\w|\bglobalThis\b/, 'process or globalThis'],
  [/\beval\s*\(|\bnew\s+Function\b/, 'eval or new Function'],
  [/\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bsendBeacon\b|\bEventSource\b/, 'a network request'],
  [/dangerouslySetInnerHTML|\binnerHTML\b|\bdocument\s*\.\s*write\b/, 'raw HTML'],
  [/<\s*(script|iframe|object|embed|form|link|base|meta)\b/, 'a script, embed, form or head tag'],
  [/\bsrc(Set)?\s*=\s*\{?\s*['"`]\s*(https?:)?\/\//i, 'an image or file from another website'],
  [/['"`]\s*javascript\s*:/i, 'a javascript: link'],
  [/\b(localStorage|sessionStorage|document\s*\.\s*cookie)\b/, 'browser storage'],
];

function checkFile({ path, content }: SiteFile): string[] {
  if (!EDITABLE.test(path)) {
    return [`${path}: you may not write this file. Allowed: app/page.tsx, app/theme.css, site.json and components/Name.tsx.`];
  }
  if (content.length > MAX_FILE_LENGTH) return [`${path}: the file is too long.`];

  if (path === 'site.json') {
    try {
      const site = JSON.parse(content);
      const ok =
        Object.keys(site).sort().join() === 'description,lang,title' &&
        Object.values(site).every((v) => typeof v === 'string' && v.trim()) &&
        /^[a-z]{2}(-[A-Z]{2})?$/.test(site.lang);
      return ok ? [] : ['site.json: use exactly title, description and lang (such as "en"), all as text.'];
    } catch {
      return ['site.json: this is not valid JSON.'];
    }
  }

  if (path.endsWith('.css')) {
    return /@import|@plugin|@config|@source|url\s*\(|expression\s*\(/i.test(content)
      ? [`${path}: imports, plugins and url() are not allowed.`]
      : [];
  }

  const problems = FORBIDDEN_CODE.filter(([pattern]) => pattern.test(content)).map(
    ([, name]) => `${path}: ${name} is not allowed.`
  );
  for (const match of content.matchAll(IMPORTS)) {
    const source = match[1];
    const relative = source.startsWith('./') && !path.startsWith('components/');
    if (relative || !ALLOWED_IMPORT.test(source)) problems.push(`${path}: the import "${source}" is not allowed. You can't add packages.`);
  }
  return problems;
}

/** Reads the files an agent returned. Throws when the answer has the wrong shape. */
export function readFiles(value: unknown): SiteFile[] {
  const valid =
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((f) => typeof f?.path === 'string' && typeof f.content === 'string');
  if (!valid) throw new Error('The developer returned no usable files.');
  return value.map(({ path, content }) => ({ path, content }));
}

/** Checks a change against the current files. Returns every problem, so the agent can fix them in one go. */
export function checkChange(changed: SiteFile[], current: SiteFile[]): string[] {
  const problems = changed.flatMap(checkFile);
  const all = new Map([...current, ...changed].map((f) => [f.path, f.content]));
  if (all.size > MAX_FILES) problems.push(`The site has ${all.size} files. The maximum is ${MAX_FILES}.`);

  // A missing component would only show up as a failed build.
  for (const [path, content] of all) {
    if (!path.endsWith('.tsx')) continue;
    for (const match of content.matchAll(IMPORTS)) {
      const name = match[1].match(/^(?:@\/components|\.)\/([A-Za-z][A-Za-z0-9-]*)$/)?.[1];
      if (name && !all.has(`components/${name}.tsx`)) problems.push(`${path}: components/${name}.tsx does not exist.`);
    }
  }
  return [...new Set(problems)];
}
