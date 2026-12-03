---
name: prune-setup
description: Audit Claude Code setup (CLAUDE.md files, rules, skills, MCP servers, hooks) and delete what the model would work out on its own. Use when the user asks to prune, slim down, clean up or audit their Claude setup or context bloat.
---

# Prune setup

One test for every instruction, skill, rule and server: **would the current model have worked this out on its own? If yes, delete it.**

## Steps

1. Inventory what loads every session: `~/.claude/CLAUDE.md`, `~/.claude/rules/*.md`, the project's `CLAUDE.md` files, enabled plugins, MCP servers, settings hooks. Run `/context` to see what each costs in tokens.
2. For each line or item, ask the test above. Delete when it:
   - restates default behavior (write clean code, follow conventions, be concise);
   - describes what the repo already shows (stack, folder layout, scripts in package.json);
   - is a one-off note for a task that is finished.
3. Place each survivor on the lowest rung that works:
   1. **One-off prompt**: needed once; say it in the prompt that needs it.
   2. **Minimal CLAUDE.md**: a timeless personal preference the model can't infer.
   3. **On-demand skill**: a repeatable workflow; costs only its description until used.
   4. **MCP server**: only when the data is otherwise unreachable.
4. Show the user a table of item → keep / move (to which rung) / delete, with one reason each. Change nothing until they approve.
5. After the changes, verify:
   - `/context` shows the always-on token count dropped;
   - `/skill-doctor` reports no broken or overlapping skills;
   - `/doctor` is clean;
   - `claude --safe-mode` behaves the same on a sample task, which confirms nothing deleted was load-bearing.
