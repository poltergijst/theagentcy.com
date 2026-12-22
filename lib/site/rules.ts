export type SiteFile = { path: string; content: string };

const EDITABLE = ['page.html', 'style.css', 'site.json'];
const MAX_FILE_LENGTH = 100_000;

const VOID_TAGS = ['br', 'hr', 'wbr'];
const SVG_TAGS = ['svg', 'g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon', 'title'];
export const ALLOWED_TAGS = [
  'header', 'nav', 'main', 'section', 'article', 'aside', 'footer', 'div', 'span',
  'h1', 'h2', 'h3', 'h4', 'p', 'a', 'strong', 'em', 'small', 'sup', 'sub', 'abbr', 'address', 'time',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'blockquote', 'cite', 'figure', 'figcaption', 'details', 'summary',
  'table', 'caption', 'thead', 'tbody', 'tr', 'th', 'td', ...VOID_TAGS, ...SVG_TAGS,
];
const ALLOWED_ATTRIBUTE =
  /^(class|id|href|target|rel|lang|dir|role|aria-[a-z]+|tabindex|open|datetime|title|scope|colspan|rowspan|start|xmlns|viewBox|width|height|d|x|y|x1|y1|x2|y2|r|rx|ry|cx|cy|points|transform|fill|fill-rule|clip-rule|fill-opacity|stroke|stroke-width|stroke-linecap|stroke-linejoin|stroke-dasharray|stroke-opacity|opacity|focusable|preserveAspectRatio)$/;
const ALLOWED_LINK = /^(#|https?:\/\/|mailto:|tel:)/;

// One complete tag. Anything else that starts with "<" is refused, so nothing is left to guess for a browser.
const TAG = /<(\/?)([a-z][a-z0-9]*)((?:\s+[a-zA-Z][a-zA-Z0-9-]*(?:="[^"<>]*")?)*)\s*(\/?)>/y;
const ATTRIBUTE = /([a-zA-Z][a-zA-Z0-9-]*)(?:="([^"]*)")?/g;

function checkHtml(html: string): string[] {
  const problems: string[] = [];
  const open: string[] = [];
  const count: Record<string, number> = {};

  for (let at = html.indexOf('<'); at !== -1; at = html.indexOf('<', TAG.lastIndex)) {
    TAG.lastIndex = at;
    const match = TAG.exec(html);
    if (!match) {
      problems.push(`page.html: this is not a plain, complete tag: ${html.slice(at, at + 60)}`);
      break;
    }
    const [, closing, name, attributes, selfClosing] = match;
    if (!ALLOWED_TAGS.includes(name)) problems.push(`page.html: the tag <${name}> is not allowed.`);

    if (closing) {
      const expected = open.pop();
      if (expected !== name) {
        problems.push(`page.html: </${name}> closes ${expected ? `<${expected}>` : 'a tag that was never opened'}.`);
        break;
      }
      continue;
    }
    count[name] = (count[name] ?? 0) + 1;

    for (const [, attribute, value = ''] of attributes.matchAll(ATTRIBUTE)) {
      if (!ALLOWED_ATTRIBUTE.test(attribute)) {
        problems.push(`page.html: the attribute ${attribute} on <${name}> is not allowed.`);
      }
      if (attribute === 'href' && !ALLOWED_LINK.test(value)) {
        problems.push(`page.html: the link "${value}" must start with #, https://, http://, mailto: or tel:.`);
      }
    }
    if (VOID_TAGS.includes(name)) continue;
    if (!selfClosing) open.push(name);
    else if (!SVG_TAGS.includes(name)) problems.push(`page.html: <${name}/> needs a separate closing tag.`);
  }

  if (!problems.length && open.length) problems.push(`page.html: <${open.at(-1)}> is never closed.`);
  for (const name of ['main', 'h1']) {
    if (!problems.length && count[name] !== 1) problems.push(`page.html: use exactly one <${name}>, not ${count[name] ?? 0}.`);
  }
  return problems;
}

function checkFile({ path, content }: SiteFile): string[] {
  if (!EDITABLE.includes(path)) {
    return [`${path}: you may not write this file. Allowed: ${EDITABLE.join(', ')}.`];
  }
  if (content.length > MAX_FILE_LENGTH) return [`${path}: the file is too long.`];
  if (path === 'page.html') return checkHtml(content);

  if (path === 'style.css') {
    // A browser reads \75rl( as url(, so the escapes are resolved first.
    const css = content.replace(/\\(?:([0-9a-f]{1,6})\s?|(.))/gi, (_, code, char) =>
      code ? String.fromCodePoint(Math.min(parseInt(code, 16), 0x10ffff)) : char
    );
    return /@import|url\s*\(|image-set\s*\(|expression\s*\(|</i.test(css)
      ? [`${path}: imports, url(), image-set() and "<" are not allowed.`]
      : [];
  }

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
  const written = new Set([...current, ...changed].map((f) => f.path));
  for (const path of EDITABLE) {
    if (!written.has(path)) problems.push(`${path}: this file is missing.`);
  }
  return [...new Set(problems)];
}
