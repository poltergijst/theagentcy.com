// Stands in for Supabase, Gemini, Stripe, Netlify, PageSpeed, Resend and the rest of the web.
import { createServer } from 'node:http';
import { database } from './database.mjs';
import { gemini } from './gemini.mjs';
import { controls, state } from './state.mjs';
import { stripe } from './stripe.mjs';
import { web } from './web.mjs';

/** Steering by a test. */
function control(change, send) {
  const { counters, sessions, ...rest } = JSON.parse(change);
  const unknown = Object.keys(rest).filter((name) => !(name in controls));
  if (unknown.length) return send(400, { message: `Unknown control: ${unknown}` });
  Object.assign(state.counters, counters);
  Object.assign(state.sessions, sessions);
  Object.assign(controls, rest);
  return send(200, {});
}

createServer(async (req, res) => {
  const send = (status, answer, headers = {}) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(answer === undefined || typeof answer === 'string' ? answer : JSON.stringify(answer));
  };
  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString();
    const url = new URL(req.url, 'http://stand-in');
    if (url.pathname === '/state') return send(200, state);
    if (url.pathname === '/control') return control(body, send);
    if (url.pathname.includes(':generateContent')) return gemini(body, send, url.pathname);
    if (url.pathname.startsWith('/web/')) return web(req, url, body, send);
    if (url.pathname.startsWith('/v1/')) return stripe(req, url, body, send);
    if (url.pathname.startsWith('/rest/v1/')) return database(req, url, body, send);
    return send(404, { message: `No stand-in for ${url.pathname}` });
  } catch (error) {
    console.error(error);
    return send(500, { message: String(error) });
  }
}).listen(Number(new URL(process.env.STAND_IN_URL).port), '127.0.0.1');
