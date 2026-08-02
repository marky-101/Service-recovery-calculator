# Service recovery assessment

A simple, browser-only RTO/RPO decision-support calculator for NHS continuity workshops. The five-step assessment is written for non-technical staff and produces a draft recommendation in around 5–7 minutes.

Assessment format 2.0 stores drafts only in the user's browser, migrates version 1 drafts and supports local JSON export/import and print-to-PDF reporting. It is not NHS England certification and must be reviewed through local business continuity, IT/DR and clinical-safety governance.

## Run locally

```bash
pnpm install
pnpm dev
```

## GitHub Pages

The workflow in `.github/workflows/deploy-pages.yml` builds a static copy and deploys it to GitHub Pages whenever `main` changes. The generated site is written to `pages-dist` and contains no server-side assessment storage.

Before the first deployment, open **Settings → Pages** in GitHub and set **Source** to **GitHub Actions**.
