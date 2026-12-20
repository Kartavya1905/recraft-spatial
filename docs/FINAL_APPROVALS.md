# Pending critical approvals (owner decision required)

#1-#3 are done (repo pushed 2026-12-19; backend and frontend deployed 2026-12-20, see `DEPLOYMENT.md`). #6 done 2026-12-20 (commits 4da12d3 + 08bde04, Space rebuilt, production E2E 2/2). #7 done 2026-12-20 (pushed 7f8d969, Space pinned to 977aea3, production E2E 4/4 incl. a real photo). #8 done 2026-12-20 (pushed ba999c2, Space pinned to 85a92d3, production E2E Edge 25/25 + Firefox 21/21). #4 and #5 are still pending.

| # | Action | Category | Why approval is needed | Safe alternative already done |
|---|---|---|---|---|
| 1 | **DONE:** repo `Kartavya1905/recraft-spatial` created by the owner; pushed | 3: publication | Publishing a repository | Local git commit with the noreply author; secret scan clean |
| 2 | **DONE:** backend on a free Hugging Face ZeroGPU Space (Docker is now paid on free accounts) | 3: public app on your account | Public deployment using your account | `Dockerfile` + `docs/DEPLOYMENT.md` ready; runs locally |
| 3 | **DONE:** frontend on Vercel Hobby (free), https://recraft-spatial.vercel.app | 3: public app on your account | Same | `next build` passes; CSP verified |
| 4 | Upload the demo video to YouTube/Vimeo | 3: publication | Publishing the final video | Script in `docs/DEMO.md`; b-roll in `media/demo-broll.webm`; screenshots in `docs/screenshots/` |
| 5 | Submit to Arbiter Hacks V1 (Theme Track) on Devpost by Dec 20, 9:00 PM PST | 3: final submission | Irreversible final submission | Full draft in `docs/SUBMISSION.md` (fill in the URLs first) |
| 6 | **DONE:** Publish the real-time spatial upgrade (docs/SPATIAL_AR.md): push `main` (Vercel redeploys the public site) and pin the HF Space to the new commit, in that order and back to back | 3: public deployment | Changes the live public app; the new frontend sends AR provenance fields the currently deployed API rejects, so both must update together | Committed locally only; all tests pass (pytest 68, Vitest 66, E2E 2/2, build OK); live site unchanged |
| 7 | **DONE:** Publish the one-bottle fix (EVALUATION.md §1): push `main` (Vercel redeploys) and pin the HF Space to the new commit, frontend first | 3: public deployment | Changes the live public app. The new API can return a `water` part that the old frontend rejects, so Vercel must update before the Space | Committed locally only; pytest 78, Vitest 74, E2E 4/4 locally, build OK |
| 8 | **DONE:** Publish the QA audit fixes (docs/qa/FULL_AUDIT.md): push `main` (Vercel redeploys) and pin the HF Space to the new commit (the API gains the per-project write lock, D-12). Either order works: both halves are backward compatible | 3: public deployment | Changes the live public app | Committed locally only; production E2E shows D-01, D-04, D-05, D-07, D-08 and D-11 still live; all suites pass locally against a production build (see docs/qa/REGRESSION_RESULTS.md) |

No financial approvals are needed: everything uses free tiers and open models.
