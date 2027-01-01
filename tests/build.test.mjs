// How the first page of an empty system is built. The stand-ins refuse or fail each step once.
import { check, finished, make, readState, untilRows } from './support/client.mjs';
import { renderSite } from '../lib/site/template.ts';

const id = await make();
await untilRows(id, finished);
const d = await readState();
check('the page is finished', d.db.projects[0].status === 'client_review', d.db);
const t = d.db.agency_tasks;
check('retries: plan 1, copy 1, check 1, build count reset', t.map(x => x.retry_count).join() === '1,1,0,1', t.map(x => x.retry_count));
check('an almost empty section goes back to the planner', d.prompts.some(p => p.includes('planning a landing page') && p.includes('Combine them with another section: Almost empty.')));
const b = d.prompts.filter(p => p.includes('building a landing page'));
check('developer sees plan, copy and files', b.every(p => p.includes('PLANMARK') && p.includes('COPYMARK') && p.includes('CURRENT FILES')));
check('refusal explained', b[1].includes('app/page.tsx: you may not write') && b[1].includes('<script> is not allowed') && b[1].includes('style.css: this file is missing'), b[1].slice(-500));
check('third try sees saved files', b[2].includes('Fresh bread') && b[2].includes('Missing deliverable: page'));
const c2 = b.find(p => p.includes('Mobile performance scores 60'));
check('all check problems go to the developer', c2 && ['Accessibility scores 70', 'Contrast too low', '#nope', 'broken (404)', 'not a public web address'].every(x => c2.includes(x)), c2 && c2.slice(-700));
check('preview saved only for the passing version', /^https:\/\/p2--/.test(d.db.projects[0].preview_url), d.db.projects[0]);
check('always a draft, same site used again', d.published.length === 2 && d.published.every(v => v.draft === true) && Object.keys(d.host.sites).length === 1);
const L = d.lastFiles;
check('four files published', Object.keys(L).sort().join() === '_headers,base.css,index.html,style.css', Object.keys(L));
check('page has policy, noindex and safe title', /default-src 'none'/.test(L['index.html']) && /noindex/.test(L['index.html']) && L['index.html'].includes('<title>Bakery &quot;Utrecht&quot;</title>') && /noindex/.test(L._headers), L['index.html']);
check('source and site kept', d.db.site_versions[0].files.source.length === 3 && d.db.site_versions[0].files.site.length === 4);
check('the final version may be found by search engines', !renderSite([], { preview: false }).some((f) => /noindex/.test(f.content)));
