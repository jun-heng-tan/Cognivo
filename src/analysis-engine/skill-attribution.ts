// Which skill each response belongs to (spec §7.1). Pure: plain objects in, plain objects out.
// Main thread: the response's own attribution. Subagent: the skill of the response that started the run, followed up
// through nested runs; only when that chain has none, the response's own attribution. Each response gets one skill.

export interface AttributionResponse {
  messageId: string
  /** null for the main thread. */
  agentId: string | null
  /** Claude Code's own attribution. */
  skill: string | null
}

export interface AttributionRun {
  agentId: string
  /** The Agent call that started the run; null when unknown. */
  toolUseId: string | null
}

/** Skill (null for none) by message id. */
export function attributeSkills(
  responses: readonly AttributionResponse[],
  runs: readonly AttributionRun[],
  /** Tool call id → the message that made it. */
  callMessage: ReadonlyMap<string, string>
): Map<string, string | null> {
  const byId = new Map(responses.map((r) => [r.messageId, r]))
  const startedBy = new Map(runs.map((r) => [r.agentId, r.toolUseId]))

  /** The skill of the responses that started this run, nearest first; null when none or the chain is broken. */
  const inherited = (agentId: string): string | null => {
    const seen = new Set<string>()
    let agent: string | null = agentId
    while (agent !== null && !seen.has(agent)) {
      seen.add(agent)
      const call = startedBy.get(agent)
      const parent = call ? byId.get(callMessage.get(call) ?? '') : undefined
      if (!parent) return null
      if (parent.skill !== null) return parent.skill
      agent = parent.agentId
    }
    return null
  }

  const ofRun = new Map<string, string | null>()
  const out = new Map<string, string | null>()
  for (const r of responses) {
    if (r.agentId === null) {
      out.set(r.messageId, r.skill)
      continue
    }
    let skill = ofRun.get(r.agentId)
    if (skill === undefined) {
      skill = inherited(r.agentId)
      ofRun.set(r.agentId, skill)
    }
    out.set(r.messageId, skill ?? r.skill)
  }
  return out
}

const suffix = (name: string): string => name.slice(name.lastIndexOf(':') + 1)

/**
 * A Skill call can carry a plugin prefix ("plugin:name") that the attribution leaves out ("name"). Returns the
 * attributed name for each called one, or the called name itself when there is no match or two plugins share it.
 */
export function matchCalledSkills(
  called: Iterable<string>,
  attributed: ReadonlySet<string>
): Map<string, string> {
  const names = [...new Set(called)]
  const out = new Map<string, string>()
  for (const name of names) {
    const short = suffix(name)
    const ambiguous = names.some((n) => n !== name && n.includes(':') && suffix(n) === short)
    out.set(
      name,
      !attributed.has(name) && name.includes(':') && attributed.has(short) && !ambiguous
        ? short
        : name
    )
  }
  return out
}
