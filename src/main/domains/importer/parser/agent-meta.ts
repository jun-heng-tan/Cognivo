// Where Claude Code keeps a subagent's description, and how large that file may be. Pure: no I/O.

export const MAX_AGENT_META_BYTES = 256 * 1024

/** agent-<id>.jsonl → agent-<id>.meta.json in the same folder. */
export const agentMetaPath = (historyPath: string): string =>
  `${historyPath.slice(0, -'.jsonl'.length)}.meta.json`
