import { describe, expect, it, vi } from 'vitest'
import { IPC_ARGUMENT_SCHEMAS } from '@shared/ipc'
import { createHandlers, invokeHandler, type HandlerDeps } from '../handlers'

function handlers(overrides: Partial<HandlerDeps> = {}) {
  return createHandlers({ host: {}, ...overrides } as HandlerDeps)
}

describe('createHandlers', () => {
  it('has a handler for every channel', () => {
    expect(Object.keys(handlers()).sort()).toEqual(Object.keys(IPC_ARGUMENT_SCHEMAS).sort())
  })

  it('checks the arguments before running the handler', async () => {
    const listStartEntries = vi.fn(() => ({ newEntries: [], resumeEntries: [], uploadedEntries: [] }))
    const table = handlers({ uploadSession: { startNew: vi.fn(), listStartEntries } as never })
    await expect(invokeHandler(table, 'upload:startNew', [42])).rejects.toThrow()
    await expect(invokeHandler(table, 'upload:listStartEntries', [])).resolves.toEqual({
      newEntries: [],
      resumeEntries: [],
      uploadedEntries: []
    })
  })
})
