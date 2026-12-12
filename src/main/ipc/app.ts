import { setUnsavedSchema } from '@shared/contract/app.schema'
import { IPC_CHANNELS, type BootInfo } from '@shared/ipc-contract'
import type { UnsavedGuard } from '@main/app/unsaved-guard'
import { parseInput, type Handle } from './guard'

export function registerBootHandler(handle: Handle, bootInfo: BootInfo): void {
  handle(IPC_CHANNELS.appBoot, { db: false }, () => bootInfo)
}

/** The leave guard: the renderer reports unsaved edits and confirms a held-back leave. */
export function registerLeaveGuardHandlers(handle: Handle, unsavedGuard: UnsavedGuard): void {
  handle(IPC_CHANNELS.appSetUnsaved, { db: false }, (input: unknown) => {
    unsavedGuard.setUnsaved(parseInput(setUnsavedSchema, input) === true)
  })
  handle(IPC_CHANNELS.appLeaveConfirmed, { db: false }, () => {
    unsavedGuard.confirm()
  })
}
