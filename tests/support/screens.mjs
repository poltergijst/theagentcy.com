// Opens every state of the site in Chrome, on a phone and on a computer, and uses it with the keyboard.
// The parts are separate tests, so that they can run at the same time. Set SHOTS_DIR to an existing folder to also save a picture of each state.
import { openBrowser } from './browser.mjs';
import { check, daysAgo, job, markPaid, owner, patch, rows, sleep } from './client.mjs';
import { BRAND_TITLE } from '../../lib/offer.ts';

const CLIENT_PAGE = `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width">
<main><h1>Fresh bread in Utrecht, every morning</h1><p>Sourdough, rye and spelt.</p><a href="#">Order for tomorrow</a></main>`;
const PHONE = [390, 844];
const COMPUTER = [1280, 860];
const PINK = 'rgb(255, 198, 214)';
const REFUND_BUTTON = 'Stop and ask for my deposit back';

const browser = await openBrowser(CLIENT_PAGE);
const { run, size, open, key, type, focus, press, focused } = browser;

// --- What every screen has to pass

const overflow = () => run(() => document.documentElement.scrollWidth - innerWidth);

async function noSidewaysScroll(name, widths, reopen) {
  for (const [width, text] of widths) {
    await size(width, 800);
    await reopen?.();
    await run((px) => (document.documentElement.style.fontSize = `${px}px`), text);
    await sleep(250);
    const over = await overflow();
    check(`${name}: no sideways scroll at ${width} px with text at ${(text / 16) * 100}%`, over <= 0, over);
  }
  await run(() => (document.documentElement.style.fontSize = ''));
}

async function bigTargets(name) {
  const small = await run(() =>
    [...document.querySelectorAll('button, a, input, textarea, summary, select')]
      .filter((e) => e.offsetParent)
      .map((e) => ({ box: (e.closest('label') || e).getBoundingClientRect(), text: e.textContent.trim().slice(0, 20) || e.id }))
      .filter(({ box }) => box.height < 43.5 || box.width < 24)
      .map(({ box, text }) => `${text} ${Math.round(box.width)}x${Math.round(box.height)}`)
  );
  check(`${name}: targets are 44 px high on a phone`, !small.length, small);
}

async function fits(name, path, text) {
  const reopen = () => open(path, text);
  await noSidewaysScroll(name, [[320, 16], [390, 32], [1280, 32]], reopen);
  await size(...PHONE);
  await reopen();
  await bigTargets(name);
}

/** The main panel is pink when the client has to act, has a line when work stands still, and is plain otherwise. */
async function panelColor(name, wanted) {
  const [color, line] = await run(() => {
    const style = getComputedStyle(document.querySelector('main h1').closest('section'));
    return [style.backgroundColor, style.borderTopWidth];
  });
  const passed = {
    act: color === PINK,
    still: color === 'rgb(255, 255, 255)' && line.startsWith('1'),
    plain: color === 'rgba(0, 0, 0, 0)',
  }[wanted];
  check(`${name}: the panel looks right (${wanted})`, passed, [color, line]);
}

/** Opens a state on a phone and on a computer. */
async function look(name, path, text, { panel, act } = {}) {
  for (const [device, dimensions] of [['phone', PHONE], ['computer', COMPUTER]]) {
    await size(...dimensions);
    await open(path, text);
    if (act) {
      await act();
      await sleep(500);
    }
    const [shown, over] = [await run((wanted) => document.body.innerText.includes(wanted), text), await overflow()];
    check(`${name} on a ${device}: shows its text and fits`, shown && over <= 0, [shown, over]);
    await browser.picture(`${name}-${device}`);
  }
  if (panel) await panelColor(name, panel);
}

const paymentList = async (name) =>
  check(
    `${name}: the payment list holds only terms and values`,
    await run(
      () =>
        [...document.querySelectorAll('dl')].every((list) =>
          [...list.children].every(
            (row) => row.tagName === 'DIV' && row.children.length === 2 && [...row.children].every((e) => /^D[TD]$/.test(e.tagName))
          )
        ) && document.body.innerText.includes('Both payments are without VAT')
    )
  );

/** A request from the page itself, so with its cookie. */
const post = (path, body) =>
  run(
    async (to, content) =>
      (await fetch(to, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(content) })).json(),
    path,
    body
  );
const click = (text) => () =>
  run((wanted) => [...document.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(wanted)).click(), text);
async function ownerKey() {
  await run(() => document.querySelector('input[type=password]').focus());
  await type('test-owner');
  await key('Enter');
  await sleep(1500);
}
const change = (id, values) => patch('projects', `id=eq.${id}`, values);

async function fillIn(email) {
  const values = { name: 'Test Bakery', address: 'Street 1, Utrecht, Netherlands', number: 'NL0', email };
  for (const [field, value] of Object.entries(values)) {
    await focus(`accept-${field}`);
    await type(value);
  }
  await run(() => {
    document.querySelector('#accept-agreed').click();
    document.querySelector('#accept-buyerConfirmed').click();
  });
}

async function newQuote() {
  const { projectId } = await post('/api/chat', { message: 'hi' });
  await post('/api/chat', { projectId, message: 'approve' });
  return projectId;
}

// --- The storefront

async function storefront() {
  await fits('storefront', '/', 'Describe your page');
  await size(...COMPUTER);
  await open('/', 'Describe your page');
  check('storefront: the title says what we do', /build your landing page/.test(await run(() => document.title)));

  await focus('message');
  await type('hi');
  await key('Tab');
  await key('Enter');
  await sleep(1500);
  check('chat: after sending, the keyboard is in the message field', (await focused()) === 'TEXTAREA|message', await focused());
  const log = await run(() => document.querySelector('[role=log] ol').textContent);
  check('chat: a screen reader hears who speaks', log.includes('You: hi') && log.includes('Sales agent: '), log);

  await size(390, 480);
  await type('hi again');
  await key('Tab');
  await key('Enter');
  await sleep(1500);
  const inView = await run(() => {
    const box = [...document.querySelectorAll('[role=log] li')].at(-1).getBoundingClientRect();
    return box.top >= 0 && box.bottom <= innerHeight;
  });
  check('chat: the new answer is in view on a small screen', inView);
  await run(() => localStorage.clear());
  await look('storefront', '/', 'Describe your page');
}

async function readySheet(id) {
  const path = `/?project=${id}`;
  await size(...COMPUTER);
  await open(path, 'Your business, for');
  const [chat, sheet] = await run(() =>
    ['[role=log]', '#sheet'].map((s) => Math.round(document.querySelector(s).closest('section').getBoundingClientRect().width))
  );
  check('job sheet: wider than the chat once it is ready', sheet > chat * 1.5, [chat, sheet]);
  const names = await run(() => document.querySelector('#sheet').innerText.includes('Your own logo and photos'));
  check('job sheet: names what is not included', names);
  const level = await run(() => {
    const grid = [...document.querySelectorAll('#sheet > .grid')].at(-1);
    const box = grid.getBoundingClientRect();
    const ends = [...grid.children].filter((e) => Math.abs(e.getBoundingClientRect().bottom - box.bottom) < 1);
    return ends.reduce((sum, e) => sum + e.offsetWidth, 0) >= box.width - 2;
  });
  check('job sheet: its two columns end level', level);
  const jump = () =>
    run(() => [...document.querySelectorAll('a')].some((a) => a.textContent.trim() === 'Read your job sheet' && a.offsetParent !== null));
  check('job sheet: no button to it on a wide screen', !(await jump()));

  await size(...PHONE);
  await open(path, 'Your business, for');
  const sizes = await run(() => ['h1', '#prices h2', '#how h2'].map((s) => getComputedStyle(document.querySelector(s)).fontSize));
  check('job sheet: a phone gets the button and smaller headings', (await jump()) && sizes.join() === '34px,26px,26px', sizes);
}

async function acceptForm(id) {
  const path = `/?project=${id}`;
  await fits('job sheet', path, 'Your business, for');
  await press('Accept and pay');
  check('form: the first wrong field gets the keyboard', /^(INPUT|TEXTAREA)\|accept-name$/.test(await focused()), await focused());
  const wrong = () =>
    run(() =>
      [...document.querySelectorAll('[aria-invalid=true]')].map((e) => ({
        id: e.id,
        message: document.getElementById(e.getAttribute('aria-describedby').split(' ').pop()).textContent,
      }))
    );
  let fields = await wrong();
  check('form: all six questions say what is missing', fields.length === 6 && fields.every((f) => f.message.length > 10), fields);
  await fillIn('wrong');
  await press('Accept and pay');
  fields = await wrong();
  check('form: only the wrong email is left', fields.map((f) => f.id).join() === 'accept-email', fields);
  await size(...COMPUTER);
  await browser.picture('form-errors');

  await focus('accept-email');
  await run(() => document.querySelector('#accept-email').select());
  await type('a@example.com');
  await post('/api/chat', { projectId: id, message: 'approve' });
  await press('Accept and pay');
  await sleep(1100);
  const now = await run(() => ({
    keyboard: document.activeElement.textContent,
    details: ['name', 'address', 'number', 'email'].map((k) => document.querySelector(`#accept-${k}`).value).join('|'),
    ticked: ['agreed', 'buyerConfirmed'].some((k) => document.querySelector(`#accept-${k}`).checked),
  }));
  check(
    'form: when the sheet changed elsewhere, it says so, keeps the details and unticks the boxes',
    now.keyboard.startsWith('Your job sheet has changed') &&
      now.details === 'Test Bakery|Street 1, Utrecht, Netherlands|NL0|a@example.com' &&
      !now.ticked,
    now
  );
  await browser.picture('sheet-changed');
}

/** The job is paid in another tab while this one still shows the form or the chat. */
async function paidElsewhere() {
  const pay = async (id) => {
    const { sheet } = await run(async (i) => (await fetch(`/api/chat?projectId=${i}`)).json(), id);
    const buyer = { name: 'Test', address: 'Street 1', number: 'NL0', email: 't@example.com' };
    await post('/api/accept', { projectId: id, quoteId: sheet.quoteId, agreed: true, buyerConfirmed: true, buyer });
    await post('/api/dev/simulate-payment', { projectId: id });
  };
  const moved = async (name) => {
    await sleep(1200);
    check(`already paid: ${name} moves the keyboard to the new heading`, (await focused()) === 'H2|Your job has its own page', await focused());
  };
  await size(...COMPUTER);
  let id = await newQuote();
  await open(`/?project=${id}`, 'Your business, for');
  await fillIn('a@example.com');
  await pay(id);
  await press('Accept and pay');
  await moved('"Accept and pay"');

  // Stripe has the payment, but we haven't heard of it yet.
  id = await newQuote();
  await open(`/?project=${id}`, 'Your business, for');
  await fillIn('a@example.com');
  const { sheet } = await run(async (i) => (await fetch(`/api/chat?projectId=${i}`)).json(), id);
  const buyer = { name: 'Test', address: 'Street 1', number: 'NL0', email: 't@example.com' };
  await post('/api/accept', { projectId: id, quoteId: sheet.quoteId, agreed: true, buyerConfirmed: true, buyer });
  await markPaid((await job(id)).stripe_session_id);
  await press('Accept and pay');
  await moved('"Accept and pay" just after the payment');

  id = await newQuote();
  await open(`/?project=${id}`, 'Your business, for');
  await pay(id);
  await focus('message');
  await type('Make it blue');
  await press('Send');
  await moved('"Send"');
  await open(`/?project=${id}`, 'Your job has its own page');
  check('already paid: opening the page leaves the keyboard alone', (await focused()).startsWith('BODY|'), await focused());
  await press('Start a new job');
  const empty = await run(() => document.querySelectorAll('[role=log] li').length === 1);
  check('new job: an empty chat, with the keyboard in the message field', empty && (await focused()) === 'TEXTAREA|message', await focused());
  await run(() => localStorage.clear());
}

// --- The job page

async function review(path) {
  await fits('preview', path, 'ready for you');
  await size(...COMPUTER);
  await open(path, 'ready for you');
  const title = await run(() => document.title);
  check('preview: the title says the state and the job', /^Your page is ready for you to check, job \w{8} \| /.test(title) && title.endsWith(BRAND_TITLE), title);

  const frame = () =>
    run(() => {
      const page = document.querySelector('iframe');
      const box = page.getBoundingClientRect();
      const around = page.parentElement.getBoundingClientRect();
      return { inside: page.clientWidth, width: box.width, height: box.height, maxWidth: around.width, maxHeight: around.height };
    });
  let f = await frame();
  const fills = Math.abs(f.width - f.maxWidth) <= 1.5 && Math.abs(f.height - f.maxHeight) <= 1.5;
  check('preview: a page of 1280 px fits the frame', f.inside === 1280 && fills, f);
  await press('Phone');
  f = await frame();
  check('preview: the phone page is 390 px', f.inside === 390, f);

  const answer = await run(() => {
    const links = [...document.querySelectorAll('main a')];
    const page = links.find((a) => a.textContent === 'Open the page');
    const jump = links.find((a) => a.textContent === 'Accept or ask for changes');
    const panel = document.querySelector('#answer');
    return {
      opens: page?.href.startsWith('https://'),
      jumps: jump?.hash === '#answer',
      below: Boolean(document.querySelector('iframe').compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING),
      color: getComputedStyle(panel).backgroundColor,
      changes: panel.textContent.includes('Ask for changes'),
    };
  });
  check('preview: the answer is below the page, with a link to it on top', answer.opens && answer.jumps && answer.below && answer.color === PINK && answer.changes, answer);

  await press('Accept the page');
  const cost = await run(() => document.querySelector('[aria-label=Confirm]').textContent);
  const asks = (await focused()).startsWith('P|Accept this version');
  check('preview: the question gets the keyboard and names the cost', asks && /second\s+half of €750 without VAT is then due/.test(cost), cost);
  await press('Not yet');
  check('preview: "Not yet" returns to the button', (await focused()) === 'BUTTON|Accept the page', await focused());

  await size(...PHONE);
  await open(path, 'ready for you');
  f = await frame();
  check('preview: a phone starts with the phone page', f.inside === 390 && f.width <= f.maxWidth + 1.5, f);
}

async function askForRefund(id, path) {
  await size(...PHONE);
  await open(path, REFUND_BUTTON);
  await paymentList('job page');
  const asked = async () => (await job(id)).refund_requested_at;
  await browser.doubleClick(REFUND_BUTTON);
  await sleep(600);
  check('refund: a double click does not ask for it', !(await asked()));
  await open(path, REFUND_BUTTON);
  await press(REFUND_BUTTON);
  check('refund: the question gets the keyboard', (await focused()).startsWith('P|We then stop'), await focused());
  await key('Enter');
  await sleep(300);
  check('refund: a second Enter does nothing', !(await asked()));
  await press('Keep waiting');
  check('refund: "Keep waiting" returns to the button', (await focused()) === `BUTTON|${REFUND_BUTTON}`, await focused());
}

// --- The owner page

async function ownerPage(id) {
  await size(...COMPUTER);
  await open(`/owner?project=${id}`, 'Owner key');
  await ownerKey();
  const sheet = await run(() => document.querySelector('#sheet').innerText);
  const all = ['Test', 't@example.com', 'Your own logo and photos', 'Job sheet accepted'];
  check('owner: client, address and job sheet', /Client/i.test(sheet) && all.every((text) => sheet.includes(text)), sheet);
  const others = await run(() => {
    const heading = [...document.querySelectorAll('h2')].find((h) => h.textContent === 'Other actions');
    return heading.closest('section').textContent;
  });
  check('owner: other actions are apart', others.includes('Put on hold') && !others.includes('try again'), others);
  check('owner: the heading has the keyboard', (await focused()).startsWith('H1|'), await focused());

  await click('Refund')();
  await sleep(300);
  const first = await run(() => document.querySelector('[aria-label="Confirm the refund"] button').textContent);
  check('owner: the refund question gets the keyboard, Cancel first', (await focused()).startsWith('P|This pays') && first === 'Cancel', first);
  await panelColor('owner', 'act');
  await paymentList('owner');
  await focus('note');
  let stays = true;
  for (const letter of 'abc') {
    await type(letter);
    await sleep(150);
    stays &&= (await focused()) === 'TEXTAREA|note';
  }
  const note = await run(() => document.querySelector('#note').value);
  check('owner: a note can be typed while the refund question is open', stays && note === 'abc', [stays, note]);

  await noSidewaysScroll('owner', [[320, 16], [390, 32]]);
  await size(...PHONE);
  await bigTargets('owner');
  await press('Cancel');
  check('owner: Cancel returns to the button', (await focused()).startsWith('BUTTON|Refund €750'), await focused());
}

/** Everything up to the payment. */
export async function orderScreens() {
  await size(...COMPUTER);
  await open('/', 'Describe your page');
  await storefront();
  await paidElsewhere();

  await open('/', 'Describe your page');
  const { projectId: id } = await post('/api/chat', { message: 'Hi, I teach pottery in Utrecht and want a page for my weekend classes.' });
  const order = `/?project=${id}`;
  await look('chat', order, 'pottery');
  await post('/api/chat', { projectId: id, message: 'approve' });
  await look('job-sheet', order, 'Your business, for');
  await readySheet(id);
  await acceptForm(id);
  await browser.close();
}

/** Orders and pays a page, and waits for the preview. */
async function paidJob() {
  await size(...COMPUTER);
  await open('/', 'Describe your page');
  const id = await newQuote();
  const path = `/portal/${id}`;
  await look('unpaid', path, 'paid yet');

  const { sheet: quoted } = await run(async (i) => (await fetch(`/api/chat?projectId=${i}`)).json(), id);
  await post('/api/accept', {
    projectId: id,
    quoteId: quoted.quoteId,
    agreed: true,
    buyerConfirmed: true,
    buyer: { name: 'Test', address: 'Street 1', number: 'NL0', email: 't@example.com' },
  });
  await post('/api/dev/simulate-payment', { projectId: id });
  await run(async (i) => {
    for (let n = 0; n < 150; n++) {
      if ((await (await fetch(`/api/portal/${i}`)).json()).stage === 'review') return;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }, id);

  return { id, path };
}

/** A job from the preview to the acceptance. */
export async function previewScreens() {
  const { id, path } = await paidJob();
  await review(path);
  await look('preview', path, 'ready for you', { panel: 'act' });
  await look('ask-for-changes', path, 'ready for you', { act: click('Ask for changes') });
  await look('accept', path, 'ready for you', { act: click('Accept the page') });
  await post('/api/review', { projectId: id, action: 'changes', request: 'Make the heading bigger\nAdd a web shop' });
  await look('does-not-fit', path, 'Not everything', { panel: 'act' });
  await change(id, { review_started_at: daysAgo(20) });
  await look('paused', path, 'paused', { panel: 'act' });
  await change(id, { status: 'accepted' });
  await look('accepted', path, 'You accepted', { panel: 'act' });
  await change(id, { status: 'completed', on_hold: true });
  await look('paid', path, 'Everything is paid', { panel: 'plain' });
  await change(id, { status: 'accepted', on_hold: false });
  await change(id, { status: 'qa_review', change_rounds: 1 });
  await look('changes-failed', path, "couldn't finish your changes", { panel: 'act' });
  await change(id, { status: 'in_progress', on_hold: true });
  await look('on-hold', path, 'on hold', { panel: 'still' });

  await browser.close();
}

/** A job that stops, up to the refund. */
export async function refundScreens() {
  const { id, path } = await paidJob();
  const steps = (await rows(id)).tasks;
  for (const [n, step] of steps.entries()) {
    if (n > 1) await patch('agency_tasks', `id=eq.${step.id}`, { status: n === 2 ? 'running' : 'pending', started_at: daysAgo(-1) });
  }
  await change(id, { status: 'in_progress', review_started_at: null });
  await look('working', path, 'being built', { panel: 'plain' });
  await patch('agency_tasks', `id=eq.${steps[2].id}`, {
    status: 'failed',
    output_artifact: { qa_failure: 'Missing deliverable: Opening hours' },
  });
  await change(id, { status: 'qa_review', deposit_received_at: daysAgo(12) });
  await askForRefund(id, path);
  await look('stopped', path, REFUND_BUTTON, { panel: 'act' });
  await ownerPage(id);
  await look('owner', `/owner?project=${id}`, 'Owner key');

  await change(id, { refund_requested_at: new Date().toISOString() });
  await look('refund-asked', path, 'refund request', { panel: 'still' });
  const text = () => run(() => document.body.innerText);
  let shown = await text();
  check('refund asked: the sheet shows when it was accepted', /Job sheet accepted\s+\d+ \w+, \d\d:\d\d/.test(shown), shown);
  check('refund asked: says where the money is', /Where your money is/.test(shown) && /€750 back by \d+ \w+ \d{4}/.test(shown) && shown.includes('10 working days'), shown);
  await size(...COMPUTER);
  await open(`/owner?project=${id}`, 'Owner key');
  await ownerKey();
  const decision = await run(() => document.querySelector('h1').textContent);
  check('owner: the refund request is the decision', decision === 'The client asks for a full refund', decision);
  await browser.picture('owner-refund');
  await size(...PHONE);
  await open(path, 'refund request');
  const strip = await run(() => {
    const link = [...document.querySelectorAll('main a')].find((a) => a.hash === '#sheet');
    return Boolean(link?.offsetParent) && link.textContent.includes('Refund sent by');
  });
  check('refund asked: a phone gets the strip to the sheet', strip);

  await change(id, { status: 'ended', ended_at: new Date().toISOString() });
  await look('ended', path, 'has ended', { panel: 'still' });
  await change(id, { status: 'qa_review', ended_at: null });
  const paidBack = await owner({ action: 'refund', projectId: id, amountCents: 75000 });
  check('the owner can refund', paidBack.status === 200, paidBack);
  await look('refunded', path, 'Your deposit is refunded', { panel: 'still' });
  shown = await text();
  check(
    'refunded: amount, date and bank',
    /We sent your whole deposit of €750 back on \d+ \w+ \d{4}/.test(shown) && /10 working days/.test(shown) && /Refund sent on/i.test(shown) && /Deposit refunded/.test(shown),
    shown
  );
  await browser.forget();
  await look('no-access', path, "can't open");
  await look('open-link', `/open#${'a'.repeat(43)}`, '');
  await look('open-without-link', '/open', 'ordered with');
  await browser.close();
}
