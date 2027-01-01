/**
 * scripts/smoke-test.mjs
 *
 * A quick check that the deployed site is up, serving real data, and serving it from
 * Vercel's static cache. About 8 requests, read-only. Needs Node 18+ and no `npm install`.
 * Run it after any deploy.
 *
 *   node scripts/smoke-test.mjs                          # https://draftmap.app
 *   node scripts/smoke-test.mjs http://localhost:3000    # a local `npm run start`
 *
 * It does NOT run the page's JavaScript, so it cannot see a blank chart, a broken
 * animation or a card that will not open. Click through those in a browser.
 */
const BASE = (process.argv[2] || process.env.SITE_URL || 'https://draftmap.app').replace(/\/+$/, '');

// A finished class, so the facts checked below never change. It is also the page /draft lands on.
const YEAR = 2022;
const CLASS_ROW_FLOOR = 250;
const LOCAL = /\/\/(localhost|127\.0\.0\.1)/.test(BASE);

let passed = 0;
const failures = [];

async function get(path) {
  const res = await fetch(BASE + path, {
    redirect: 'manual',
    signal: AbortSignal.timeout(30_000),
    headers: { 'user-agent': 'site-smoke-test' },
  });
  const body = await res.text();
  return {
    status: res.status,
    body,
    location: res.headers.get('location') ?? '',
    cache: res.headers.get('x-vercel-cache') ?? '',
  };
}

function expect(ok, message) {
  if (!ok) throw new Error(message);
}

async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (e) {
    const why = e.cause?.code ? `${e.message} (${e.cause.code})` : e.message;
    failures.push(`${name}: ${why}`);
    console.log(`  FAIL  ${name}: ${why}`);
  }
}

async function page(path, ...mustContain) {
  const r = await get(path);
  expect(r.status === 200, `HTTP ${r.status}`);
  for (const text of mustContain) expect(r.body.includes(text), `page does not contain "${text}"`);
  return r;
}

/** Prebuilt pages come from Vercel's cache. A MISS means server code ran, which is what
 *  used up the free CPU allowance. Skipped locally, where there is no Vercel cache. */
function expectCached(r) {
  if (LOCAL) return;
  expect(['HIT', 'PRERENDER', 'STALE'].includes(r.cache), `not served from cache (x-vercel-cache: ${r.cache || 'none'})`);
}

async function redirect(path, status, to) {
  const r = await get(path);
  expect(r.status === status, `HTTP ${r.status}, expected ${status}`);
  const target = new URL(r.location, BASE).pathname;
  expect(target === to, `redirects to ${target}, expected ${to}`);
}

console.log(`\nSmoke test of ${BASE}\n`);

// If the site is down or paused, say so once instead of failing every check.
try {
  const r = await get('/robots.txt');
  if (r.status === 402 || r.status === 503 || r.body.includes('DEPLOYMENT_PAUSED')) {
    console.log(`SITE IS DOWN OR PAUSED (HTTP ${r.status}). Check the Vercel dashboard.`);
    process.exit(1);
  }
} catch (e) {
  console.log(`CANNOT REACH THE SITE: ${e.message} ${e.cause?.code ?? ''}`);
  process.exit(1);
}

await check('home page redirects to the chart', () => redirect('/', 308, '/draft'));
await check('shared-name player link redirects', () =>
  redirect('/players/justin-jefferson', 308, '/players/justin-jefferson-wr'));
await check(`${YEAR} chart page loads from cache`, async () => {
  expectCached(await page(`/draft/${YEAR}`, `${YEAR} NFL Draft Map`));
});
await check('player page loads from cache', async () => {
  expectCached(await page('/players/drake-london', 'Drake London'));
});
await check('unknown player is a 404', async () => {
  const r = await get('/players/not-a-real-player');
  expect(r.status === 404, `HTTP ${r.status}, expected 404`);
});
// Also proves the static version is the one deployed: the old site has no such file.
await check(`${YEAR} chart data is complete`, async () => {
  const r = await page(`/data/draft/${YEAR}-scored.json`);
  expectCached(r);
  const { players } = JSON.parse(r.body);
  expect(players?.length >= CLASS_ROW_FLOOR, `only ${players?.length ?? 0} players`);
  const p = players.find((x) => x.name === 'Drake London');
  expect(p, 'Drake London is missing');
  expect(p.pos === 'WR' && p.drafted && Number(p.pick_drafted) === 8, `wrong row: ${p.pos}, pick ${p.pick_drafted}`);
  const drafted = players.filter((x) => x.drafted);
  const share = (key) => drafted.filter((x) => x[key] != null).length / drafted.length;
  expect(share('outcomeScore') > 0.5, 'career scores are missing');
  expect(share('verdict') > 0.9, 'second-contract results are missing');
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log('\nSend these lines to Claude:');
  for (const f of failures) console.log(`  ${f}`);
  process.exit(1);
}
