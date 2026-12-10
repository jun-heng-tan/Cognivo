---
name: claude-code-history
description: Format reference for the Claude Code session history files (JSONL under ~/.claude/projects) that the importer and parser read. Use when writing or testing the parser, normaliser, or importer, when a Claude Code version changes the format, or when deciding which fields feed cost, signals, or skill attribution.
---

# Claude Code history format

Reference for the parser in this project. It describes the **observed** format, not a documented contract. Claude Code can change it between versions, so the parser must check fields and degrade gracefully.

**Evidence base:** 20 `.jsonl` files on one machine (12 session files, 8 subagent files), all written by Claude Code `2.1.308` (October 2026), about 2,200 records, all valid JSON, two models (`claude-haiku-5-5`, `claude-sonnet-5-5`). Still one version and one machine: re-check before relying on any "always" below. Regenerate field counts with `scripts/survey-history.mjs`.

Fixtures: `tests/fixtures/sample-session-<version>.jsonl` (see the parser checklist below). They are synthetic. Real files contain full prompts, replies, and thinking text, so never commit real history files.

## Location

```
~/.claude/projects/<encoded-cwd>/<sessionId>.jsonl
```

- One file per session. The filename without `.jsonl` equals `sessionId` on every record.
- `<encoded-cwd>` is the working directory with `/` replaced by `-`, for example `/Users/x/Documents/Foo` becomes `-Users-x-Documents-Foo`. The encoding is lossy because real folder names can contain `-`. Read `cwd` from the records instead.
- Subagent files live at `<encoded-cwd>/<sessionId>/subagents/agent-<agentId>.jsonl`, with a sibling `agent-<agentId>.meta.json` (`agentType`, `toolUseId`, `spawnDepth`, `model`, `finished`). Their records have `isSidechain: true`, an `agentId`, and the parent `sessionId`. Their usage is not in the parent file, but the parent's `cost-state` totals include it.
- Records are UTF-8, one JSON object per line. Timestamps are ISO-8601 UTC with milliseconds.

## Record types

| `type`                                                 | Count in sample | Parser use                                                                                 |
| ------------------------------------------------------ | --------------- | ------------------------------------------------------------------------------------------ |
| `assistant`                                            | 113             | **Core.** Model, usage, tool calls, skill attribution, stop reason                         |
| `user`                                                 | 83              | **Core.** Human prompts (string content) and tool results (list content)                   |
| `attachment`                                           | 152             | Context attachments. Probably skip                                                         |
| `system`                                               | 16              | `subtype: turn_duration` closes a turn. Also `local_command`, `away_summary`               |
| `cost-state`                                           | 11              | Session cost summary from Claude Code (see Cost)                                           |
| `ai-title`                                             | 21              | Session title                                                                              |
| `last-prompt`                                          | 36              | Last prompt pointer. Not needed for metrics                                                |
| `file-history-snapshot` / `file-history-delta`         | 19 / 8          | File backups for undo. Not needed for metrics                                              |
| `mode` / `permission-mode`                             | 37 / 37         | Session mode settings                                                                      |
| `atis-latch`                                           | 35              | Undocumented. Ignore unless a need appears                                                 |
| `queue-operation`                                      | 28 (later survey) | Queued input. Holds content. Skip                                                        |
| `api-request`, `api-request-shape`, `api-request-blob` | 41 / 6 / 76     | Internal request metadata and blobs. **Never store the blobs** (they hold request content) |

Unknown `type` values must be skipped and counted, not treated as errors.

## Turns and links

- Records link through `uuid` and `parentUuid`. Every `parentUuid` in the sample resolved to a record in the same file.
- **Human prompt:** a `user` record with `origin.kind == "human"` and `turnOrigin == "human"` (string content). String content alone is not enough: other string records are command wrappers (start with an XML-like tag) or `isMeta`. `origin.kind` `peer` and `task-notification` are not human. List-content `text` user records are all `isMeta: true` (injected context), so they are not prompts.
- **Turn end:** `system` with `subtype: "turn_duration"` (`durationMs`, `messageCount`). This is the closest thing to a turn boundary in the data.
- `isSidechain` is `false` in session files and `true` in subagent files.

## Assistant records and duplicates (important for cost)

One API response produces **several records**, one per content block. In the sample:

- 119 assistant records share 42 unique `message.id` values. Groups of up to 14 records were seen.
- Records in a group share the same `message.id`, and **their `usage` was identical in every group checked (191 groups, 0 exceptions, none spanning files)**. A record written while the response is still streaming can still carry partial counts, so the importer keeps the highest value of each usage field per `message.id` (MAX).
- Each record carries one block: `apiBlockIndex` is 0, 1, and so on.

**Rule:** count `usage` once per `message.id`. Keep every block's content (tool calls, text) from all records in the group.

Block types: `thinking`, `tool_use`, `text`. Thinking and text contain conversation content. Derive metrics and drop the content.

`usage` fields: `input_tokens`, `output_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`, `output_tokens_details.thinking_tokens`, `server_tool_use` (web search and fetch counts), `service_tier`, `speed`, `cache_creation` (1-hour and 5-minute split), `iterations`.

`stop_reason` values: `tool_use`, `end_turn`. It was never null in this version, including on intermediate blocks.

`requestedModel` and `message.model` were both `claude-haiku-5-5`. `effort` was `medium` or `high`.

## Tool results and interruptions

- Tool results appear as a `user` record with list content of `type: "tool_result"` (`tool_use_id`, `is_error`, `content`).
- `is_error: true` appeared 3 times. Use it for the **tool error** signal.
- `toolUseResult` (on user records) holds `stdout`, `stderr`, `interrupted`, `isImage`, `noOutputExpected`. The `interrupted` flag is a **structured** interruption signal for shell tools. It was `false` on 96 records and absent on the rest; `true` was never seen, so the signal is unproven.
- Do not detect interruptions from text. Text search gave false positives because these transcripts discuss the same words.

## Permissions

- `user.permissionDecision` holds `decision` (`accept` or `reject`), `source` (`config`, `user_temporary`, `user_reject`), and `reasonType` or `reasonCode`.
- A reject appears as a structured decision, so use that rather than text. Two rejects seen in 210 decisions: one with `source: "user_reject"` (a human rejection) and one with `source: "config"`, `reasonType: "classifier"` (an automatic denial).
- Treat `source == "user_reject"` as the **rejection** signal (spec §10 open item). A classifier reject is not a human rejection.

## Skill and tool attribution

- `assistant.attributionSkill` names a skill on 43 records (values seen: `prototype`, `grill-with-docs`, `architect`, `domain-modeling`, and others). Null otherwise.
- `attributionMcpServer` / `attributionMcpTool` appeared on 2 records (an MCP docs connector).
- Tool names on `tool_use` blocks: `Edit`, `Bash`, `Skill`, `Read`, `Write`, `WebFetch`, `WebSearch`, `AskUserQuestion`, and MCP tools named `mcp__<server>__<tool>`.

These give skill usage counts (F11). Cost per skill would need a turn-to-skill mapping that the data does not state directly. Treat it as **inferred**.

## Cost

- `cost-state` gives Claude Code's own session totals: `totalCostUSD`, `totalAPIDuration`, `totalToolDuration`, `totalLinesAdded`, `totalLinesRemoved`, `totalDuration`, `startTime`, and `hasUnknownModelCost`.
- `modelUsage` per model holds `inputTokens`, `outputTokens`, `cacheReadInputTokens`, `cacheCreationInputTokens`, `webSearchRequests`, `thinkingTokens`, and `costUSD`. It was **empty in 3 of 11** records.
- 16 `cost-state` records across 10 of 12 session files (1 or 2 per file). The last record had the highest `totalCostUSD` in 10 of 10 files, so take the latest per `sessionId`. Subagent files have none: the parent total includes subagent usage, so never add subagent usage on top of it.
- `hasUnknownModelCost` was `false` throughout. Keep it: it is the flag that marks a model the price table cannot price, which spec F3 requires to be excluded and reported, not guessed.
- **As built:** every cost figure is **derived** (token counts times `resources/pricing.json`, with custom prices from settings). The fields that feed it are `requestId`, `message.model`, the four token counts, the 5m/1h cache write split, `server_tool_use.web_search_requests`, `usage.speed`, `usage.inference_geo` and `usage.service_tier` (stored, not priced). `cost-state` now feeds only `totalAPIDuration`, `totalLinesAdded` and `totalLinesRemoved` (merged with MAX); its cost fields (`totalCostUSD`, `modelUsage`, `hasUnknownModelCost`) are not read. Do not label anything `measured` cost.

## Session identity and metadata

- `sessionId` is on every record (camelCase). `session_id` (snake_case) appeared on 270 records alongside it and never alone. Read `sessionId`, and accept `session_id` as a fallback.
- `version` (Claude Code version) and `cwd`, `gitBranch`, and `entrypoint` (`cli` in all records) are on user, assistant, and system records. Use them for project grouping (F4) and version-specific parsing.
- `ai-title` gives the session title. Use it as a display name only.

## Not found in this sample (do not assume they exist)

- **Compaction:** rare. One `system` / `compact_boundary` record seen (2026-11-25); see `Claude_Code_History_Fields.md` section 5.
- **Rework** (same file edited repeatedly): derivable from `Edit` and `Write` `tool_use` inputs (`file_path`). Derived, not read directly.
- **Rate limit or usage-window data:** none (re-checked by key-name scan). Official limit numbers (F9) will need another source, which is an open item.

## Parser checklist

1. Skip unknown `type` values and count them. Do not fail.
2. Read `sessionId` (fall back to `session_id`). Check it matches the filename.
3. Dedupe assistant usage by `message.id`. Keep all blocks.
4. Store metrics and labels, not content. Drop `thinking`, `text`, `tool_use.input` bodies (except `file_path` for rework), tool result content, and all `api-request*` records.
5. Use structured fields for signals: `is_error`, `toolUseResult.interrupted`, `permissionDecision.decision`. Never match on text.
6. Never gate on `version`. Parse every version the same way. `isTestedVersion` (2.1.x) is informational: other versions are counted (`filesUntestedVersion`, logged as `import.untested_version`) but the file stays `ok`. Format drift is judged by the data: a file with an `unknown_type:*` record or a `parser_exception:*` error gets `source_files.status = 'partial'` (`isDriftReason`). Bad JSON (a half-written last line) is not drift.
7. Keep one fixture per Claude Code version. `sample-session-2.1.308.jsonl` holds one unknown record type on purpose (so it imports as `partial`); `sample-session-2.2.0.jsonl` is a clean copy with another version. Add `fixtures/sample-session-<version>.jsonl` when a new version appears.

## Privacy

Real files contain conversation text, thinking, and file contents. The product stores none of it by default (spec §7). Test fixtures must be synthetic, and this skill and its fixtures must not contain real paths, prompts, or replies.
