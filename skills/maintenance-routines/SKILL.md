---
name: maintenance-routines
description: Propose single-sentence maintenance routines tailored to the current repository (remove dead code from deleted features, add tests for uncovered modules, merge duplicated logic). Use when the user asks for maintenance tasks, cleanup routines, tech-debt chores or recurring upkeep.
---

# Maintenance routines

Each routine is one sentence a single agent finishes in one session. No swarms.

## Steps

1. Ground them in the repo: recent `git log` for removed or renamed features, source modules with no test file, near-duplicate functions.
2. Write 3 to 7 routines, one sentence each, naming a concrete target and a check that can fail:
   - "Remove the code still referencing the deleted `legacyExport` feature in `src/export/`, then run `npm test`."
   - "Add tests for `src/billing/proration.ts`, which has none, covering month boundaries."
   - "Merge the duplicated date parsing in `api/utils.ts` and `web/lib/dates.ts` into one helper without changing either caller's behavior."
3. Drop any routine you could not ground in a file you actually read.
4. Guardrails: one agent, one routine at a time, never overlapping edits on the same files, no spawning helpers to parallelize. A routine that needs more than one session gets split or dropped.
5. Rank by value over risk and present the list. Run one when the user picks it, or run the top one if they asked you to just do it. For recurring runs, point to `/schedule`.
