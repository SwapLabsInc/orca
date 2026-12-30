import { useState, type ReactNode } from 'react'
import type { NodiaFailure, NodiaResults } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia'
import { PortalContainerContext } from '@/components/ui/portal-container-context'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { NodiaPhonePanel } from './NodiaPhoneAccess'
import { NodiaPhonePairingDialog } from './NodiaPhonePairingDialog'

// The Settings column is at most 720px wide.
const SETTINGS = 720
const NARROW = 360
const later = Date.now() + 6 * 86_400_000
const phone = (name: string, scopes: string[], revocation?: 'pending') => ({
  device: name.padEnd(43, 'x').replace(/\W/g, 'x'),
  label: name,
  platform: 'iPhone',
  scopes,
  until: later,
  revocation
})
const phones = [
  phone('My iPhone', ['inventory', 'attach']),
  phone('Test tablet', ['inventory']),
  phone('Old phone', ['inventory'], 'pending')
]
// Modules of a made-up picture. It decodes to nothing.
const picture = Array.from({ length: 37 }, (_, y) =>
  Array.from({ length: 18 }, (_unused, x) =>
    (x * 7 + y * 5 + x * y) % 3 ? '' : `M${x * 2} ${y}h1v1h-1z`
  ).join('')
).join('')
const started: NodiaResults['access.pair.start'] = {
  invitation: 'iv-0',
  expiresAt: Date.now() + 9.5 * 60_000,
  qr: { size: 37, path: picture },
  preview: [
    {
      workspace: 'ws-1',
      label: 'Old experiment',
      state: 'excluded',
      reason: 'This computer cannot confirm that it owns this machine.'
    }
  ]
}
const candidate = { label: 'My iPhone', platform: 'iPhone', verification: '098923' }

const none = () => {}
// The web bridge these run on has no Nodia, so each fixture brings the answers it needs.
const answers = (api: object) => void Reflect.set(window.api, 'ephemeralVm', api)
async function shows(text: string) {
  for (let i = 0; i < 50 && !document.body.textContent?.includes(text); i++) {
    await new Promise((done) => setTimeout(done, 100))
  }
}
// Dialogs are fixed to the window, so a transformed box stands in for one of this width.
function Stage({ width }: { width: number }) {
  const [box, setBox] = useState<HTMLElement | null>(null)
  return (
    <div ref={setBox} className="relative h-[36rem] translate-x-0 bg-background" style={{ width }}>
      {box && (
        <PortalContainerContext.Provider value={box}>
          <NodiaPhonePairingDialog onClose={none} onPaired={none} />
        </PortalContainerContext.Provider>
      )}
    </div>
  )
}
/** The real dialog against a stand-in for Nodia, captured once `text` is on screen. */
const dialog = (
  width: number,
  text: string,
  replies: { [M in keyof NodiaResults]?: NodiaResults[M] | NodiaFailure['error'] }
) =>
  defineFixture({
    // The frame's own p-4 padding sits around the content.
    width: width + 32,
    setup: () =>
      answers({
        nodia: async ({ method }: { method: keyof NodiaResults }) => {
          const reply = replies[method]
          return reply && 'code' in reply
            ? { ok: false, error: reply }
            : { ok: reply !== undefined, result: reply, error: { code: 'failed' } }
        }
      }),
    render: () => <Stage width={width} />,
    interact: () => shows(text)
  })
const section = (width: number, children: ReactNode, interact?: (frame: HTMLElement) => void) =>
  defineFixture({
    width: width + 32,
    render: () => (
      <div className="settings-view-shell bg-background text-foreground">{children}</div>
    ),
    interact
  })
const panel = (width: number, devices: typeof phones, revoke = false, failed?: string) =>
  section(
    width,
    <NodiaPhonePanel devices={devices} failed={failed} onPair={none} onRevoke={none} />,
    (frame) => (revoke ? frame.querySelector<HTMLElement>('li button')?.click() : undefined)
  )
const scanning = { 'access.pair.start': started, 'access.pair.status': { state: 'waiting' } }
const comparing = {
  'access.pair.start': started,
  'access.pair.status': { state: 'verify', candidate }
}
// Both sentences are Nodia's.
const needsWorkspace = {
  'access.pair.start': {
    code: 'needs_workspace',
    remediation: 'Start a workspace that your phone can reach first. Pairing goes through it.'
  }
}
const noAnswer = {
  'access.pair.start': { code: 'failed', remediation: 'Check setup status first.' }
}

export const empty = panel(SETTINGS, [])
export const emptyNarrow = panel(NARROW, [])
export const paired = panel(SETTINGS, phones)
export const pairedNarrow = panel(NARROW, phones)
export const revoke = panel(SETTINGS, phones, true)
export const revokeNarrow = panel(NARROW, phones, true)
export const notRevoked = panel(SETTINGS, phones, false, phones[0].device)
export const notRevokedNarrow = panel(NARROW, phones, false, phones[0].device)
export const code = dialog(SETTINGS, 'Not included', scanning)
export const codeNarrow = dialog(NARROW, 'Not included', scanning)
export const comparison = dialog(SETTINGS, 'Approve', comparing)
export const comparisonNarrow = dialog(NARROW, 'Approve', comparing)
export const startWorkspaceFirst = dialog(SETTINGS, 'goes through it', needsWorkspace)
export const startWorkspaceFirstNarrow = dialog(NARROW, 'goes through it', needsWorkspace)
export const failure = dialog(SETTINGS, 'Check setup', noAnswer)
