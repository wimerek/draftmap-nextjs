#!/usr/bin/env python3
"""
Old-vs-new parity check. Compares a server running the OLD code (main, renders on demand)
with a server running the NEW prebuilt code, over the same Sheet.

usage: parity-compare.py OLD_URL NEW_URL NEW_REPO_DIR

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

def chunks(h):
    return re.split(r'(?<=>)(?=<)|(?<=\\n)', h)

problems = []

def compare_route(route):
    so, bo = get(OLD + route)
    sn, bn = get(NEW + route)
    if so != sn:
        return (route, f'status old={so} new={sn}')
    if route == '/players':
        return None  # intentionally different: old is server-rendered per year, new is a static shell
    if norm(bo) == norm(bn):
        return None
    a, b = chunks(norm(bo)), chunks(norm(bn))
    d = [l for l in difflib.unified_diff(a, b, lineterm='', n=0) if not l.startswith(('---', '+++', '@@'))]
    return (route, ' | '.join(x[:220] for x in d[:6]))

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
for r, d in diffs[:15]:
    print(f'  DIFF {r}: {d}')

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
