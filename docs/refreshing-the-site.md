# Refreshing the site after you change the Google Sheet

The site is now prebuilt. That means a change you paste into the Google Sheet does **not** show
up by itself. It appears after the next *deploy* (Vercel rebuilds the site from the Sheet, about
2 to 4 minutes). This replaces the old "wait 5 minutes and reload twice".

You can trigger a deploy three ways. Set up the first two once.

## One-time setup (about 10 minutes, do it after Vercel unpauses on Jan 4)

### A. Make a Deploy Hook in Vercel
1. Go to **vercel.com**, open your **draftmap-nextjs** project.
2. Click **Settings** (top bar), then **Git** (left menu), then scroll to **Deploy Hooks**.
3. Name: `sheet-refresh`. Branch: `main`. Click **Create Hook**.
4. A URL appears (starts with `https://api.vercel.com/v1/integrations/deploy/`). **Copy it.**
   Treat it like a password: anyone with it can trigger builds. If it ever leaks, delete the
   hook here and make a new one.

### B. Let the Ignored Build Step stop blocking it
Your project currently skips builds when only the weekly backup files changed. That rule also
skips builds started by a Deploy Hook, so the hook could silently do nothing.
1. Same Settings page, left menu **Build and Deployment**.
2. Find **Ignored Build Step**. Set it to **Automatic** (the default) and click **Save**.

Builds no longer use any server CPU, so it is safe to build on every push now.

### C. Give GitHub the hook (so the scheduled rebuild works)
1. Go to **github.com/wimerek/draftmap-nextjs**, click **Settings**, then **Secrets and
   variables**, then **Actions**.
2. Click **New repository secret**. Name: `VERCEL_DEPLOY_HOOK_URL`. Value: paste the URL from A.
   Click **Add secret**.

## Day to day

**After you paste into the Sheet:** paste the hook URL into your browser's address bar and press
Enter (bookmark it as "Refresh DraftMap"). You get a small message back. Wait 2 to 4 minutes,
then reload the site. Check progress under **Deployments** in Vercel. If the deployment shows
**Error**, the site keeps serving the previous version. Open the failed deployment's log: the
build refuses to publish a bad or partial Sheet read, and the message says which tab.

**Automatic backup:** every Monday at 09:00 UTC (about 4 or 5 AM US Eastern) GitHub triggers the
same hook. The Monday 06:00 UTC weekly backup also redeploys when its files change.

**To rebuild from GitHub instead of the hook URL:** go to the repo, **Actions** tab, **Rebuild
site**, **Run workflow**.

## Draft weekend (late April)
During the draft, results should appear within minutes. Claude will handle this as step 5 before
April (a short-interval rebuild for those few days, or a small live endpoint). Until then, use
the hook URL after each batch of picks you enter.

## Things that are the same as before
- The weekly Monday backup, outcome scores and search index jobs are unchanged.
- Share-image previews (the card shown when someone posts a player link) are still made on
  demand the first time a link is shared, and are re-made after each deploy.
