import type { SiteFile } from '@/lib/site/rules';

// Agents write these three files. Everything else on a client site comes from here.
export const STARTER_FILES: SiteFile[] = [
  { path: 'page.html', content: '<main>\n  <h1>New site</h1>\n</main>\n' },
  { path: 'style.css', content: 'body {\n  background: #ffffff;\n  color: #171717;\n}\n' },
  { path: 'site.json', content: JSON.stringify({ title: 'New site', description: 'New site', lang: 'en' }, null, 2) },
];

const BASE_CSS = `*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; scroll-behavior: smooth; }
body { margin: 0; font-family: system-ui, sans-serif; line-height: 1.5; overflow-wrap: break-word; }
h1, h2, h3, p, ul, ol, dl, dd, figure, blockquote { margin: 0; }
svg { max-width: 100%; }
@media (prefers-reduced-motion: reduce) {
  html { scroll-behavior: auto; }
  *, *::before, *::after { animation: none !important; transition: none !important; }
}
`;

// A client page has no scripts, forms or outside files. The browser enforces that,
// also if agent-written code ever gets past our own rules.
const POLICY = "default-src 'none'; style-src 'self'; base-uri 'none'; form-action 'none'";

const escape = (text: string) =>
  text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** The finished site, ready to publish. A preview asks search engines to stay away. */
export function renderSite(source: SiteFile[], { preview }: { preview: boolean }): SiteFile[] {
  const files = Object.fromEntries([...STARTER_FILES, ...source].map((f) => [f.path, f.content]));
  const site: { title: string; description: string; lang: string } = JSON.parse(files['site.json']);
  const html = `<!doctype html>
<html lang="${escape(site.lang)}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${POLICY}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(site.title)}</title>
<meta name="description" content="${escape(site.description)}">
${preview ? '<meta name="robots" content="noindex">\n' : ''}<link rel="stylesheet" href="/base.css">
<link rel="stylesheet" href="/style.css">
</head>
<body>
${files['page.html']}
</body>
</html>
`;
  return [
    { path: 'index.html', content: html },
    { path: 'base.css', content: BASE_CSS },
    { path: 'style.css', content: files['style.css'] },
    {
      path: '_headers',
      content: `/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n${preview ? '  X-Robots-Tag: noindex\n' : ''}`,
    },
  ];
}
