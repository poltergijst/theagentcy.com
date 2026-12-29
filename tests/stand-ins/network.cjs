/* eslint-disable @typescript-eslint/no-require-imports -- a preload has to be CommonJS */
// Loaded into the app under test. Sends every request to the outside world to the stand-ins, so no real service is ever reached.
const dns = require('node:dns');
const { EventEmitter } = require('node:events');
const http = require('node:http');
const https = require('node:https');

const standIn = new URL(process.env.STAND_IN_URL);
const LOCAL = ['localhost', '127.0.0.1', '::1', '[::1]'];

const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (LOCAL.includes(url.hostname)) return realFetch(input, init);
  return realFetch(`${standIn.origin}/web/${url.hostname}${url.pathname}${url.search}`, init);
};

// Stripe's library uses https.request.
https.request = (options, ...rest) => {
  const host = options.host ?? options.hostname;
  if (host !== 'api.stripe.com') throw new Error(`The tests allow no request to ${host}.`);
  return http.request({ ...options, agent: undefined, protocol: 'http:', host: standIn.hostname, hostname: standIn.hostname, port: standIn.port }, ...rest);
};

// The link check looks up a name itself, and then connects to the address it found.
const PUBLIC = '93.184.216.34';
const ADDRESSES = {
  'menu.site': PUBLIC,
  'good.site': PUBLIC,
  'gone.site': PUBLIC,
  'client.site': PUBLIC,
  'www.client.site': PUBLIC,
  // A public name that points to an internal address.
  'inside.site': '169.254.169.254',
};
const realLookup = dns.lookup;
dns.lookup = function lookup(host, options, callback) {
  const done = typeof options === 'function' ? options : callback;
  const address = ADDRESSES[host];
  if (LOCAL.includes(host)) return realLookup.call(this, host, options, callback);
  if (!address) return process.nextTick(done, Object.assign(new Error(`Unknown name ${host}`), { code: 'ENOTFOUND' }));
  process.nextTick(() => (options.all ? done(null, [{ address, family: 4 }]) : done(null, address, 4)));
};

const realGet = http.get;
for (const protocol of [http, https]) {
  const ownGet = protocol.get;
  protocol.get = function get(url, options, callback) {
    if (!(url instanceof URL) || !options?.lookup) return ownGet.apply(this, arguments);
    const request = new EventEmitter();
    options.lookup(url.hostname, { all: true }, (error) => {
      if (error) return request.emit('error', error);
      realGet(`${standIn.origin}/web/${url.hostname}${url.pathname}`, callback).on('error', (e) => request.emit('error', e));
    });
    return request;
  };
}
require('node:module').syncBuiltinESMExports();
