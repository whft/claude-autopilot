# autopilot

A Claude Code mod that runs your workflow from plain-English prompts, with no slash commands.

- **Router**: classifies each prompt as `FAST_QA`, `SURGICAL`, `ARCHITECT`, `BUILD`, `DEBUG` or `CREATIVE` (local heuristics first, then a Haiku classifier for ambiguous prompts). Your typed text is never rewritten: a short mode directive rides as a separate context block.
- **Model routing**: ARCHITECT → `planModel` (opus); BUILD/SURGICAL/DEBUG → `buildModel` (sonnet); FAST_QA → `qaModel`; after `maxRetryWarning` failed checks in a row it switches to `escalateModel` by itself. Generic subagents that name no model go to `subagentModel`. Silent downgrades show a ↓ badge.
- **Plan, then build, by itself**: in ARCHITECT the model writes a short brief (goal, constraints, pass/fail evals, non-goals) with edits locked. If the brief ends without a question it is approved automatically and building starts on `buildModel`; if it asks something, it waits for your answer. You can still approve by typing "looks good" or pressing `Approve plan`. Turn off with `autoApprovePlan`.
- **Secrets fence**: Read/Edit/Write/MultiEdit/Bash calls that touch `.env`, `.env.*`, `*.pem`, `*.key`, `id_rsa*`, `id_ed25519*`, `.aws/credentials` or `.npmrc` are refused, symlinks resolved first; `.env.example`, `.env.sample` and `.env.template` stay allowed. Any error in the check refuses the call. Toggle with `guardSecrets`.
- **Fresh-session handoff**: after `maxRetryWarning` failed checks in a row it escalates the model, prints a structured handoff (goal, failing check, files touched, commands already tried), and copies it to your clipboard. The same text sits in Details with a `Copy handoff` button. It clears when a check passes.
- **Subagent watch**: generic subagents run on `subagentModel`; Details counts them per prompt and the receipt warns past five.
- **Destructive shell gate**: `rm -rf`, force push, `reset --hard`, `git clean -f`, `DROP TABLE` and deletes outside the project ask you first; if the check itself fails, the command is refused.
- **Auto-verify**: after unverified edits in BUILD/DEBUG, it queues at most `maxAutoVerifyLoops` follow-ups that run the checks.
- **Warnings**: context above `compactWarnPct`, and a fresh-session hint if failures continue even on the escalation model.
- **UI**: one quiet line above the prompt (`Build  sonnet   ✓ Verified`) colored by mode from your theme, with buttons only when there is something to do. `Details` opens a pane with a plain status sentence, edited files, grouped model requests, and each setting as a row with an On/Off button. A one-line receipt (`✓ Verified. Edited 2 files in 12s on sonnet.`) appears only on turns that edited files or ran a check. Plan mode holds until you approve, paste an error, or say "never mind" / "new task".
- `/pilot` opens Details; `/pilot pause` and `/pilot resume` toggle routing.
- Bundled on-demand skills (zero context cost until used): `prune-setup` (Golden Deletion Rule, Prompt, CLAUDE.md, Skill, MCP ladder, eval-expiry check, `/context` `/usage` `/doctor` `claude --safe-mode` audit), `maintenance-routines` (single-sentence, single-agent upkeep routines), `discover-skills` (turn repeated workflows into small progressive-disclosure skills).

Repository: https://github.com/whft/claude-autopilot

The plugin is named `autopilot` (Claude Code reserves plugin names starting with `claude-`).

## Install

From GitHub, at the prompt of a Claude Code terminal session:

```
/plugin install autopilot --marketplace whft/claude-autopilot
```

Answer `y` to add the marketplace, then pick the user scope so it loads in every project.

From a shell:

```
claude plugin install autopilot --marketplace whft/claude-autopilot
```

In the desktop app: click + next to the prompt box, then Plugins, Add marketplace with `whft/claude-autopilot`, then Add plugin.

### From a local clone

```
git clone https://github.com/whft/claude-autopilot
claude --plugin-dir ./claude-autopilot
```

`--plugin-dir` loads it for that session only. To keep it, install from the clone:

```
claude plugin marketplace add ./claude-autopilot
claude plugin install autopilot@spleened --scope user
```

## Settings

Plugin options are in `/config`, or under `pluginConfigs.autopilot` in `~/.claude/settings.json`. Toggles flipped in the band or the Details pane persist across sessions.

## Development

```
claude plugin validate --strict .
claude plugin test .
```
