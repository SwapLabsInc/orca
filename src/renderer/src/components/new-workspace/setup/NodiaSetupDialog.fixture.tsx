import { useState } from 'react'
import type { NodiaStatus } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia'
import { PortalContainerContext } from '@/components/ui/portal-container-context'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import NodiaSetup, { NodiaSetupDialog } from './NodiaSetupDialog'
import type { useNodiaSetup } from './use-nodia-setup'

type Setup = ReturnType<typeof useNodiaSetup>

// The Settings column is at most 720px wide.
const SETTINGS = 720
const NARROW = 360
const none = () => {}
// The sentences are Nodia's. These stand in for them.
const sizes = [
  {
    id: 'small',
    label: 'Small · ~$0.08/hr',
    summary: 'Small · 2 vCPU · 4 GB RAM · 40 GB disk · ~$0.08/hr'
  },
  {
    id: 'medium',
    label: 'Medium · ~$0.16/hr',
    summary: 'Medium · 4 vCPU · 8 GB RAM · 80 GB disk · ~$0.16/hr'
  }
]
const revision = 'c'.repeat(64)
const plan: NonNullable<NodiaStatus['launch']> = {
  approval: 'a'.repeat(64),
  accessScope: 'b'.repeat(64),
  available: ['small', 'medium'],
  awayMs: 4 * 3_600_000,
  notes: [
    'Create starts a billable VM at the selected rate. It can run, and be billed, for up to 4 hours after this computer goes away. Create uses the prebuilt Luxor image.'
  ]
}
const status = (nextAction: string, launch?: NodiaStatus['launch']): NodiaStatus => ({
  nextAction,
  launch,
  canLogout: Boolean(launch),
  disconnectRequired: false,
  capabilities: { browserLogin: true, defaultSize: 'medium', sizes }
})

function setup(over: Partial<Setup>): Setup {
  return {
    plan: undefined,
    access: undefined,
    setShare: none,
    needsConsent: false,
    approved: false,
    approve: none,
    sizes,
    size: 'medium',
    setSize: none,
    launch: () => undefined,
    visible: true,
    open: true,
    blocked: false,
    pending: undefined,
    status: undefined,
    failure: undefined,
    loginError: undefined,
    ready: false,
    setOpen: none,
    run: async () => {},
    ...over
  }
}

// Dialogs are fixed to the window, so a transformed box stands in for one of this width.
function Stage({ width, over }: { width: number; over: Partial<Setup> }) {
  const [box, setBox] = useState<HTMLElement | null>(null)
  return (
    <div ref={setBox} className="relative h-[30rem] translate-x-0 bg-background" style={{ width }}>
      {box && (
        <PortalContainerContext.Provider value={box}>
          <NodiaSetupDialog setup={setup(over)} />
        </PortalContainerContext.Provider>
      )}
    </div>
  )
}

// The frame's own p-4 padding sits around the content.
const dialog = (width: number, over: Partial<Setup>) =>
  defineFixture({ width: width + 32, render: () => <Stage width={width} over={over} /> })

const signIn = { status: status('login') }
const paid = {
  ...plan,
  notes: [
    'Create starts a billable VM at the selected rate. It can run, and be billed, for up to 4 hours after this computer goes away.'
  ],
  consent:
    'Allow Luxor’s local tools to access local files and credentials. Allow a paid image build and snapshot storage. The image includes local agent settings and plugins.'
}
const approval = {
  plan: paid,
  status: status('setup', paid),
  access: { share: false, revision },
  needsConsent: true,
  blocked: true
}
const failed = { failure: { code: 'key', remediation: 'Check credentials and connectivity.' } }
const full = {
  ...plan,
  available: [],
  blocked: {
    text: 'No VM size fits your current Luxor capacity. Pause a VM or review your limits.',
    label: 'Refresh capacity',
    method: 'setup.status' as const
  }
}
const noCapacity = { plan: full, status: status('ready', full), blocked: true }
const summary = (width: number) =>
  defineFixture({
    width: width + 32,
    render: () => (
      <div className="bg-background text-foreground">
        <NodiaSetup
          setup={setup({
            plan,
            status: status('ready', plan),
            access: { share: true, revision },
            ready: true,
            open: false
          })}
        />
      </div>
    )
  })

export const signingIn = dialog(SETTINGS, signIn)
export const signingInNarrow = dialog(NARROW, signIn)
export const paidLaunchApproval = dialog(SETTINGS, approval)
export const paidLaunchApprovalNarrow = dialog(NARROW, approval)
export const error = dialog(SETTINGS, failed)
export const errorNarrow = dialog(NARROW, failed)
export const blocked = dialog(SETTINGS, noCapacity)
export const blockedNarrow = dialog(NARROW, noCapacity)
export const useMyLogins = summary(SETTINGS)
export const useMyLoginsNarrow = summary(NARROW)
