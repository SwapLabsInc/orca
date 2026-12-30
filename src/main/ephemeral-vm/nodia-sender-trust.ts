import type { IpcMainInvokeEvent } from 'electron'

/** Loaded on use: `ipc/ui` takes over window broadcasts when it loads, which upstream keeps out of the VM handlers. */
export async function isTrustedNodiaSender(event: IpcMainInvokeEvent): Promise<boolean> {
  const { isFullTrustUIRendererMainFrame } = await import('../ipc/ui')
  return isFullTrustUIRendererMainFrame(event)
}
