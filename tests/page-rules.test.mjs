// What the developer agent may and may not write. This needs no running app.
import { check } from './support/client.mjs';
import { checkChange } from '../lib/site/rules.ts';

const all = (x, css = 'a{}') => checkChange([{ path: 'page.html', content: x }, { path: 'style.css', content: css }, { path: 'site.json', content: '{"title":"a","description":"b","lang":"nl"}' }], []);
const P = x => all('<main><h1>a</h1>' + x + '</main>');
for (const x of ['<script>1</script>', '<img src="x">', '<form action="x"></form>', '<iframe src="https://a.b"></iframe>', '<input type="password">', '<p onclick="x">a</p>', '<p style="color:red">a</p>', '<a href="javascript:alert(1)">a</a>', '<a href=" javascript:alert(1)">a</a>', '<a href="&#106;avascript:x">a</a>', '<a href="//a.b">a</a>', '<!-- x -->', '<p', '<p class=\'a\'>x</p>', '<p class=a>x</p>', 'a < b', '<p>x', '</main>', '<div/>', '<svg><use href="#a"/></svg>', '<svg><foreignObject></foreignObject></svg>', '<h1>b</h1>', '<p title="a>b">x</p>', '<P>x</P>', '<base href="https://a.b">', '<style>a{}</style>', '<svg><animate/></svg>'])
  check('refuses ' + x, P(x).length > 0);
for (const x of ['<p>We keep it a simple process. You get one contact. JavaScript: fetch("x") globalThis</p>', '<a\n class="b"\n href="https://x.y/?a=1&amp;b=2">a</a>', '<details open><summary>Q</summary><p>A &lt; B</p></details>', '<svg viewBox="0 0 2 2"><g><circle cx="1" cy="1" r="1"/></g></svg><hr><br/>'])
  check('allows ' + x.slice(0, 50), P(x).length === 0, P(x));
for (const x of ['@import "x"', 'a{background:url(x)}', 'a{background:image-set("x" 1x)}', '</style>'])
  check('refuses css ' + x, all('<main><h1>a</h1></main>', x).length > 0);
