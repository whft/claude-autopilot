---
name: maintenance-routines
description: Propose single-sentence maintenance routines tailored to the current repository (remove dead code from deleted features, add tests for uncovered modules, merge duplicated logic). Use when the user asks for maintenance tasks, cleanup routines, tech-debt chores or recurring upkeep for this repo.
---

# Maintenance routines

Write routines a single agent can run in one session. No multi-agent swarms.

## Steps

1. Read the repo enough to ground each routine: recent `git log` for removed or renamed features, the test layout and which source modules have no test file, and near-duplicate functions (similar names, copied blocks).
2. Write 3 to 7 routines. Each one is **one sentence** naming a concrete target and a check that can fail, for example:
   - "Remove the code paths still referencing the deleted `legacyExport` feature in `src/export/`, then run `npm test`."
   - "Add focused tests for `src/billing/proration.ts`, which has no test file, covering the month-boundary cases."
   - "Merge the duplicated date parsing in `api/utils.ts` and `web/lib/dates.ts` into one helper, keeping both call sites' behavior."
3. Drop any routine you couldn't ground in a file you actually saw.
4. Rank them by value over risk and present the list. Run one only when the user picks it. To make it recurring, point the user to `/schedule`.
