#!/usr/bin/env python3
"""Append one NFL season to a copy of the player_seasons tab. Never writes to the Sheet.

  python3 -I scripts/build_season_rows.py --season 2026 --player-seasons ps.csv \
      --players players.csv --identity identity_map.csv --snap-count-column snap_count.txt \
      --nflverse DIR --out DIR

--nflverse needs snap_counts_<year>.csv (2018..season), stats_player_reg_<year>.csv for the
season and the one before it (used as a self-check), players.csv and games.csv.
--player-seasons is an export of the tab, --players of the players tab. --identity maps
player_id -> pfr_id (f2_identity.py). --snap-count-column is the pending name-collision fix.

Definitions follow build_usage_fixes.py: regular season only; snap_pct, career_usage and
window_usage are pooled player snaps / team plays on the player's drafted side of the ball.
"""
import argparse, re, unicodedata
from pathlib import Path
import pandas as pd

OFFENSE = {'qb', 'rb', 'wr', 'te', 'ot', 'iol'}
MIN_GAMES_QUALIFY = 6
ALIASES = {'greg desrosiers': 'gregory desrosiers'}  # players tab name -> nflverse name
POS = {'QB': 'QB', 'WR': 'WR', 'TE': 'TE', 'RB': 'RB', 'FB': 'RB', 'T': 'OT', 'G': 'IOL', 'C': 'IOL',
       'DT': 'DT', 'NT': 'DT', 'LB': 'LB', 'ILB': 'LB', 'MLB': 'LB', 'CB': 'CB', 'FS': 'S', 'SS': 'S',
       'SAF': 'S', 'S': 'S'}
STATS = {  # player_seasons column -> nflverse stats_player_reg column
    'pass_yards': 'passing_yards', 'pass_tds': 'passing_tds', 'interceptions': 'passing_interceptions',
    'rush_yards': 'rushing_yards', 'rush_tds': 'rushing_tds', 'rec_yards': 'receiving_yards',
    'rec_tds': 'receiving_tds', 'receptions': 'receptions', 'targets': 'targets', 'sacks': 'def_sacks',
    'tackles_solo': 'def_tackles_solo', 'tackles_assist': 'def_tackles_with_assist', 'tfl': 'def_tackles_for_loss',
    'qb_hits': 'def_qb_hits', 'forced_fumbles': 'def_fumbles_forced', 'ints_def': 'def_interceptions',
    'pass_deflections': 'def_pass_defended', 'punt_returns': 'punt_returns',
    'punt_return_yards': 'punt_return_yards', 'kickoff_returns': 'kickoff_returns',
    'kickoff_return_yards': 'kickoff_return_yards', 'special_teams_tds': 'special_teams_tds'}
AWARDS = ['pro_bowl', 'all_pro', 'st_pro_bowl', 'all_pro_2nd', 'mvp', 'st_all_pro', 'all_rookie']


def norm(s):
    s = unicodedata.normalize('NFKD', str(s)).encode('ascii', 'ignore').decode().lower()
    s = s.replace('.', '').replace("'", '').replace('-', ' ')
    s = re.sub(r'\b(jr|sr|ii|iii|iv|v)\b', '', s)
    return ' '.join(s.split())


def drafted_pos(pid):
    return pid.split('-')[-3]


def draft_year(pid):
    return int(pid.split('-')[-1])


def resolve_ids(registry, identity, nfl, snaps, season):
    """player_id -> (pfr_id, how). Only players whose pfr_id can be pinned down."""
    out = {}
    for r in identity.itertuples():
        if isinstance(r.pfr_id, str) and r.pfr_id:
            out[r.player_id] = (r.pfr_id, f'identity_map {r.confidence}')
    current = snaps[snaps.season == season]
    played = set(current.pfr_player_id)
    nfl = nfl[nfl.pfr_id.notna()].copy()
    nfl['n'] = nfl.display_name.map(norm)
    nfl['last'] = nfl.last_name.map(norm)
    by_pick = {(int(x.draft_year), int(x.draft_pick)): (x.pfr_id, x.last) for x in nfl.itertuples()
               if pd.notna(x.draft_year) and pd.notna(x.draft_pick)}
    by_name = {}
    for x in nfl.itertuples():
        for y in (x.rookie_season, x.draft_year):
            if pd.notna(y):
                by_name.setdefault((x.n, int(y)), set()).add(x.pfr_id)
    snap_names = {}
    for x in current.drop_duplicates('pfr_player_id').itertuples():
        snap_names.setdefault(norm(x.player), set()).add(x.pfr_player_id)
    rookies = set(nfl[nfl.rookie_season == season].pfr_id)
    for r in registry.itertuples():
        if r.player_id in out:
            continue
        year, name = int(r.draft_year), ALIASES.get(norm(r.name), norm(r.name))
        hit = None
        if pd.notna(r.pick_drafted) and (year, int(r.pick_drafted)) in by_pick:
            pfr, last = by_pick[(year, int(r.pick_drafted))]
            if last.split()[-1:] == name.split()[-1:]:
                hit = (pfr, 'draft pick')
        if not hit:
            ids = by_name.get((name, year), set())
            if len(ids) == 1:
                hit = (next(iter(ids)), 'name + year')
        if not hit and year == season:
            ids = snap_names.get(name, set())
            if len(ids) == 1 and (next(iter(ids)) in rookies or next(iter(ids)) not in set(nfl.pfr_id)):
                hit = (next(iter(ids)), 'name in snap counts')
        if hit and hit[0] in played:
            out[r.player_id] = hit
    # One pfr_id may not feed two players.
    owners = {}
    for pid, (pfr, _) in out.items():
        owners.setdefault(pfr, []).append(pid)
    shared = {}
    listed = set(registry.player_id)
    for pfr, pids in owners.items():
        if len(pids) < 2 or pfr not in played:
            continue
        # Same player listed twice (or a namesake who never played): the drafted listing wins.
        keep = [p for p in pids if p in listed]
        if len(keep) > 1:
            drafted = set(registry[registry.pick_drafted.notna()].player_id)
            keep = [p for p in keep if p in drafted]
        if len(keep) != 1:
            shared[pfr] = pids
        for p in pids:
            if len(keep) != 1 or p != keep[0]:
                out.pop(p)
    return out, shared


def game_level(snaps, ids):
    """One row per (player_id, game) with the phase snaps and team plays on the drafted side."""
    pairs = pd.DataFrame([(pid, pfr) for pid, (pfr, _) in ids.items()], columns=['player_id', 'pfr_player_id'])
    m = snaps.merge(pairs, on='pfr_player_id')
    off = m.player_id.map(drafted_pos).isin(OFFENSE)
    m['ps'] = m.offense_snaps.where(off, m.defense_snaps).fillna(0)
    pct = m.offense_pct.where(off, m.defense_pct).fillna(0)
    m['tp'] = (m.ps / pct.where(pct > 0)).round()
    return m


def season_rows(m):
    m = m[(m.offense_snaps + m.defense_snaps + m.st_snaps) > 0]
    m = m.drop_duplicates(['player_id', 'game_id'])
    out = []
    for (pid, season), g in m.groupby(['player_id', 'season']):
        phase = g[(g.ps > 0) & g.tp.notna()]
        raw = g.position.mode().iloc[0]
        drafted = drafted_pos(pid)
        if raw in ('DE', 'DL'):
            played = {'edge': 'EDGE', 'dt': 'DT'}.get(drafted)
        elif raw == 'OLB':
            played = {'edge': 'EDGE', 'lb': 'LB'}.get(drafted)
        elif raw == 'LB' and drafted == 'edge':
            played = 'EDGE'
        else:
            played = POS.get(raw)
        if played and (played.lower() in OFFENSE) != (drafted in OFFENSE):
            played = None
        out.append(dict(
            player_id=pid, season=season,
            team=g.sort_values('week').team.mode().iloc[0], last_team=g.sort_values('week').team.iloc[-1],
            games_played=len(g), games_started=int(((g.offense_snaps + g.defense_snaps) > 0).sum()),
            snap_count=int(phase.ps.sum()), s=phase.ps.sum(), d=phase.tp.sum(),
            snap_pct=round(phase.ps.sum() / phase.tp.sum(), 6) if len(phase) else None,
            st_snap_count=int(g.st_snaps.sum()), st_snap_pct=round(g.st_pct.mean(), 4),
            played_position=played, phase_games=len(phase)))
    return pd.DataFrame(out)


def main():
    ap = argparse.ArgumentParser()
    for a in ('player-seasons', 'players', 'identity', 'snap-count-column', 'nflverse', 'out'):
        ap.add_argument('--' + a, required=True)
    ap.add_argument('--season', type=int, required=True)
    a = ap.parse_args()
    nv, out, season = Path(a.nflverse), Path(a.out), a.season
    out.mkdir(parents=True, exist_ok=True)

    ps = pd.read_csv(a.player_seasons, dtype=str, keep_default_na=False)
    if (ps.season.astype(int) >= season).any():
        raise SystemExit(f'the tab already has {season} rows; refusing to append twice')
    col = Path(a.snap_count_column).read_text().split('\n')
    if col[0].strip() != 'snap_count' or len([*col[1:len(ps) + 1]]) != len(ps):
        raise SystemExit('snap_count column does not line up with the tab')
    ps['snap_count'] = [v.strip() for v in col[1:len(ps) + 1]]

    reg = pd.read_csv(a.players)
    identity = pd.read_csv(a.identity, dtype={'pfr_id': str})
    nfl = pd.read_csv(nv / 'players.csv', low_memory=False)
    snaps = pd.concat([pd.read_csv(nv / f'snap_counts_{y}.csv') for y in range(2018, season + 1)])
    snaps = snaps[snaps.game_type == 'REG']
    ids, shared = resolve_ids(reg, identity, nfl, snaps, season)
    m = game_level(snaps, ids)
    rows = season_rows(m)
    rows = rows[rows.season >= rows.player_id.map(draft_year)]

    gsis = dict(zip(nfl.pfr_id, nfl.gsis_id))

    def stats_for(year):
        s = pd.read_csv(nv / f'stats_player_reg_{year}.csv', low_memory=False)
        return s.set_index('player_id')

    def add_stats(frame, year):
        s = stats_for(year)
        keys = frame.player_id.map(lambda p: gsis.get(ids[p][0]))
        for ours, theirs in STATS.items():
            frame[ours] = keys.map(s[theirs].to_dict())
        return frame

    # Self-check: rebuild last season and compare it with what is already in the tab.
    prev = add_stats(rows[rows.season == season - 1].copy(), season - 1).set_index('player_id')
    have = ps[ps.season.astype(int) == season - 1].set_index('player_id')
    both = prev.index.intersection(have.index)
    check = []
    for c in ['games_played', 'games_started', 'snap_count', 'snap_pct', 'st_snap_count', 'st_snap_pct',
              'played_position', *STATS]:
        old, new = have.loc[both, c], prev.loc[both, c]
        if c == 'played_position':
            usable = old != ''
            same = old[usable] == new[usable].fillna('')
        else:
            o = pd.to_numeric(old, errors='coerce')
            n = pd.to_numeric(new, errors='coerce')
            usable = o.notna()
            tol = 0.005 if c.endswith('pct') else 0.01
            same = (o[usable] - n[usable].fillna(0)).abs() <= tol
        check.append((c, int(usable.sum()), round(100 * same.mean(), 1) if usable.sum() else None))
    pd.DataFrame(check, columns=['column', 'rows_compared', 'pct_identical']).to_csv(out / 'self_check.csv', index=False)

    cur = add_stats(rows[rows.season == season].copy(), season)

    # career_usage / window_usage for everyone who gained phase snaps this season.
    hist = rows[rows.season < season]

    def pooled(frame):
        g = frame.groupby('player_id')[['s', 'd', 'phase_games']].sum()
        return g

    def first_value(column):
        v = ps[ps[column] != ''].drop_duplicates('player_id')
        return dict(zip(v.player_id, v[column].astype(float)))

    old_career, old_window = first_value('career_usage'), first_value('window_usage')
    h_all, h_win = pooled(hist), pooled(hist[hist.season <= hist.player_id.map(draft_year) + 3])
    changes, new_values = [], {}
    for r in cur[cur.phase_games > 0].itertuples():
        pid, dy = r.player_id, draft_year(r.player_id)
        vals = {}
        for column, old, h, applies in (('career_usage', old_career, h_all, True),
                                        ('window_usage', old_window, h_win, season <= dy + 3)):
            if not applies:
                continue
            s, d, g = (h.loc[pid, ['s', 'd', 'phase_games']] if pid in h.index else (0, 0, 0))
            note = ''
            if pid in old and (d == 0 or abs(s / d - old[pid]) > 0.005):
                # History does not reproduce: keep the tab's rate and weight it by the plays we can see.
                note = 'history differs from the tab'
                s = old[pid] * d if d else 0
            new = round(float((s + r.s) / (d + r.d)), 6)
            # The window rate stays blank until the player has 10 games in the window.
            if column == 'window_usage' and pid not in old and g + r.phase_games < 10:
                continue
            vals[column] = new
            changes.append(dict(player_id=pid, column=column, old=old.get(pid), new=new, note=note))
        new_values[pid] = vals

    # Assemble the new rows in the tab's column order.
    const = ps.drop_duplicates('player_id').set_index('player_id')
    new_rows = []
    for r in cur.to_dict('records'):
        pid = r['player_id']
        row = {c: '' for c in ps.columns}
        for c in ps.columns:
            v = r.get(c)
            if v is not None and pd.notna(v):
                row[c] = f'{v:g}' if isinstance(v, float) and c not in ('snap_pct', 'st_snap_pct') else str(v)
        for c in AWARDS:
            row[c] = '0'
        row['season'] = str(season)
        row['usage_qualified'] = 'TRUE' if r['phase_games'] >= MIN_GAMES_QUALIFY else 'FALSE'
        row['snap_pct_method'] = 'pooled' if pd.notna(r['snap_pct']) else ''
        for c, known in (('career_usage', old_career), ('window_usage', old_window)):
            v = new_values.get(pid, {}).get(c, known.get(pid))
            row[c] = '' if v is None else str(v)
        row['career_av'] = const.career_av.get(pid, '')
        new_rows.append(row)

    for pid, vals in new_values.items():
        for c, v in vals.items():
            ps.loc[ps.player_id == pid, c] = str(v)

    full = pd.concat([ps, pd.DataFrame(new_rows, columns=ps.columns)])
    full.to_csv(out / 'player_seasons_dryrun.csv', index=False)
    pd.DataFrame(new_rows, columns=ps.columns).to_csv(out / f'player_seasons_{season}_rows.csv', index=False)
    pd.DataFrame(changes).to_csv(out / 'usage_changes.csv', index=False)
    cur[['player_id', 'team', 'last_team', 'games_played', 'snap_pct']].to_csv(out / 'teams.csv', index=False)
    pd.DataFrame([(p, f, h) for p, (f, h) in ids.items() if p in set(cur.player_id)],
                 columns=['player_id', 'pfr_id', 'matched_by']).to_csv(out / 'matches.csv', index=False)
    r26 = reg[(reg.draft_year == season)]
    r26[~r26.player_id.isin(set(cur.player_id))][['player_id', 'name', 'pos', 'school', 'rd_drafted', 'pick_drafted',
                                                  'team_drafted']].to_csv(out / 'class_without_rows.csv', index=False)

    games = pd.read_csv(nv / 'games.csv')
    games = games[(games.season == season) & (games.game_type == 'REG') & games.home_score.notna()]
    rec = {}
    for g in games.itertuples():
        for team, mine, theirs in ((g.home_team, g.home_score, g.away_score), (g.away_team, g.away_score, g.home_score)):
            w, l = rec.get(team, (0, 0))
            rec[team] = (w + (mine > theirs), l + (mine < theirs))
    pd.DataFrame([(season, t, w, l, 'NONE') for t, (w, l) in sorted(rec.items())],
                 columns=['season', 'team', 'wins', 'losses', 'playoff_result']).to_csv(out / f'team_records_{season}.csv', index=False)

    print(f'new {season} rows: {len(new_rows)}; players with updated usage: {len(new_values)}; '
          f'ids shared by two players (skipped): {shared}')
    print(pd.read_csv(out / 'self_check.csv').to_string(index=False))


if __name__ == '__main__':
    main()
