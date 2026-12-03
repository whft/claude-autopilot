# autopilot

A Claude Code mod that runs your workflow from plain-English prompts, with no slash commands.

- **Router**: classifies each prompt as `FAST_QA`, `SURGICAL`, `ARCHITECT`, `BUILD`, `DEBUG` or `CREATIVE` (local heuristics first, then a Haiku classifier for ambiguous prompts). Your typed text is never rewritten: a short mode directive rides as a separate context block.
- **Model routing**: ARCHITECT → `planModel` (opus); BUILD/SURGICAL/DEBUG → `buildModel` (sonnet); FAST_QA → `qaModel`; `[Escalate Opus]` → `escalateModel`. Generic subagents that name no model go to `subagentModel`. Silent downgrades show a ↓ badge.
- **Plan Write Lock**: in ARCHITECT, Write/Edit/MultiEdit/NotebookEdit are refused until you approve ("looks good", "build it", or `[Approve & Build]`).
- **Destructive shell gate**: `rm -rf`, force push, `reset --hard`, `git clean -f`, `DROP TABLE` and deletes outside the project ask you first; if the check itself fails, the command is refused.
- **Auto-verify**: after unverified edits in BUILD/DEBUG, it queues at most `maxAutoVerifyLoops` follow-ups that run the checks.
- **Warnings**: context above `compactWarnPct`, and `maxRetryWarning` failed turns in a row.
- **UI**: a one-row band above the prompt, a Details pane, and a one-line receipt under each answer.
- `/pilot` opens Details; `/pilot pause` and `/pilot resume` toggle routing.
- Bundled on-demand skills: `prune-setup`, `maintenance-routines`.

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
