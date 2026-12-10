import type { SourceValidationCode } from '../../../../../shared/ipc-contract'

const TEXT: Record<SourceValidationCode, string> = {
  ok: 'Found session files.',
  empty: 'Enter a folder, or use Browse.',
  duplicate: 'This folder is already one of your sources.',
  nested: 'This folder overlaps a source you already have: one is inside the other.',
  not_found:
    'This folder was not found. You can still add it. It is skipped until it exists, for example while a drive is offline.',
  no_history: 'No history found here yet. You can add it anyway.'
}

/** The message comes from the code, never from free text sent by main. */
export function messageFor(code: SourceValidationCode): string {
  return TEXT[code]
}

/** The folder is checked once, when the user confirms, so any non-blank input can be submitted. */
export function canAdd(path: string): boolean {
  return path.trim() !== ''
}
