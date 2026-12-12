---
name: testing
description: Test strategy for the Claude Usage Intelligence app. Covers unit tests for the pure analysis engine (Vitest), parser tests against per-version fixtures, data-layer integration tests on a temporary SQLite database, and IPC contract tests. Use when writing or running tests, adding a fixture, or deciding what a test should assert.
---

# Testing

Test what the product promises. Each layer below maps to a rule the app must keep.

| Layer           | Tool                      | What it proves                                                                           | Where                       |
| --------------- | ------------------------- | ---------------------------------------------------------------------------------------- | --------------------------- |
| Analysis engine | Vitest                    | Cost, signals, health, windows, and insights follow their rules                          | `tests/backend/analysis-engine/` |
| Parser          | Vitest + fixtures         | Each supported Claude Code version parses correctly; unknown input is skipped, not fatal | `tests/backend/importer/parser` |
| Data layer      | Vitest + temporary SQLite | Migrations apply; re-import is idempotent; user data survives; NULL stays NULL           | `tests/backend/store/` |
| IPC contract    | Vitest                    | Main-process handlers reject invalid input; the preload API matches the shared types     | `tests/backend/ipc/` (registration and trust), `tests/backend/domains/<domain>/` (handler logic) |

## Principles

1. **The analysis engine is pure.** Its functions take plain objects and return plain objects. No database, file system, or clock; pass `now` in. That keeps tests fast and easy to write.
2. **Fixtures are synthetic.** Never commit a real Claude Code history file. Use `tests/fixtures/sample-session-<version>.jsonl` as the template, and generate larger inputs with a builder.
3. **Assert the rule, not only the number.** Every metric has a certainty label and a rule. Test both.
4. **Test the honesty rules explicitly.** Each one gets its own test:
   - Unknown model → cost is NULL, and the session is reported as excluded, not priced by guesswork.
   - Missing signal (for example, no interruption data) → NULL with a reason, never 0.
   - Thin data (below the sample minimum) → withheld, with a note on what is needed.
   - Subscriber dollar figures → labelled `estimate`, not `measured`.
5. **Find the gaps with the graph.** When `graphify-out/graph.json` exists, `graphify query "tests for <module>"` shows which test files touch a module, and `graphify explain "<function>"` shows its callers. A function with callers but no test-file neighbour is the next test to write.
6. **Name tests after behaviour.** `"treats a missing interruption flag as unavailable, not zero"` says more than `"signals test 3"`.

## Setup

```bash
npm install -D vitest @vitest/coverage-v8
```

```typescript
// vitest.config.ts
import { defineConfig } from 'vitest/config'
import { resolve } from 'node:path'

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias: { '@shared': resolve(__dirname, 'src/shared') } },
        test: { name: 'backend', include: ['tests/backend/**/*.test.ts'], environment: 'node' }
      },
      {
        resolve: {
          alias: {
            '@renderer': resolve(__dirname, 'src/renderer/src'),
            '@shared': resolve(__dirname, 'src/shared')
          }
        },
        test: { name: 'frontend', include: ['tests/frontend/**/*.test.tsx'], environment: 'jsdom' }
      }
    ]
    // coverage: { provider: 'v8', include: ['src/analysis-engine/**'], thresholds: { lines: 90, branches: 85 } }
  }
})
```

```json
{
  "scripts": {
    "test": "vitest run",
    "test:watch": "vitest",
    "test:coverage": "vitest run --coverage"
  }
}
```

Check the Vitest config options against the installed version when you first set this up.

## Analysis engine

Build inputs with small factory functions, so each test shows only the field it cares about:

```typescript
// src/analysis/__tests__/fixtures.ts
export function turn(overrides: Partial<TurnInput> = {}): TurnInput {
  return {
    messageId: 'msg_1',
    model: 'claude-haiku-5-5',
    inputTokens: 100,
    outputTokens: 10,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    toolErrors: 0,
    ...overrides
  }
}
```

```typescript
// src/analysis/cost.test.ts
import { describe, it, expect } from 'vitest'
import { costForSession } from './cost'
import { turn } from './__tests__/fixtures'

describe('costForSession', () => {
  it('counts a streamed response once, however many blocks it has', () => {
    const turns = [turn({ messageId: 'msg_1' }), turn({ messageId: 'msg_1' })]
    const result = costForSession(turns, { priceTable })
    expect(result.inputTokens).toBe(100) // not 200
  })

  it('returns NULL and reports the session when the model has no price', () => {
    const result = costForSession([turn({ model: 'unknown-model' })], { priceTable })
    expect(result.costMicros).toBeNull()
    expect(result.reason).toMatch(/no price for unknown-model/)
  })

  it('labels API-equivalent cost as an estimate for subscription plans', () => {
    const result = costForSession([turn()], { priceTable, plan: 'subscription' })
    expect(result.certainty).toBe('estimate')
  })
})
```

`priceTable` is a test fixture you define alongside the factories. It is not provided by this skill.

Test the **boundaries** of every threshold: health groups, sample minimums, and budget alerts at 80% and 100%. Off-by-one errors are the most likely bugs here.

## Parser

- One fixture per Claude Code version, named `sample-session-<version>.jsonl`. They live in `tests/fixtures/`.
- Feed a fixture and check the normalised output. Test the parser directly, not through the UI.
- Every version's fixtures should cover:
  - a response split across several records (usage counted once)
  - a tool error, an interruption, and a rejected permission
  - an unknown record type (skipped and counted)
  - a truncated final line (left for the next read, not parsed)
  - a corrupt line in the middle (logged and skipped, while the rest of the file still imports)
- A new Claude Code version means a new fixture first. Write the failing test, then change the parser.

## Data layer

Each test opens a fresh in-memory database and runs the real migrations. Never test against a stored database file.

```typescript
// src/store/import.test.ts
import { describe, it, expect, beforeEach } from 'vitest'
import type Database from 'better-sqlite3'
import { openDatabase } from './db'
import { importFile } from './import'

let db: Database.Database
beforeEach(() => {
  db = openDatabase(':memory:')
})

it('importing the same file twice changes nothing', () => {
  importFile(db, fixturePath('sample-session-2.2.0.jsonl'))
  const before = snapshot(db)
  importFile(db, fixturePath('sample-session-2.2.0.jsonl'))
  expect(snapshot(db)).toEqual(before)
})

it('keeps user-owned data when the history is re-imported', () => {
  importFile(db, fixturePath('sample-session-2.2.0.jsonl'))
  setUserRating(db, sessionIdOf('sample-session-2.2.0.jsonl'), 'good')
  importFile(db, fixturePath('sample-session-2.2.0.jsonl'))
  expect(getUserRating(db, sessionIdOf('sample-session-2.2.0.jsonl'))).toBe('good')
})

it('keeps unavailable values NULL, not zero', () => {
  importFile(db, fixturePath('sample-session-no-interrupt-data.jsonl'))
  expect(getMetric(db, 'interruptions')).toBeNull()
})
```

`snapshot`, `setUserRating`, `getUserRating`, `getMetric`, `fixturePath`, and `sessionIdOf` are helpers you write for the tests. They are not part of the app.

Also test:

- migrations apply in order, and a failing migration leaves the version unchanged
- a corrupt line does not stop the rest of the file
- an interrupted import resumes from its checkpoint and finishes with the same result as an uninterrupted one

## IPC contract

- Call each main-process handler directly with invalid input: wrong types, out-of-range dates, unknown identifiers. Assert that it rejects. Renderer input is untrusted.
- Request schemas live in `src/shared/contract/<domain>.schema.ts`. Keep the handler-level tests on garbage input (exact coded results, `toBeNull` from the `parseX` wrappers, fixed error messages); `tests/shared/contract-schemas.test.ts` holds schema-level cases and the type-level checks that each schema agrees with its contract type.
- Check that the preload API's method names and argument types match the shared contract module. A mismatch should fail the build, not a runtime call.

## What not to test

- Layout and styling. Use accessibility checks and manual review for those.
- Third-party libraries such as better-sqlite3 and Electron themselves. Test how this app calls them.
- Exact wording of plain-language messages. Test that a reason exists and is non-empty, then review the wording by hand.
