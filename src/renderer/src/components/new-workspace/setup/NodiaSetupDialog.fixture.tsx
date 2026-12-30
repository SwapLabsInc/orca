import { useState } from 'react'
import type { NodiaStatus } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia-setup'
import { PortalContainerContext } from '@/components/ui/portal-container-context'
import { defineFixture } from '../../../component-fixtures/component-fixture'
import NodiaSetup, { NodiaSetupDialog } from './NodiaSetupDialog'
import type { useNodiaSetup } from './use-nodia-setup'

type Setup = ReturnType<typeof useNodiaSetup>

// The Settings column is at most 720px wide.
const SETTINGS = 720
const NARROW = 360
const none = () => {}
const sizes = [
  { id: 'small', cpu: 2, memoryGb: 4, diskGb: 40, hourlyUsd: 0.08 },
  { id: 'medium', cpu: 4, memoryGb: 8, diskGb: 80, hourlyUsd: 0.16 }
]
const revision = 'c'.repeat(64)
const plan: NonNullable<NodiaStatus['launch']> = {
  approval: 'a'.repeat(64),
  accessScope: 'b'.repeat(64),
  // Unset: this must not open a prompt or hold Create back.
  acceleration: { enabled: null, revision },
  image: { kind: 'prebuilt' },
  available: ['small', 'medium'],
  install: false,
  network: 'observed'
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
    awayMs: undefined,
    setShare: none,
    needsConsent: false,
    approved: false,
    approve: none,
    sizes,
    size: 'medium',
    setSize: none,
    visible: true,
    open: true,
    blocked: false,
    pending: undefined,
    result: undefined,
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

const signIn = { result: { status: status('login') } }
const paid = { ...plan, install: true, image: { kind: 'build' as const } }
const approval = {
  plan: paid,
  result: { status: status('setup', paid) },
  access: { share: false, revision },
  needsConsent: true,
  blocked: true
}
const failed = {
  result: { error: 'failed' as const, remediation: 'Check credentials and connectivity.' }
}
const summary = (width: number) =>
  defineFixture({
    width: width + 32,
    render: () => (
      <div className="bg-background text-foreground">
        <NodiaSetup
          setup={setup({
            plan,
            result: { status: status('ready', plan) },
            access: { share: true, revision },
            awayMs: 4 * 3_600_000,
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
export const useMyLogins = summary(SETTINGS)
export const useMyLoginsNarrow = summary(NARROW)
