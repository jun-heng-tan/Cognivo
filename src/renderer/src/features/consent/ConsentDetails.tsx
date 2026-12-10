/** Shared by ConsentDetails and ConsentStatus so both tables look the same. */
export const CONSENT_TABLE =
  'w-full border-collapse text-left [&_td]:border-t [&_td]:border-rule [&_td]:py-2 [&_td]:pr-3 [&_td]:align-top [&_td]:text-sm [&_td]:leading-prose [&_td]:text-ink-muted [&_th]:w-[11rem] [&_th]:border-t [&_th]:border-rule [&_th]:py-2 [&_th]:pr-3 [&_th]:align-top [&_th]:text-sm [&_th]:leading-prose [&_th]:font-semibold [&_strong]:text-ink'

/** The "what the app reads and stores" text. Shared by the pop-up and Settings. */
export function ConsentDetails({
  showCaption = true
}: {
  /** False when a heading or summary already names the table. */
  showCaption?: boolean
}): React.JSX.Element {
  return (
    <table className={CONSENT_TABLE}>
      {showCaption ? (
        <caption className="mb-2 text-left text-md font-bold">
          What the app reads and stores
        </caption>
      ) : null}
      <tbody>
        <tr>
          <th scope="row">What is read</th>
          <td>
            Claude Code history files in your Claude folder(s). Only metadata is extracted:
            timestamps, model names, token counts, tool usage and similar usage fields.{' '}
            <strong>Message text is not stored.</strong>
          </td>
        </tr>
        <tr>
          <th scope="row">What is stored locally</th>
          <td>
            Usage records and the costs Claude Code recorded (per session and per model),{' '}
            <strong>session titles</strong> and <strong>full working-directory paths</strong> (these
            may include your account name and project names), git branch names, skill, MCP server
            and subagent type names, compaction times and token counts, file-path fingerprints, and{' '}
            <strong>the labels and notes you enter</strong> (title, project, task, task types, tags,
            rating and rating note).
          </td>
        </tr>
        <tr>
          <th scope="row">Where it lives</th>
          <td>On this device only. Nothing is uploaded or made available to any cloud service.</td>
        </tr>
        <tr>
          <th scope="row">How to control it</th>
          <td>Revoke consent, set the retention period, or delete the database.</td>
        </tr>
      </tbody>
    </table>
  )
}
