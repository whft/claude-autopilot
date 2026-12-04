---
name: discover-skills
description: Find repeated workflows in this project and turn them into small reusable Claude skills. Use when the user asks what skills to create, wants to automate a recurring task, or says they keep repeating the same instructions.
---

# Discover skills

Answer one question: based on this project and the patterns that keep repeating, what reusable skills should exist?

## Steps

1. Look for repetition: recent `git log` (the same kind of change again and again), the scripts and docs people re-explain, and instructions the user has pasted into more than one prompt this session.
2. Keep a candidate only if all hold: it is a repeatable inner-loop workflow, the model would not do it right unprompted, and it is longer than one line (one line belongs in `CLAUDE.md`, unreachable data in an MCP server).
3. For each keeper, propose a name, a one-line trigger description (the only part that costs context every session), and the steps.
4. Write each as `skills/<name>/SKILL.md` with frontmatter `name` and `description`. Keep the body under about 60 lines. Move reference tables, templates and long examples into sibling files and link them, so they load only when needed.
5. Create the ones the user approved, or all keepers if they asked you to just do it. Never overwrite an existing skill; extend it instead.
