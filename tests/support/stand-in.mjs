// Reads and steers the stand-ins, and puts rows straight into their database.
export const STAND_IN = process.env.STAND_IN_URL;

const post = (path, body, method = 'POST') =>
  fetch(STAND_IN + path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export const readState = async () => (await fetch(`${STAND_IN}/state`)).json();

/** Makes something slow or broken. The names are in stand-ins/state.mjs. */
export async function control(change) {
  const response = await post('/control', change);
  if (!response.ok) throw new Error(await response.text());
}

export const insert = (table, row) => post(`/rest/v1/${table}`, row);
export const patch = (table, filter, change) => post(`/rest/v1/${table}?${filter}`, change, 'PATCH');
