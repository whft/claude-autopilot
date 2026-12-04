---
name: prune-setup
description: Audit Claude Code setup (CLAUDE.md files, rules, skills, MCP servers, hooks) and delete what the model would work out on its own. Use when the user asks to prune, slim down, clean up or audit their Claude setup, context bloat or usage burn.
---

# Prune setup

Golden Deletion Rule, applied to every instruction, skill, rule, hook and server: **would the current model have worked this out on its own? If yes, delete it.** Each model generation turns yesterday's handholding into dead weight.

## Steps

1. Measure first:
   - `/context`: tokens that load every session, by source.
   - `/usage`: what the 5-hour window is spent on (long chats, subagents, parallel sessions).
   - `/doctor`: broken config, duplicate or shadowed settings.
2. Inventory: `~/.claude/CLAUDE.md`, `~/.claude/rules/*.md`, project `CLAUDE.md` files, enabled plugins, MCP servers, settings hooks.
3. Delete anything that restates default behavior, describes what the repo already shows (stack, layout, package scripts), or belongs to a finished task.
4. Place each survivor on the cheapest rung that works:
   1. **Prompt**: unclear output, needed once. Say it in that prompt (free).
   2. **CLAUDE.md**: an always-true, non-obvious quirk, one short line (costs every turn).
   3. **Skill**: a repeatable workflow or long guide (costs only its description until used; split big ones into progressive files).
   4. **MCP server**: only for information Claude cannot reach any other way.
5. Eval expiry: for each check, test or hook that guards a model weakness, ask whether the current model still fails it. A check that now passes trivially gets retired or tightened to where the model still struggles.
6. Show a table of item, keep / move (rung) / delete, one reason each. Change nothing until the user agrees, unless they asked you to just do it.
7. Verify after the change:
   - `/context` shows the always-on count dropped;
   - `/doctor` is clean;
   - `claude --safe-mode` on a sample task behaves the same, which proves nothing deleted was load-bearing.
