# Hosting Platform Documentation

## Current Platform: GitHub Pages

This project is deployed using **GitHub Pages** with **GitHub Actions** for CI/CD. The static site is built with Eleventy and deployed automatically on every push to the `main` branch.

### Why GitHub Pages?

- **Zero cost** for public repositories
- **Built-in CI/CD** via GitHub Actions
- **Simple deployment**—no additional platform accounts required
- **Git-based workflow**—deploy on push to `main`
- **Custom domain support** with free SSL/TLS
- **Version control integration** keeps deployments auditable

### Deployment Architecture

```
GitHub Repository (main branch)
    ↓
GitHub Actions Workflow (.github/workflows/deploy.yml)
    ↓
Build Eleventy Site (npm run build)
    ↓
Deploy to GitHub Pages (_site/ directory)
```

### Site-root verification file (keep it)

`src/static/googleeb5f2ebb27afc761.html` is the Google Search Console ownership file, served at `/googleeb5f2ebb27afc761.html`. Never delete, edit or reformat it (a unit test pins its exact 53-byte content); removing it un-verifies the property.

### Content-Security-Policy (a `<meta>` tag)

GitHub Pages cannot send response headers, so the policy is a
`<meta http-equiv="Content-Security-Policy">` that `base.njk` (and the three
layout-less pages: `404`, `mermaid-sandbox`, `styleguide`) emit as a
placeholder. An Eleventy transform (`lib/csp.mjs`, wired in
`eleventy.config.mjs`) fills it in after each page renders, because inline
scripts are allowed by SHA-256 hash and the hash needs the final HTML.

- `script-src 'self'` plus one hash per inline script (the module list, the
  theme and path-prefix helpers, the optional Supabase config and GoatCounter
  loader, the dashboard module). No `'unsafe-inline'`, no `'unsafe-eval'`.
  Adding an inline script needs no change here; adding an inline event-handler
  attribute (`onclick=`, `onload=`) or a `javascript:` URL fails
  `npm run smoke:core` and `tests/unit/csp.test.js`.
- Optional origins appear only when their build variable is set:
  `SUPABASE_URL` (connect-src), `GOATCOUNTER_CODE` (`gc.zgo.at` script plus
  `<code>.goatcounter.com` for img and connect), `BUTTONDOWN_USERNAME`
  (`buttondown.com` in form-action). Always: `https://img.youtube.com`
  (thumbnails) and `https://www.youtube-nocookie.com` (frames).
- Page CSS that used to swap in through `onload=` now uses
  `data-deferred-style`, switched on by `src/assets/js/utils/deferred-styles.js`.
- Proof: `tests/unit/csp.test.js` (policy, no eval, every hash) and
  `tests/e2e/csp.spec.js` (every built page loads with the policy enforced and
  reports zero violations; Mermaid, Chart.js, the assistant and the video embed
  are exercised).

**What a meta policy cannot do.** `frame-ancestors`, `report-uri`, `report-to`
and `sandbox` are ignored in a `<meta>` tag, so none are set: the site cannot
forbid being framed and receives no violation reports. Only response headers
(an own domain behind a CDN) can do that. The policy also applies only after
the parser reaches the tag, so it is the first tag after `charset`.

**Residual gaps, stated plainly.**

- `style-src` keeps `'unsafe-inline'`. About 58 pages carry a page-scoped
  `<style>` block, 59 files use `style=` attributes (97 progress bars alone)
  and Mermaid injects styles at run time. Removing it was tried: it produced
  hundreds of violations. Style injection cannot run script, but it can
  restyle or exfiltrate through CSS selectors. Closing it is CSS work (move
  the blocks and attributes into classes).
- Hash allow-listing trusts every inline script in the built HTML. A content
  bug that lets markup through unescaped would still be allowed to add one.
- The Change Feed Playground (`/playground/`) is a separate app, copied in at
  deploy, with its own `<head>`. This policy does not cover it, and it loads
  its Supabase library from jsDelivr.
- The GoatCounter origins are taken from its public documentation and have not
  been exercised against a live counter (no `GOATCOUNTER_CODE` is set in
  the e2e build).

### Change Feed Playground (`/playground/`)

The interactive Change Feed Playground lives in `playground/` (imported from
the now-archived `sandgraal/Lets-Talk-CDC-Change-Feed-Playground`; its 785
commits up to `aef73b9` are joined to this repository's history by the merge
commit "chore(playground): graft the standalone playground's git history".
Those old commits use root-level paths, so drop the prefix to read them:
`git log aef73b9 -- assets/app.js`) and has its own
toolchain (Vite 8, React, TypeScript). It is a static app whose bundles in
`playground/assets/generated/` are committed, so `scripts/publish-playground.sh`
copies `index.html` (with the `__SITE_URL__` placeholder in its `<head>` filled
from `SITE_HOST` and `ELEVENTY_PATH_PREFIX`), `CDC_logo.png`, and `assets/` into
`_site/playground/` after the Eleventy build (used by `deploy.yml` and `linkcheck.yml`). Its CI
(`playground-preflight`, `playground-generated-bundles`, `playground-harness-nightly`)
runs with `working-directory: playground`. Root ESLint/Prettier ignore `playground/`.

The playground talks to Supabase from the browser (optional realtime sync and
saved scenarios); no CORS setup is needed. See `playground/docs/supabase-setup.md`.

## Setting Up GitHub Pages Deployment

### 1. Enable GitHub Pages

1. Go to repository **Settings → Pages**.
2. Under “Build and deployment”, select **GitHub Actions** as the source.
3. The workflow will automatically trigger on the next push to `main`.

### 2. Configure Environment Variables

Define these repository variables under **Settings → Secrets and variables → Actions → Variables**:

| Variable               | Description                                                  | Example                                                 |
| ---------------------- | ------------------------------------------------------------ | ------------------------------------------------------- |
| `SITE_HOST`            | Full URL where the site is hosted (no path)                  | `https://<owner>.github.io` or `https://yourdomain.com` |
| `ELEVENTY_PATH_PREFIX` | Path prefix for project pages; `/` when served from the root | `/letstalkcdc` or `/`                                   |

Moving to your own domain is a change to these two variables plus a few
GitHub settings; see [DOMAIN-MIGRATION.md](DOMAIN-MIGRATION.md).

### 3. Automatic Deployment

The site automatically rebuilds and deploys when:

- Changes are pushed to the `main` branch
- The workflow is manually triggered via the Actions tab

## No Serverless Requirement

GitHub OAuth-based progress sync has been removed. All journey progress is now tracked locally in the browser, so the legacy `migrateUser` function and associated serverless hosting are no longer needed. You can delete any residual function deployments and secrets tied to that flow.

## Optional Supabase Variables

Assistant 👍/👎 feedback is sent from the browser straight to Supabase's REST API with `fetch`. Both values are read at build time and are public by design (the key is the **publishable** key, limited by row-level security to `INSERT` on one table):

| Variable                   | Description                                                             |
| -------------------------- | ----------------------------------------------------------------------- |
| `SUPABASE_URL`             | Supabase project URL (for example `https://<project-ref>.supabase.co`)  |
| `SUPABASE_PUBLISHABLE_KEY` | Publishable key (`sb_publishable_...`) from Project Settings → API Keys |

Add both under **Settings → Secrets and variables → Actions → Variables** (not Secrets); `deploy.yml` passes them to the build. Never add a secret or service-role key. If either is omitted (local dev, forks), the assistant works as normal and feedback only queues in the visitor's `localStorage`.

## Migration from Netlify (If Needed)

If you previously hosted on Netlify:

1. ✅ **Static Site** – Already handled by GitHub Actions.
2. ✅ **Functions** – Remove the unused `migrateUser` function and related secrets.
3. ✅ **Environment Variables** – Keep only the optional Supabase variables listed above if you want assistant feedback stored.
4. ✅ **Cleanup** – Delete `netlify.toml` or function directories when no longer required.

## Custom Domain Setup (Optional)

### For GitHub Pages

1. Add a `CNAME` file to the repository root with your domain.
2. Configure DNS:
   - Apex domain: Add A records to GitHub’s IPs.
   - Subdomain: Add a CNAME record pointing to `<username>.github.io`.
3. Enable HTTPS in repository settings.

## Testing and Validation

Before considering a deployment complete:

1. ✅ Static site builds and deploys successfully.
2. ✅ All pages load correctly at the deployed URL.
3. ✅ Local progress persists across reloads (no authentication required).
4. ⚠️ (Optional) Assistant feedback reaches Supabase if `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` are set.

## CI failure runbook

When a GitHub Actions workflow fails:

1. **Inspect the failing job** in the Actions log. Note the workflow file under `.github/workflows/` and the step that failed.
2. **Reproduce locally** with the equivalent npm script (e.g. `npm run build`, `npm run smoke`, `npm run test`, `npm run lighthouse`). Most jobs map directly to a script in `package.json`.
3. **Check environment differences** — most commonly a missing `ELEVENTY_PATH_PREFIX` or `SITE_HOST` repository variable.
4. **If still stuck**, open an issue with links to the failing workflow run, log excerpts, and notes on what you tried.

## Costs

| Component              | Platform     | Cost                         |
| ---------------------- | ------------ | ---------------------------- |
| Static Site            | GitHub Pages | Free for public repositories |
| Optional feedback sync | Supabase     | Free tier available          |

## Decision Log

**Date**: 2025-11-01 (updated 2025-11-25)

**Decision**: Continue using **GitHub Pages** for static site hosting. Retire the `migrateUser` serverless function and GitHub OAuth flow—progress remains local by design.

## See Also

- [docs/SETUP.md](SETUP.md) – Full environment setup checklist
- [supabase/schema.sql](../supabase/schema.sql) – Schema for the optional assistant feedback table
