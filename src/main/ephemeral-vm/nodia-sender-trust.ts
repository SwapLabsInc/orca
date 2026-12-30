import type { isFullTrustUIRendererMainFrame } from '../ipc/ui'

type WindowEvent = Parameters<typeof isFullTrustUIRendererMainFrame>[0]

// A host without windows passes an event without a frame, which is no window's own page.
const fromWindow = (event: object): event is WindowEvent =>
  'sender' in event && 'senderFrame' in event

/** Loaded on use: `ipc/ui` takes over window broadcasts when it loads, which upstream keeps out of the VM handlers. */
export async function isTrustedNodiaSender(event: object): Promise<boolean> {
  const ui = await import('../ipc/ui')
  return fromWindow(event) && ui.isFullTrustUIRendererMainFrame(event)
}
