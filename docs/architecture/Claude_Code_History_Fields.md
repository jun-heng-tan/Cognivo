# Claude Code history: verified field survey

Produced by `node scripts/survey-history.mjs` (structure only: key paths, JS types, counts, low-cardinality enums). This file contains no real content. Counts are a snapshot: the live session file keeps growing, so re-run the script for current numbers.

**Sample:** 20 `.jsonl` files under `~/.claude/projects` (12 main session files, 8 subagent files), 8 `agent-*.meta.json` files, 2,222 records, 0 unparseable lines. `~/.claude/history.jsonl` exists (not read). The task said 19 files; a 20th appeared while the survey ran.

## 1. Versions

| Finding                                            | Value                                                                |
| -------------------------------------------------- | -------------------------------------------------------------------- |
| Versions present                                   | `2.1.308` only (all 20 files, every record that carries `version`)   |
| Shape differences by version                       | Not testable: one version. No path varies, so nothing is "per version" |
| Records without `version`                          | `cost-state`, `mode`, `permission-mode`, `last-prompt`, `ai-title`, `atis-latch`, `queue-operation`, `file-history-*`; inherit the file's version |
| Models                                             | `claude-haiku-5-5`, `claude-sonnet-5-5` (both seen, 315/121 assistant records at first pass) |

**Version handling (as built).** The parser does not gate on `version`: every version is parsed the same way and the version is stored in `source_files.claude_version`. Only `2.1.x` is tested (`isTestedVersion`, informational); files with another version are counted per run (`filesUntestedVersion`, logged as `import.untested_version`) and stay `ok`. Format drift is detected from the data instead: a file containing an unknown record type (`unknown_type:*`) or a parser crash (`parser_exception:*`) is stored with `status = 'partial'` (`isDriftReason`). Invalid JSON is not drift. A second real version is still needed before any version-specific claim.

## 2. Record types (all / main / subagent files)

| `type`                  | All | Main | Sub | In skill? | Notes                                                                  |
| ----------------------- | --- | ---- | --- | --------- | ---------------------------------------------------------------------- |
| `assistant`             | 449 | 346  | 103 | yes       | core                                                                   |
| `attachment`            | 438 | 328  | 110 | yes       | 20 `attachment.type` values (below)                                    |
| `user`                  | 308 | 224  | 84  | yes       | prompts, tool results, injected meta                                   |
| `api-request-blob`      | 217 | 172  | 45  | yes       | request content: never store                                           |
| `api-request`           | 194 | 140  | 54  | yes       | has `params.model`, `params.output_config.effort`; request metadata    |
| `mode`, `permission-mode` | 92 each | 92 | 0 | yes       | `mode=normal`, `permissionMode=auto`                                   |
| `last-prompt`           | 91  | 91   | 0   | yes       | holds prompt text (`lastPrompt`): drop                                 |
| `atis-latch`            | 90  | 90   | 0   | yes       | opaque                                                                 |
| `ai-title`              | 72  | 72   | 0   | yes       | `aiTitle`: display name only                                           |
| `system`                | 52  | 52   | 0   | yes       | subtypes `turn_duration` 39, `away_summary` 9, `local_command` 4       |
| `file-history-snapshot` / `-delta` | 43 / 22 | same | 0 | yes | skip                                                              |
| `queue-operation`       | 28  | 28   | 0   | **no**    | `operation`, `content`, optional `deliveryId`, `commandUuid`, `reason` |
| `api-request-shape`     | 18  | 10   | 8   | yes       | tool schemas; skip                                                     |
| `cost-state`            | 16  | 16   | 0   | yes       | main files only                                                        |

`attachment.type` values seen: `total_tokens_reminder`, `deferred_tools_record`, `environment`, `prompt_snapshot`, `skill_listing`, `model`, `deferred_tools_delta`, `mcp_instructions_delta`, `session_context`, `date`, `credential_org`, `remote_session_change`, `agent_listing_delta`, `command_permissions`, `file`, `skill_mention`, `queued_command`, `directory`, `edited_text_file`, `silent_turn_reminder`. `queued_command` with `origin.kind=task-notification` carries `attachment.usage.{durationMs,toolUses,totalTokens}` (a subagent result summary). `skill_mention` is a possible skill signal (shape not yet analysed).

## 3. Sidechain and subagent records

| Question                         | Finding                                                                                                                                  |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Where                            | `<project>/<sessionId>/subagents/agent-<agentId>.jsonl` plus `agent-<agentId>.meta.json`. 8 of 8 file names match `agentId`             |
| Flags                            | Subagent file records: `isSidechain: true` on assistant/user/attachment, `agentId` on all 383. Main files: `isSidechain: false`, no `agentId` |
| Session link                     | `sessionId` in every subagent record equals the parent session folder name (383/383). `agentId` also on `assistant.attributionAgent`     |
| Parent link                      | `meta.json.toolUseId` = the parent `Agent` tool_use id; parent `toolUseResult.agentId` names the subagent. First record has `parentUuid: null` (8/8); no `parentUuid` crosses files |
| `meta.json` keys                 | `agentType`, `description`, `toolUseId`, `spawnDepth` (number), `requestShape`, `requestNonInteractive` (bool), `model`, `finished` (bool, 7 of 8) |
| `message.id` overlap main vs sub | 0 shared ids: no double listing                                                                                                          |
| Usage counted separately?        | Subagent usage is in the subagent file only, **but the parent session's `cost-state` totals include it** (checked on one session: output tokens main 3,731 + sub 14,840 = 18,571 vs cost-state 18,828; main alone is far lower). |

Parser rule: read subagent files and attribute them to the parent session. Add their deduped usage to the session derived total. Cost is derived from tokens, so there is no `cost-state` total to double count.

## 4. Duplicate assistant usage by `message.id`

191 unique ids over 449 assistant records. 146 groups have more than one record (max 14), 45 are single. **Usage was identical in every group (0 exceptions)**, no group spans two files, no assistant record lacks `message.id` or `usage`. `apiBlockIndex` runs 0..13. Rule confirmed: count usage once per `message.id`. As built, the importer keeps the highest value of each usage field per `message.id` (MAX), so a record captured mid-stream never leaves a partial count.

## 5. Previously unverified items

| Item                              | Result                                                                                                                                                        |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| List-content `text` user records  | 15, all `isMeta: true`, not prompts (injected context). Do not count                                                                                          |
| What is a human prompt            | `origin.kind == "human"` with `turnOrigin == "human"` and string content (33, main files). Also seen: `peer` 7 (meta), `task-notification` 1. 12 string records with no `origin` all begin with an XML-like tag (command wrappers); 21 more string records are `isMeta`. None are human prompts. Skill's "any string content" rule is too loose |
| `cost-state` per session          | 1 or 2 per file; 10 of 12 main files have one. Last record has the max `totalCostUSD` and the sequence is non-decreasing in 10/10: take the last. 2 of 10 last records have empty `modelUsage` |
| `toolUseResult.interrupted`       | 96 `false`, 0 `true`, absent on 110 other user records. A `true` value was never seen, so the interruption signal is still unproven                           |
| `tool_result.is_error`            | `true` 7, `false` 96, absent 110                                                                                                                              |
| `permissionDecision` reject shapes | 2 rejects. `{decision, reasonCode, source: "user_reject"}`; and `{decision, source: "config", reasonType: "classifier", reasonCode, classifierCategory}`. A classifier reject is not a human rejection: use `source == "user_reject"` for the human signal. Accept shapes: `config` with `reasonType` `classifier` 165 or `mode` 31 or none 10; `user_temporary` 2 with `grantScope`. Also `toolDenialKind` (1 user record) |
| Compaction marker                 | **Found 2026-11-25** (none in the original sample): one `system` record with `subtype: "compact_boundary"`, `uuid`, `timestamp` and `compactMetadata` (`trigger`, `preTokens`, `postTokens`, others). `content` is text and is dropped. One real example only, so missing figures become NULL. `microcompact_boundary` is a different record and is not counted |
| Rate-limit or usage-window fields | None. Only schema keys named `limit` inside tool input schemas. `service_tier` and `speed` are always `standard`; `usage.fallback_credit` is always null       |

## 6. Fields the parser needs

Labels: measured = recorded by Claude Code; derived = our computation from measured fields; inferred = guessed from structure.

| Field path                                                                             | Type          | Nullable           | Used for        | Label    | Version notes                       |
| -------------------------------------------------------------------------------------- | ------------- | ------------------ | --------------- | -------- | ----------------------------------- |
| `type`, `subtype`, `attachment.type`                                                   | string        | `subtype` optional | session (route) | measured | 2.1.308                             |
| `sessionId` (fallback `session_id`)                                                    | string        | absent on 65 main records | session  | measured | `session_id` never alone            |
| `version`                                                                              | string        | absent on some types | session       | measured | gate parsing                        |
| `timestamp`                                                                            | ISO string    | absent on mode/cost-state/etc. | session | measured |                                     |
| `uuid`, `parentUuid`                                                                   | string        | `parentUuid` null on 21 roots | session (turn graph) | measured |                         |
| `cwd`                                                                                  | string        | no                 | project         | measured | encoded dir name is lossy           |
| `gitBranch`                                                                            | string        | no                 | project         | measured |                                     |
| `entrypoint`                                                                           | string        | no                 | session         | measured | `cli` only                          |
| `isSidechain`, `agentId`                                                               | bool, string  | `agentId` sub only | session (subagent link) | measured |                         |
| `message.id`                                                                           | string        | no                 | dedupe          | measured |                                     |
| `message.model`, `requestedModel`                                                      | string        | no                 | cost            | measured | two models seen                     |
| `message.usage.input_tokens`, `output_tokens`                                          | number        | no                 | cost            | measured |                                     |
| `message.usage.cache_creation_input_tokens`, `cache_read_input_tokens`                 | number        | no                 | cost            | measured |                                     |
| `message.usage.cache_creation.ephemeral_5m_input_tokens`, `ephemeral_1h_input_tokens`  | number        | no                 | cost (cache TTL price) | measured |                          |
| `message.usage.output_tokens_details.thinking_tokens`                                  | number        | no                 | cost, signal    | measured | assumed included in `output_tokens` (unverified) |
| `message.usage.server_tool_use.web_search_requests`, `web_fetch_requests`              | number        | no                 | cost            | measured | always 0 here                       |
| `message.usage.service_tier`, `speed`, `inference_geo`                                 | string        | no                 | cost (`speed` and `inference_geo` priced; `service_tier` stored only) | measured | always `standard` in the sample     |
| `requestId`                                                                            | string        | assistant records  | tracing (stored as `request_id`) | measured |                                     |
| `message.stop_reason`                                                                  | string        | no (never null) | signal           | measured | `tool_use`, `end_turn`              |
| `effort`, `perTurnEffort`                                                              | string        | no                 | signal          | measured | `medium`, `high`                    |
| `message.content[].type`, `.name`, `.id`                                               | string        | per block          | signal, skill   | measured | `tool_use` names, ids               |
| `message.content[].input.file_path` (or `wireToolInputs.<id>.file_path`)               | string        | tool dependent     | signal (rework) | derived  | path: hash or reduce, never store raw |
| `attributionSkill`, `attributionAgent`                                                 | string        | 75% null           | skill           | measured (skill name); cost per skill inferred |                         |
| `thinkingDurationMs`                                                                   | number        | 71% absent         | signal          | measured |                                     |
| `message.content[].is_error` (tool_result)                                             | bool          | absent when no error info | signal   | measured |                                     |
| `toolUseResult.interrupted`                                                            | bool          | absent often       | signal          | measured | `true` unseen                       |
| `permissionDecision.decision`, `.source`, `.reasonType`, `.reasonCode`                 | string        | optional parts     | signal          | measured | human reject = `source user_reject` |
| `origin.kind`, `turnOrigin`                                                            | string        | absent on non-prompts | signal (prompt) | measured |                                |
| `isMeta`                                                                               | bool          | often absent       | signal (exclude) | measured |                                     |
| `turnPosition.promptIndex`, `.turnIndex`                                               | number        | 87% absent         | signal          | measured |                                     |
| `system/turn_duration`: `durationMs`, `messageCount`                                   | number        | no                 | signal          | measured |                                     |
| `cost-state`: `totalAPIDuration`, `totalLinesAdded/Removed`, `startTime` | number      | no                 | duration, lines, start time | measured | MAX per session; `totalCostUSD` is not read |
| `cost-state.modelUsage.<model>.{...}` | number | may be empty `{}` | not used | measured | no longer read                      |
| `cost-state.hasUnknownModelCost`                                                       | bool          | no                 | not used        | measured | no longer read                      |
| `attachment.usage.{durationMs,toolUses,totalTokens}` (`queued_command`)                | number        | queued_command only | signal (subagent) | measured |                                |
| `meta.json`: `toolUseId`, `agentType`, `model`, `finished`                             | string/bool   | `finished` 1 absent | session (subagent) | measured |                                 |
| `modelUsage[model].costUSD` of the winning `cost-state`                                | number        | no                 | not used        | measured | `session_model_costs` was removed   |

**What feeds derived cost (as built).** `requestId` (stored as `api_messages.request_id`), `message.model`, the token counts (`input_tokens`, `output_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`), the cache write split (`cache_creation.ephemeral_5m_input_tokens`, `ephemeral_1h_input_tokens`), `server_tool_use.web_search_requests`, `usage.speed`, `usage.service_tier` (stored, not priced) and `usage.inference_geo`. Cost is calculated from these and the price list. `cost-state` now feeds only `totalAPIDuration`, `totalLinesAdded` and `totalLinesRemoved` (merged with MAX per session); the importer never reads its cost fields. Duplicate records of one `message.id` merge with MAX per usage field, because a record written while the response was still streaming can carry partial counts. See [Derived_Cost_Implementation.md](../features/Derived_Cost_Implementation.md).

## Fields to drop (content)

`message.content[].text`, `.thinking`, `.signature`, `.input` bodies and `wireToolInputs.*` (except the path reduction above), `toolUseResult` bodies (`stdout`, `stderr`, `content`, `file.content`, `oldString`, `newString`, `originalFile`, `structuredPatch`, `prompt`, `result`), `tool_result.content`, user string `message.content`, `origin.body`, `origin.handbackReportText`, `last-prompt.lastPrompt`, `queue-operation.content`, `ai-title.aiTitle` (display only, optional), `system.content`, `commandRun`, `serverClassifierContext`, `serverClassifierRequest`, `wireIngestContext`, `attachment.*` content (`prompt_snapshot`, `skill_listing`, `environment`, `file`, `directory`, `queued_command.prompt`), all `api-request*` records, `file-history-*`, `rendered`, `renderedInHumanTurn`, `description` and `requestShape` in `meta.json`.

## Unverified / unavailable

- Any second Claude Code version, and therefore every version difference.
- `toolUseResult.interrupted == true`: never seen.
- Compaction: one example seen (section 5). Rate limit or usage windows: not in the files.
- Whether `thinking_tokens` is part of `output_tokens` (cost-state `thinkingTokens` is reported separately).
- Why `cost-state` has 2 records in some sessions, and sessions with no `cost-state` (2 of 12 main files).
- Cost per skill: from `attributionSkill` per response. Subagent responses take the skill of the response whose Agent call (`meta.json` `toolUseId`) started the run, else their own.
- Skill calls and attribution can disagree (2026-11-25, 43 calls): 32 exact, 2 differ by plugin prefix (`plugin:name` against `name`), 9 have no attributed response in their session.
- Nested subagents (`spawnDepth` above 1): never seen (99 runs). `subagents/workflows/` is not read.
- Whether `peer` / `task-notification` user records should count as prompts (treated as no).
- Turn rule (2026-12-07, Sessions D32): a record starts a turn exactly when the importer stored it as one (`isTypedPrompt`: human origin, string content, not `isMeta`, with a uuid and a timestamp), whatever it is shown as. A skill or custom slash command (`/graphify args`) is written with `origin.kind: "human"` and a `<command-message>`/`<command-name>` body, so it starts a turn and shows as a slash entry; a built-in command such as `/model` has no origin and does not. The transcript reader (`src/main/domains/importer/parser/classify.ts`) follows the same rule, so its turn ids equal `turns.turn_id`.
- Other platforms and machines.
