import type { isFullTrustUIRendererMainFrame } from '../ipc/ui'

type Sender = Parameters<typeof isFullTrustUIRendererMainFrame>[0]

/** Loaded on use: `ipc/ui` takes over window broadcasts when it loads, which upstream keeps out of the VM handlers. */
export async function isTrustedNodiaSender(event: object): Promise<boolean> {
  const ui = await import('../ipc/ui')
  // A host without windows passes an event without a frame, which is no window's own page.
  return 'senderFrame' in event && ui.isFullTrustUIRendererMainFrame(event as Sender)
}
