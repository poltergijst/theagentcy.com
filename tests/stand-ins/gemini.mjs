import { controls, once, state } from './state.mjs';

const json = JSON.stringify;

const PAGE = `<main>
  <h1 class="x">Fresh bread</h1>
  <p>A simple process. You get bread from "Utrecht" &amp; more.<br></p>
  <svg viewBox="0 0 1 1" aria-hidden="true"><path d="M0 0"/></svg>
  <a href="mailto:hi@example.com">Contact</a>
</main>
`;

/** A client steers the sales agent with words such as "approve", "withshop" and "FACT{...}FACT". */
function salesAgent(prompt) {
  const sheet = (scope) => `<SCOPE_UPDATE>${json(scope)}</SCOPE_UPDATE>`;
  if (/CLIENT: approve/.test(prompt)) {
    const facts = ['hi@example.com'];
    if (/neverpass/.test(prompt)) facts.push('NEVERPASS');
    if (/deadlink/.test(prompt) && !/leaveout/.test(prompt)) facts.push('Book at www.client.site/boeken/.');
    if (/FACT\{/.test(prompt)) facts.push(prompt.match(/FACT\{([^]*?)\}FACT/)[1]);
    if (/insidelink/.test(prompt)) facts.push('http://inside.site/latest');
    return `Here is your quote.\n${sheet({
      ready_to_quote: true,
      service_track: /wantsaas/.test(prompt) ? 'saas_mvp' : 'landing_page',
      audience: 'Neighbours',
      goal: 'Visit the shop',
      project_title: 'Bakery',
      deliverables: /withshop/.test(prompt) ? ['page', 'web shop'] : ['page'],
      facts,
      language: /nolanguage/.test(prompt) ? 'the usual one' : 'en',
      // The app must ignore these: the price, and text that the client never sees.
      price_cents: 100,
      summary: 'HIDDENMARK',
      note: 'HIDDENMARK',
    })}`;
  }
  if (/CLIENT: baddraft/.test(prompt)) return 'Hm.\n<SCOPE_UPDATE>{oops</SCOPE_UPDATE>';
  return `Who is the audience?\n${sheet({
    ready_to_quote: false,
    service_track: 'landing_page',
    project_title: 'Landing page for weekend pottery classes',
    audience: 'Beginners in Utrecht',
    goal: 'Book a class',
    deliverables: [],
  })}`;
}

/** The first build breaks the rules, unless the prompt asks for a fix or for changes. */
function developer(prompt) {
  const obeys = prompt.includes('FIX THIS') || prompt.includes('NEVERPASS') || prompt.includes('\n\nCLIENT CHANGES:');
  return json({
    files: obeys
      ? [
          { path: 'page.html', content: PAGE },
          { path: 'style.css', content: 'body { background: #fffaf0; }\n' },
          { path: 'site.json', content: json({ title: 'Bakery "Utrecht"', description: 'Bread', lang: 'en' }) },
        ]
      : [
          { path: 'app/page.tsx', content: 'x' },
          { path: 'page.html', content: '<main><h1>x</h1><script>1</script></main>' },
        ],
  });
}

const count = (text) => state.prompts.filter((p) => p.includes(text)).length;

function reply(prompt) {
  if (prompt === 'Answer with the word ok.') return 'ok';
  if (prompt.includes('Senior Account Executive')) return salesAgent(prompt);
  if (prompt.includes('planning a landing page')) {
    // The first plan has a section with too little to tell.
    const section = (name, ...facts) => ({ name, purpose: 'x', facts });
    const middle = prompt.includes('FIX THIS') ? section('Visit us', 'Utrecht', 'Saturday') : section('Almost empty', 'Utrecht');
    return json({ sections: [section('Hero'), middle, section('Contact')], marker: 'PLANMARK' });
  }
  if (prompt.includes('writing a landing page')) {
    return json({ title: 'Bakery', description: 'Bread', lang: 'en', sections: [{ name: 'Hero', heading: 'Fresh bread', body: 'COPYMARK' }] });
  }
  if (prompt.includes('You are the Editor')) {
    return json({ passed: true, invented_facts: count('writing a landing') === 1 ? ['500 happy customers'] : [], feedback: 'ok' });
  }
  if (prompt.includes('building a landing page')) return developer(prompt);
  if (prompt.includes('is about to order')) {
    const items = prompt.split('ITEMS:\n')[1].split('\n');
    return json({ fits: items.map((item, i) => (/shop/.test(item) ? 0 : i + 1)).filter(Boolean) });
  }
  if (prompt.includes('checking a finished landing page')) {
    const present = !prompt.includes('NEVERPASS') && count('checking a finished') > 1;
    return json({ passed: true, language: 'en', deliverables: [{ number: 1, present }], invented_facts: [], feedback: 'fine' });
  }
  if (prompt.includes('asks for changes')) {
    const request = prompt.split('CLIENT REQUEST:')[1];
    if (/garbage/.test(request)) return json({ changes: [] });
    return json({
      changes: request.trim().split('\n').map((text) => ({
        text,
        fits: !/shop/.test(text),
        reason: /shop/.test(text) ? 'A web shop is not on the job sheet.' : '',
      })),
    });
  }
  return null;
}

let wasDown = false;

export function gemini(body, send, path) {
  if (controls.busyModel && !path.includes('flash-lite')) {
    controls.busyModel--;
    return send(503, { error: { code: 503, message: 'high demand', status: 'UNAVAILABLE' } });
  }
  if (controls.backupDown && path.includes('flash-lite')) {
    return send(503, { error: { code: 503, message: 'high demand', status: 'UNAVAILABLE' } });
  }
  const prompt = JSON.parse(body).contents[0].parts[0].text;
  const sales = prompt.includes('Senior Account Executive');
  if (sales && /CLIENT: aidown[^]*$/.test(prompt) && !/CLIENT: approve/.test(prompt) && !wasDown) {
    wasDown = true;
    return send(400, { error: { code: 400, message: 'down' } });
  }
  if (!sales && /landing page\.|You are the Editor/.test(prompt.slice(0, 400))) state.prompts.push(prompt);

  const text = reply(prompt);
  if (text === null) return send(400, { error: { code: 400, message: `No stand-in for this agent: ${prompt.trim().slice(0, 80)}` } });

  let wait = 0;
  if (sales && controls.slowChat) wait = once('slowChat');
  if (prompt.includes('building a landing page') && once('slowBuild')) {
    state.slowBuilds++;
    wait = 4000;
  }
  setTimeout(() => send(200, { candidates: [{ content: { role: 'model', parts: [{ text }] } }] }), wait);
}
