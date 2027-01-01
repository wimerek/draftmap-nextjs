# Test the static build on your PC (Windows, PowerShell)

Use this to click through the new static version of DraftMap yourself, without waiting for
Vercel to unpause. Nothing here changes your live site or your Google Sheet. It takes about 15
minutes the first time. Every command below is typed into **PowerShell**, one line at a time.

## 0. Before you start

1. Open **PowerShell** (Start menu, type `PowerShell`, Enter).
2. Go to the project folder:
   ```
   cd C:\Dev\draftmap-nextjs
   ```
3. Check there is nothing unsaved:
   ```
   git status
   ```
   You should see `nothing to commit, working tree clean`. If it lists changed files, **stop**
   and tell Claude. Do not continue, because the next step could overwrite them.
4. Check Node is installed and recent:
   ```
   node -v
   ```
   It should print `v24` something. Any v20 or newer is fine.
5. Check your `.env.local` file exists:
   ```
   Test-Path .env.local
   ```
   It should print `True`. If `False`, copy `.env.local.example` to `.env.local` and put your
   Google Sheet ID after `SHEETS_SPREADSHEET_ID=`.

## 1. Get the new code

```
git fetch origin
git checkout claude/project-thread-2rzhe1
git pull
npm install
```

(`npm install` can take a minute. Warnings in yellow are normal.)

## 2. Build it

```
npm run build
```

This takes 2 to 5 minutes. **Good signs** in the output:

- Three lines starting `[snapshot]`, like `[snapshot] players: 4795 rows`.
- Many lines starting `[draft-data]`.
- Near the end: `Generating static pages (4940/4940)` and a table of routes.

**Bad sign:** the build stops with a red error mentioning `[snapshot]`. Copy the error text and
send it to Claude. That is the safety check refusing a bad Google read, which is what it is for.

## 3. Start it

```
npm run start
```

Leave this window open. It says `Ready` and `http://localhost:3000`.

## 4. Click through in Brave

Open Brave and use the addresses below. For each one, say whether it looks and behaves the same
as the live site did.

1. **http://localhost:3000/draft** : should jump to the 2022 chart.
   - Wait for the dots. Press the animation player (projected to drafted) and let it run.
   - Hover a few dots, click one to open the player card, close it.
   - Use the class switcher: 2024, then 2026, then back to 2022.
   - Try one filter (a position or a round) and clear it.
   - Use the search box: type `jefferson`, pick a result, check it jumps to the right class.
2. **Check the data really is static.** Press **F12** in Brave, click the **Network** tab,
   press **Ctrl+R**. In the filter box type `data/draft`. You should see `2022.json` and
   `2022-scored.json`, both status 200. You should **not** see `/api/draft` requests. (If you see
   `/api/draft`, tell Claude.)
3. **http://localhost:3000/players/drake-london** : standalone player card. Click around it.
4. **http://localhost:3000/players/justin-jefferson** : should end up at `.../justin-jefferson-wr`.
5. **http://localhost:3000/draft/2022/wr** : the position page (headline, capsules, class table).
6. **http://localhost:3000/players** : table of the 2026 class. Sort a column, filter by position,
   click a name. Then **http://localhost:3000/players?year=2024** and click the year buttons.
7. **http://localhost:3000/about** : scroll to the money chart (Sankey), click its year buttons.
8. **http://localhost:3000/players/not-a-real-player** : should show a "not found" page.
9. **http://localhost:3000/sitemap.xml** : should list pages, no error.

Things worth reporting even if small: a blank chart, dots in the wrong place, a number that
looks different from the live site, a card that will not open, anything slow or flickering.

**Live mode:** there is nothing to click. The only live-draft switch in the app (the "Hide
Drafted" button) is hidden in the current site, so it was never reachable. Claude will cover
draft-weekend updates in a later step.

## 5. Stop and put things back

1. In the PowerShell window running the server, press **Ctrl+C**. If it asks, type `Y`, Enter.
2. Build can modify one tracked file. Reset it:
   ```
   git checkout -- data/search-index.json
   git status
   ```
   It should say `nothing to commit, working tree clean`.
3. Return to your normal branch:
   ```
   git checkout main
   ```

You are back where you started. Tell Claude what you saw.
