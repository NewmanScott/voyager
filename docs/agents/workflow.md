# Build workflow

How a ticket from #2 (the MVP plan) gets from issue to production. One ticket at a time, in blocking order.

1. **Branch.** Create a git worktree for the ticket at `../voyager-wt-<n>` from `build/mvp` (the integration branch), on branch `ticket/<n>-<slug>`. `build/mvp` must equal `origin/main` before you start. Done when the worktree's `HEAD` is `origin/build/mvp`.
2. **Build test-first** with `/tdd`, scoped to the ticket. Post any decision made before the build (a deferral, a fallback, a stub until a later ticket) as a comment on the issue first, so the implementer and the Spec reviewer both read it there. A requirement that can't be met is raised on the issue, never edited out of `docs/spec/` (CODING_STANDARDS §12). Read the next tickets in the graph so you know where this one stops. Done when `npm run check` passes (set `API_BASE_URL`; `.env` from `.env.example` does it) and the feature works once against `npm run dev`, and that dev server is stopped (a leftover one holds the port and locks the worktree).
3. **Merge to `build/mvp`** with `--no-ff`.
4. **Review** with `/code-review` from the pre-merge `build/mvp` commit: the Standards axis reads `CODING_STANDARDS.md`; the Spec axis reads the ticket and `docs/spec/`. The spec wins where the two disagree. Done when every finding is fixed or explicitly kept with a reason.
5. **Fix** the findings on a branch `fix/<n>-review` from `build/mvp`, test-first for behaviour changes, then merge it back. Nobody reviews this branch, so check it yourself against `docs/spec/`. Done when every finding is fixed, and every passage in `docs/spec/` that describes behaviour the fix changed matches the code and is listed under **Spec changes**.
6. **PR.** Push `build/mvp` and open a PR to `main` titled after the ticket, with `Closes #<n>`, a **Spec changes** section (CODING_STANDARDS §12) and the `/pr` template. Done when CI is green.
7. **The owner merges.** Agents never merge to `main`. Render deploys `main` after CI passes.
8. **Verify live.** Run `npm run smoke:live -- <merged-sha>` (in the background: it waits for the deploy). The smoke output lists every event: check the ticket's own event there, and pass `--url` when the ticket needs a different Target. Done when it passes, and the ticket's own behaviour works against the live API. Then fast-forward `build/mvp` to `origin/main`.
9. **Clean up**, in this order: stop any dev server still running in the worktree (it locks the folder), `git worktree remove ../voyager-wt-<n>`, delete the local `ticket/<n>-*` and `fix/<n>-review` branches, and delete a remote branch only if `git ls-remote --heads origin <branch>` lists it. Done when `git worktree list` shows only the main checkout and `git branch` lists no `ticket/` or `fix/` branch.

Deployment details: `docs/deployment.md`. Spike findings that constrain config (proxy hops, probe location): `docs/spikes/0001-render-network-feasibility.md`.
