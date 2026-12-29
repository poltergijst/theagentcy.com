// Drives an installed Chrome through its debugging protocol, so that no browser package is needed.
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const KEYS = { Enter: 13, Tab: 9 };

/** Starts Chrome. Pages of client sites are answered with `clientPage`, and nothing else outside this computer can be reached. */
export async function openBrowser(clientPage) {
  const profile = await mkdtemp(join(tmpdir(), 'app-tests-chrome-'));
  const chrome = spawn(
    process.env.CHROME_PATH,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
      '--no-first-run',
      '--hide-scrollbars',
      'about:blank',
    ],
    { stdio: 'ignore' }
  );
  const ended = new Promise((resolve) => chrome.on('exit', resolve));
  process.on('exit', () => chrome.kill());

  let page;
  for (let n = 0; n < 80 && !page; n++) {
    await sleep(250);
    try {
      const [port] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n');
      const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      page = targets.find((target) => target.type === 'page');
    } catch {}
  }
  if (!page) throw new Error('Chrome did not start.');

  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve) => (socket.onopen = resolve));
  let sent = 0;
  const waiting = new Map();
  const command = (method, params = {}) =>
    new Promise((resolve, reject) => {
      waiting.set(++sent, { resolve, reject });
      socket.send(JSON.stringify({ id: sent, method, params }));
    });
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      const { resolve, reject } = waiting.get(message.id);
      waiting.delete(message.id);
      if (message.error) reject(new Error(JSON.stringify(message.error)));
      else resolve(message.result);
    } else if (message.method === 'Fetch.requestPaused') {
      void command('Fetch.fulfillRequest', {
        requestId: message.params.requestId,
        responseCode: 200,
        responseHeaders: [{ name: 'content-type', value: 'text/html' }],
        body: Buffer.from(clientPage).toString('base64'),
      });
    }
  };
  await command('Page.enable');
  await command('Runtime.enable');
  await command('Fetch.enable', { patterns: [{ urlPattern: '*netlify.app*' }] });

  /** Runs a function in the page. The values after it are passed along. */
  const run = async (fn, ...values) => {
    const result = await command('Runtime.evaluate', {
      expression: `(${fn})(...${JSON.stringify(values)})`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails).slice(0, 500));
    return result.result.value;
  };

  const size = (width, height) =>
    command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 500 });

  /** Opens a page and waits until it shows this text. */
  const open = async (path, text = '') => {
    await command('Page.navigate', { url: process.env.APP_URL + path });
    const shows = () =>
      run((wanted) => document.readyState === 'complete' && document.body.innerText.includes(wanted), text).catch(() => false);
    for (let n = 0; n < 80; n++) {
      await sleep(150);
      if (await shows()) break;
    }
    await run(async () => {
      await document.fonts.ready;
      // The button of the development server.
      document.querySelector('nextjs-portal')?.remove();
    });
    await sleep(400);
  };

  const key = async (name) => {
    const event = { key: name, code: name, windowsVirtualKeyCode: KEYS[name] };
    await command('Input.dispatchKeyEvent', { type: 'keyDown', ...event, ...(name === 'Enter' ? { text: '\r' } : {}) });
    await command('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
  };
  const type = (text) => command('Input.insertText', { text });

  /** Moves the keyboard to a field with this id, or to a button or link that starts with this text. */
  const focus = (name) =>
    run((wanted) => {
      const all = [...document.querySelectorAll('button, a, textarea, input')];
      (all.find((e) => e.id === wanted) ?? all.find((e) => e.textContent.trim().startsWith(wanted))).focus();
    }, name);
  const press = async (name) => {
    await focus(name);
    await key('Enter');
    await sleep(400);
  };
  /** Where the keyboard is, such as "BUTTON|Send". */
  const focused = () =>
    run(() => {
      const e = document.activeElement;
      return `${e.tagName}|${e.id || e.textContent.trim().slice(0, 60)}`;
    });

  const doubleClick = async (name) => {
    const [x, y] = await run((wanted) => {
      const button = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === wanted);
      button.scrollIntoView({ block: 'center' });
      const box = button.getBoundingClientRect();
      return [box.x + box.width / 2, box.y + box.height / 2];
    }, name);
    for (const clickCount of [1, 2]) {
      for (const event of ['mousePressed', 'mouseReleased']) {
        await command('Input.dispatchMouseEvent', { type: event, x, y, button: 'left', clickCount });
      }
      await sleep(150);
    }
  };

  /** Saves a picture of the whole page when SHOTS_DIR is set. */
  const picture = async (name) => {
    if (!process.env.SHOTS_DIR) return;
    const [width, height] = await run(() => [innerWidth, document.documentElement.scrollHeight]);
    const { data } = await command('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width, height: Math.min(height, 3200), scale: 1 },
    });
    await writeFile(join(process.env.SHOTS_DIR, `${name}.png`), Buffer.from(data, 'base64'));
  };

  const close = async () => {
    socket.close();
    chrome.kill();
    await ended;
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };

  return { run, size, open, key, type, focus, press, focused, doubleClick, picture, close, forget: () => command('Network.clearBrowserCookies') };
}
