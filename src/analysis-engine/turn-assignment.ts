// Which turn each response and tool call belongs to (plan D25). Pure: plain objects in, plain objects out.
// Main thread: the latest turn that started at or before the item's time. Subagent: the turn of the Agent call that
// started its run, followed up through nested runs. Null is the "Session start" group (before the first prompt).

export interface TurnStart {
  turnId: string
  /** ISO time. The list is sorted by prompted_at, then insertion order. */
  promptedAt: string
}

export interface Timed {
  id: string
  /** null for the main thread. */
  agentId: string | null
  /** ISO time; null when unknown. */
  at: string | null
}

export interface RunLink {
  agentId: string
  /** The Agent call that started the run; null when unknown. */
  toolUseId: string | null
}

/**
 * Turn id by response id and by call id; null is "Session start". Ties on the same timestamp go to the later turn,
 * like the compaction rule in the importer. A call with no time uses its response's time.
 */
export function assignTurns(
  turns: readonly TurnStart[],
  responses: readonly Timed[],
  calls: readonly (Timed & { messageId: string })[],
  runs: readonly RunLink[]
): { responseTurn: Map<string, string | null>; callTurn: Map<string, string | null> } {
  /** Latest turn at or before `at`; ISO strings compare lexically. */
  const turnAt = (at: string | null): string | null => {
    if (at === null) return null
    let lo = 0
    let hi = turns.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (turns[mid].promptedAt <= at) lo = mid + 1
      else hi = mid
    }
    return lo === 0 ? null : turns[lo - 1].turnId
  }

  const responseAt = new Map(responses.map((r) => [r.id, r.at]))
  const callTime = (c: Timed & { messageId: string }): string | null =>
    c.at ?? responseAt.get(c.messageId) ?? null
  const callById = new Map(calls.map((c) => [c.id, c]))
  const startedBy = new Map(runs.map((r) => [r.agentId, r.toolUseId]))

  /** The turn of the root Agent call of this run; undefined when the chain is broken. */
  const ofRun = new Map<string, string | null | undefined>()
  const runTurn = (agentId: string): string | null | undefined => {
    const seen = new Set<string>()
    let agent: string | null = agentId
    while (agent !== null && !seen.has(agent)) {
      seen.add(agent)
      const call = callById.get(startedBy.get(agent) ?? '')
      if (!call) return undefined
      if (call.agentId === null) return turnAt(callTime(call))
      agent = call.agentId
    }
    return undefined
  }
  const turnOf = (agentId: string | null, own: string | null): string | null => {
    if (agentId === null) return turnAt(own)
    if (!ofRun.has(agentId)) ofRun.set(agentId, runTurn(agentId))
    const t = ofRun.get(agentId)
    return t === undefined ? turnAt(own) : t
  }

  const responseTurn = new Map<string, string | null>()
  for (const r of responses) responseTurn.set(r.id, turnOf(r.agentId, r.at))
  const callTurn = new Map<string, string | null>()
  for (const c of calls) callTurn.set(c.id, turnOf(c.agentId, callTime(c)))
  return { responseTurn, callTurn }
}
