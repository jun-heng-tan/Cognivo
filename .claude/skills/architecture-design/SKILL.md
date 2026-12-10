---
name: architecture-design
description: Helps reason through an architectural design question for Cognivo, such as process boundaries, data flow, module structure, storage or IPC design. Use when the user asks how something should be structured, wants options and trade-offs, or is choosing between approaches. Not for routine implementation.
---

# Architecture design

Help the user decide how something should be built. Give a recommendation, not a survey.

## Process

1. **State the question and constraints** in two or three lines. Name what is fixed (local-first, main process owns files, database and analysis, honest data labels, performance budget) and what is open.
2. **Check what exists.** Read `docs/architecture/` (`Architecture.md`, `Technical_Architecture.md`, `Database.md`). Run `graphify query "<topic>"` for the code involved. Do not propose something the code or docs already settle.
3. **Give two or three real options.** For each: how it works, what it costs, and what it makes harder later. Drop options that violate a fixed constraint.
4. **Recommend one** and say why in a few sentences, including the main risk and what would change your mind.
5. **Offer to record it** only if the choice would be costly to reverse or easy to forget. Add a short note to the matching file in `docs/architecture/` (context, decision, consequences). Do not create a record for small choices.

## Quality attributes to weigh

Privacy and local-first operation, data honesty (NULL with a reason, certainty labels), import correctness and idempotence, performance on large histories, testability of the pure analysis engine, and simplicity.

## Rules

- Prefer the simplest design that meets the constraints. Say so when the answer is "keep what we have".
- Keep the main-process / renderer boundary and the typed IPC API intact unless the question is about changing them.
- If the answer depends on a product decision, ask the user instead of guessing.
