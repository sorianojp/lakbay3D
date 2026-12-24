# Lakbay 3D — Agent Instructions

This repository is self-contained and portable across devices. Its long-term project memory lives directly inside `./memory/`.

## Before Starting Any Task
Read:
1. `memory/memory.md` — architecture overview, current state, and key conventions
2. `memory/decisions.md` — past architectural and UX decisions
3. `memory/known-issues.md` — known quirks, edge cases, and open backlog
4. The 2–3 most recent files in `memory/logs/`

If a note in `memory/` conflicts with the code, trust the code and update the note.

## Project Rules
- Strict **1:1 real-world metric scale**: `1 Three.js unit = 1.0 meter` in local WGS84 ENU coordinates (`+X = East`, `+Y = Up`, `+Z = South`).
- Keep all configurable endpoints, scale constants, and starting coordinates centralized in `src/config.ts`.
- Never commit `.env`, API keys, or secrets (the default stack runs with zero paid API keys).
- Run `npm run build` (`tsc && vite build`) to verify zero TypeScript or bundle errors before finishing a task.

## After Finishing a Task
1. Write a short log entry in `memory/logs/YYYY-MM-DD-<short-task>.md` (who, what changed, files touched, build/test result, next steps).
2. Update `memory/memory.md` under `## Current State` if behavior or architecture changed.
3. Append any new architectural/UX decisions to `memory/decisions.md` and update `memory/known-issues.md` as needed.
