# QA evidence

- `screens/`: 44 compressed screenshots from the final local runs: `<browser>-<viewport>-<page>.jpg` for 320, 375,
  768 and 1440 px in Edge and Firefox, plus `1-…`/`4-…` from the one-bottle phone run. Every viewport was tested; this
  is a representative subset kept small for the repository. The "N" bubble is the Next.js dev-mode indicator.
- `logs/`: concise test output. `final-e2e-prodbuild-*.log` is the release gate (local production build).
  `final-e2e-{edge,firefox}.log` is the same suite on the dev server. `e2e-production-*.log` covers the live site.
  `e2e-webkit.log` shows why WebKit could not start. Local user paths are redacted.
- Playwright traces are kept only for failures (`trace: retain-on-failure`) in the git-ignored `frontend/test-results*`
  folders, so they never reach the repository.
