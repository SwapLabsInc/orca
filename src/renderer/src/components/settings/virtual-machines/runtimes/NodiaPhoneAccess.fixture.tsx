import { useState, type ReactNode } from 'react'
import type {
  NodiaPhoneReplies,
  NodiaPhoneRequest
} from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-phone-access'
import type {
  NodiaWorkspaceReply,
  NodiaWorkspaceRequest
} from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-workspace'
import { AwaySetting } from '@/components/new-workspace/setup/NodiaAway'
import { PortalContainerContext } from '@/components/ui/portal-container-context'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { SettingsGroup } from '../../section-layout/SettingsGroup'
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
const started: NodiaPhoneReplies['start'] = {
  ok: true,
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
const open = (frame: HTMLElement) =>
  frame
    .querySelector('[role="combobox"]')
    ?.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' })
    )

// Dialogs are fixed to the window, so a transformed box stands in for one of this width.
function Stage({ width }: { width: number }) {
  const [box, setBox] = useState<HTMLElement | null>(null)
  return (
    <div ref={setBox} className="relative h-[36rem] translate-x-0 bg-background" style={{ width }}>
      {box && (
        <PortalContainerContext.Provider value={box}>
          <NodiaPhonePairingDialog onClose={none} />
        </PortalContainerContext.Provider>
      )}
    </div>
  )
}
/** The real dialog against a stand-in for Nodia, captured once `text` is on screen. */
const dialog = (width: number, text: string, replies: Partial<NodiaPhoneReplies>) =>
  defineFixture({
    // The frame's own p-4 padding sits around the content.
    width: width + 32,
    setup: () =>
      answers({
        nodiaPhoneAccess: async ({ action }: NodiaPhoneRequest) => replies[action] ?? { ok: false }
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
const panel = (width: number, devices: typeof phones, revoke = false) =>
  section(width, <NodiaPhonePanel devices={devices} onPair={none} onRevoke={none} />, (frame) =>
    revoke ? frame.querySelector<HTMLElement>('li button')?.click() : undefined
  )
const hours = (n: number) => n * 3_600_000
const power = { awayMs: hours(4), choices: [hours(0.25), hours(1), hours(2), hours(4), hours(8)] }
/** The running time setting; `pick` chooses another time, which this stand-in refuses to save. */
const away = (width: number, pick?: string) =>
  defineFixture({
    ...section(
      width,
      <SettingsGroup title="Luxor VMs">
        <AwaySetting />
        {/* Room for the open list, which would otherwise hang below the frame. */}
        {pick === '' && <div className="h-40" />}
      </SettingsGroup>
    ),
    setup: () =>
      answers({
        nodiaWorkspace: async ({ method }: NodiaWorkspaceRequest): Promise<NodiaWorkspaceReply> =>
          method === 'power.get'
            ? { ok: true, power }
            : { ok: false, message: 'Check setup status and workspace inventory before retrying.' }
      }),
    interact: async (frame) => {
      await shows('4 hours')
      if (pick !== undefined) {
        open(frame)
        await shows('8 hours')
      }
      if (pick) {
        Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'))
          .find((option) => option.textContent === pick)
          ?.click()
        await shows('Check setup')
      }
    }
  })

const scanning = { start: started, poll: { ok: true, state: 'waiting' } } as const
const comparing = { start: started, poll: { ok: true, state: 'verify', candidate } } as const
const needsWorkspace = {
  start: { ok: false, code: 'needs_workspace', message: 'Start a workspace first.' }
} as const
const noAnswer = {
  start: { ok: false, code: 'failed', message: 'Check setup status first.' }
} as const

export const empty = panel(SETTINGS, [])
export const emptyNarrow = panel(NARROW, [])
export const paired = panel(SETTINGS, phones)
export const pairedNarrow = panel(NARROW, phones)
export const revoke = panel(SETTINGS, phones, true)
export const revokeNarrow = panel(NARROW, phones, true)
export const code = dialog(SETTINGS, 'Not included', scanning)
export const codeNarrow = dialog(NARROW, 'Not included', scanning)
export const comparison = dialog(SETTINGS, 'Approve', comparing)
export const comparisonNarrow = dialog(NARROW, 'Approve', comparing)
export const startWorkspaceFirst = dialog(SETTINGS, 'will do', needsWorkspace)
export const startWorkspaceFirstNarrow = dialog(NARROW, 'will do', needsWorkspace)
export const failure = dialog(SETTINGS, 'Check setup', noAnswer)
export const runningTime = away(SETTINGS)
export const runningTimeNarrow = away(NARROW)
export const runningTimeChoices = away(SETTINGS, '')
export const runningTimeNotSaved = away(SETTINGS, '8 hours')
export const runningTimeNotSavedNarrow = away(NARROW, '8 hours')
