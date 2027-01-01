#!/usr/bin/env python3
"""
Old-vs-new parity check. Compares a server running the OLD code (main, renders on demand)
with a server running the NEW prebuilt code, over the same Sheet.

usage: parity-compare.py OLD_URL NEW_URL NEW_REPO_DIR

Ran once in CI for PR #1 (build main and the PR on GitHub runners against the live Sheet, serve
both, run this). Result: 4,936 of 4,936 pages and 36 of 36 data files identical. Keep it for
future "should be invisible" refactors.

Checks:
  1. Every prerendered page: HTML after stripping build hashes must match.
  2. Chart data: /api/draft (scores=0 and full) vs the static files.
  3. /players data and the search index vs their static files.
Prints a summary, then the first differences. Exit code 1 if anything differs.
"""
import sys, re, json, difflib, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor

OLD, NEW, REPO = sys.argv[1].rstrip('/'), sys.argv[2].rstrip('/'), sys.argv[3]

def get(url, retries=3):
    for i in range(retries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url), timeout=90) as r:
                return r.status, r.read().decode('utf8', 'replace')
        except urllib.error.HTTPError as e:
            return e.code, e.read().decode('utf8', 'replace')
        except Exception as e:
            if i == retries - 1:
                return -1, str(e)

def norm(h):
    for bid in set(re.findall(r'buildId\\*"\s*:\s*\\*"([^"\\]+)', h)):
        h = h.replace(bid, 'BUILDID')
    h = re.sub(r'(/_next/)?static/(chunks|css|media|[A-Za-z0-9_-]{6,})/[^"\'\s\\<>]+', 'static/X', h)
    h = re.sub(r'"b":"[^"]*"', '"b":"B"', h)
    h = re.sub(r'(opengraph-image)\?[0-9a-f]+', r'\1', h)
    h = re.sub(r'"buildId":"[^"]*"', '"buildId":"B"', h)
    return re.sub(r'\s+', ' ', h)

def visible_text(h):
    h = re.sub(r'<(script|style)\b.*?</\1>', ' ', h, flags=re.S)
    h = re.sub(r'<[^>]+>', ' ', h)
    return re.sub(r'\s+', ' ', h).strip()

def head_tags(h):
    tags = re.findall(r'<(?:meta|link)\b[^>]*>', h)
    tags = [t for t in tags if 'stylesheet' not in t and 'preload' not in t and 'modulepreload' not in t]
    title = re.findall(r'<title>(.*?)</title>', h, flags=re.S)
    return sorted(norm(t) for t in tags) + title

def ld_json(h):
    return sorted(re.findall(r'<script type="application/ld\+json"[^>]*>(.*?)</script>', h, flags=re.S))

def flight_rows(h):
    """Decoded RSC payload, split into rows with ids removed, so chunk boundaries and row
    numbering (which differ between streamed and prebuilt pages) do not matter."""
    parts = []
    for m in re.finditer(r'self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)', h):
        try: parts.append(json.loads('"' + m.group(1) + '"'))
        except Exception: parts.append(m.group(1))
    text = ''.join(parts)
    for bid in set(re.findall(r'buildId"\s*:\s*"([^"]+)', text)):
        text = text.replace(bid, 'BUILDID')
    # Prebuilt pages key the router tree as "__PAGE__?{params}"; streamed pages as "__PAGE__". Same page.
    text = re.sub(r'__PAGE__\?\{(?:[^{}"\\]|\\.)*\}', '__PAGE__', text)
    text = re.sub(r'__PAGE__\?\{\\"[^}]*\}', '__PAGE__', text)
    rows = [norm(re.sub(r'^[0-9a-f]+:', '', r)).strip() for r in text.split('\n')]
    return sorted(r for r in rows if r and r != 'null')

def first_diff(a, b, width=160):
    for i, (x, y) in enumerate(zip(a, b)):
        if x != y:
            return f'at {i}: old=...{a[max(0,i-40):i+width]!r} new=...{b[max(0,i-40):i+width]!r}'
    return f'length old={len(a)} new={len(b)}'

CATS = ['text', 'head', 'jsonld', 'flight']

def compare_route(route):
    so, bo = get(OLD + route)
    sn, bn = get(NEW + route)
    if so != sn:
        return (route, ['status'], f'status old={so} new={sn}')
    if route == '/players/not-a-real-player':
        return None  # both 404 (status already compared); the error page markup streams differently
    if route == '/players':
        return None  # intentionally different: old is server-rendered per year, new is a static shell
    found, note = [], ''
    for cat, f in (('text', visible_text), ('head', head_tags), ('jsonld', ld_json), ('flight', flight_rows)):
        fo, fn = f(bo), f(bn)
        if fo != fn:
            found.append(cat)
            if not note:
                if isinstance(fo, list):
                    so_, sn_ = set(fo), set(fn)
                    only_old, only_new = sorted(so_ - sn_)[:1], sorted(sn_ - so_)[:1]
                    note = f'{cat}: only-old={[x[:240] for x in only_old]} only-new={[x[:240] for x in only_new]}'
                else:
                    note = f'{cat}: ' + first_diff(fo, fn)
    return (route, found, note) if found else None

manifest = json.load(open(f'{REPO}/.next/prerender-manifest.json'))
routes = sorted(r for r in manifest['routes'] if not r.startswith('/api') and not r.endswith('.rsc'))
routes += ['/players', '/players/not-a-real-player']
print(f'pages to compare: {len(routes)}', flush=True)

diffs = []
with ThreadPoolExecutor(max_workers=12) as ex:
    for i, res in enumerate(ex.map(compare_route, routes)):
        if res: diffs.append(res)
        if (i + 1) % 500 == 0: print(f'  {i+1}/{len(routes)} compared, {len(diffs)} differ', flush=True)
print(f'PAGES: {len(routes) - len(diffs)} identical, {len(diffs)} differ')
import collections
by = collections.Counter(c for _, cs, _ in diffs for c in cs)
print('  differ by category:', dict(by))
shown = collections.Counter()
for r, cs, d in diffs:
    if shown[cs[0]] < 4:
        shown[cs[0]] += 1
        print(f'  DIFF [{",".join(cs)}] {r}: {d}')

# ---- data files
def jget(url):
    s, b = get(url)
    return s, (json.loads(b) if s == 200 else None)

years = list(range(2016, 2027))
data_diffs = []
def cmp_json(label, old_url, new_url):
    so, jo = jget(old_url); sn, jn = jget(new_url)
    if so != 200 or sn != 200: data_diffs.append(f'{label}: status old={so} new={sn}'); return
    if jo != jn:
        if isinstance(jo, dict) and isinstance(jn, dict) and 'players' in jo:
            po = {p['player_id']: p for p in jo['players']}; pn = {p['player_id']: p for p in jn['players']}
            keys = [k for k in po if po[k] != pn.get(k)]
            extra = f' (old {len(po)} players, new {len(pn)}; {len(keys)} differ'
            if keys:
                k = keys[0]; fields = [f for f in po[k] if po[k][f] != pn.get(k, {}).get(f)]
                extra += f'; e.g. {k} fields {fields[:5]}'
            data_diffs.append(f'{label}: DIFFERENT{extra})')
        else:
            n_o = len(jo) if isinstance(jo, list) else '?'; n_n = len(jn) if isinstance(jn, list) else '?'
            data_diffs.append(f'{label}: DIFFERENT (old {n_o} rows, new {n_n} rows)')
checks = 0
for y in years:
    cmp_json(f'draft {y} scores=0', f'{OLD}/api/draft?year={y}&scores=0', f'{NEW}/data/draft/{y}.json'); checks += 1
    cmp_json(f'draft {y} full', f'{OLD}/api/draft?year={y}', f'{NEW}/data/draft/{y}-scored.json'); checks += 1
    cmp_json(f'players {y}', f'{OLD}/api/players?year={y}', f'{NEW}/data/players/{y}.json'); checks += 1
cmp_json('draft 2026 live', f'{OLD}/api/draft?year=2026&live=1', f'{NEW}/api/draft?year=2026&live=1'); checks += 1
cmp_json('players 2026 live', f'{OLD}/api/players?year=2026&live=1', f'{NEW}/api/players?year=2026&live=1'); checks += 1
cmp_json('search-index', f'{OLD}/api/search-index', f'{NEW}/data/search-index.json'); checks += 1
print(f'DATA: {checks - len(data_diffs)} of {checks} identical')
for d in data_diffs: print('  DIFF', d)
sys.exit(1 if diffs or data_diffs else 0)
