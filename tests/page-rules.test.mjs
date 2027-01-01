// What the developer agent may and may not write. This needs no running app.
import { check } from './support/client.mjs';
import { languageProblem, thinSections } from '../lib/site/plan-rules.ts';
import { checkChange } from '../lib/site/rules.ts';

const all = (x, css = 'a{}') => checkChange([{ path: 'page.html', content: x }, { path: 'style.css', content: css }, { path: 'site.json', content: '{"title":"a","description":"b","lang":"nl"}' }], []);
const P = x => all('<main><h1>a</h1>' + x + '</main>');
for (const x of ['<script>1</script>', '<img src="x">', '<form action="x"></form>', '<iframe src="https://a.b"></iframe>', '<input type="password">', '<p onclick="x">a</p>', '<p style="color:red">a</p>', '<a href="javascript:alert(1)">a</a>', '<a href=" javascript:alert(1)">a</a>', '<a href="&#106;avascript:x">a</a>', '<a href="//a.b">a</a>', '<!-- x -->', '<p', '<p class=\'a\'>x</p>', '<p class=a>x</p>', 'a < b', '<p>x', '</main>', '<div/>', '<svg><use href="#a"/></svg>', '<svg><foreignObject></foreignObject></svg>', '<h1>b</h1>', '<p title="a>b">x</p>', '<P>x</P>', '<base href="https://a.b">', '<style>a{}</style>', '<svg><animate/></svg>'])
  check('refuses ' + x, P(x).length > 0);
for (const x of ['<p>We keep it a simple process. You get one contact. JavaScript: fetch("x") globalThis</p>', '<a\n class="b"\n href="https://x.y/?a=1&amp;b=2">a</a>', '<details open><summary>Q</summary><p>A &lt; B</p></details>', '<svg viewBox="0 0 2 2"><g><circle cx="1" cy="1" r="1"/></g></svg><hr><br/>'])
  check('allows ' + x.slice(0, 50), P(x).length === 0, P(x));
for (const x of ['@import "x"', 'a{background:url(x)}', 'a{background:image-set("x" 1x)}', '</style>'])
  check('refuses css ' + x, all('<main><h1>a</h1></main>', x).length > 0);

const scope = { facts: ['Saturday 10:00 to 13:00', '65 euros per person', 'At most 8 people'], deliverables: ['page'], audience: 'Beginners', goal: 'Book a class' };
const thin = (...facts) => thinSections([{ name: 'Opening' }, { name: 'Middle', facts }, { name: 'End' }], scope).length > 0;
check('two facts from the sheet are enough', !thin('Saturday from 10:00 to 13:00', '65 euros per person'));
check('one fact is not', thin('65 euros per person'));
check('the same fact twice is not', thin('65 euros per person', 'per person: 65 euros'));
check('facts that are not on the sheet do not count', thin('65 euros per person', 'Award winning teachers since 1987'));
check('facts as one text, or none, do not break it', thinSections([{}, { name: 'a', facts: 'x' }, null, {}], scope).length === 2 && !thinSections(null, scope).length);

const language = (agreed, marked, found) => languageProblem({ agreed, marked, found }) !== '';
check('an English page for a Dutch job is refused', language('nl', 'en', 'en'));
check('a Dutch label on English text is refused', language('nl', 'nl', 'en'));
check('the right language passes, also with a region', !language('en', 'en-GB', 'en') && !language('nl', 'nl', 'nl'));
check('an older job without a language still passes', !language('', 'en', 'en') && !language(undefined, 'nl', undefined));
