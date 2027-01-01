# Tests

These tests run the whole app, from the first chat message to a refund. They use stand-ins for Supabase, Gemini, Stripe, Netlify, PageSpeed and Resend, so they cost nothing and reach no real service.

```bash
pnpm test
```

It takes about a minute. To run a few tests, name them: `pnpm test payment email`.

You need Node 24 or newer. The three `screens` tests also need Google Chrome. Set `CHROME_PATH` if Chrome is not in its usual place on a Mac; without Chrome those tests are skipped, and the output says so.

## How it works

- `run.mjs` copies the app to a temporary folder, without the `.env` files, and starts it with invented settings. The groups of tests run next to each other, on ports 3460 to 3502.
- `stand-ins/` answers in place of the real services. `stand-ins/network.cjs` is loaded into the app and sends every request for the outside world to them.
- `support/client.mjs` has what the tests share, such as ordering and paying for a page.
- Each `*.test.mjs` file is one test. A test makes something slow or broken with `control()`; the possible values are in `stand-ins/state.mjs`.

When a test fails, the output names the folder with the logs of the app and the stand-ins. That folder is only removed after a run without failures.

## What the tests do not cover

The stand-ins behave the way the real services are documented, but they are not the real services. These tests don't check the access rules of the database, the quality of what the agents write, or a real payment. Test those by hand with test accounts before a release.
