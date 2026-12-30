import { useState } from 'react'
import type { NodiaMachine } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia'
import { PortalContainerContext } from '@/components/ui/portal-container-context'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { SettingsGroup, SettingsGroupScrollRows } from '../../section-layout/SettingsGroup'
import { MachineRow } from './NodiaMachines'
import { ReconnectLogin } from './NodiaWorkspace'

// The Settings column is at most 720px wide.
const SETTINGS = 720
const NARROW = 360
const now = Date.now()
const none = () => {}

const runningVm: NodiaMachine = {
  id: 'box-1a2b.sbx-3c4d',
  name: 'checkout-flow',
  nodiaWorkspaceId: 'ws-0123456789abcdef01234567',
  workspaceId: 'workspace-1',
  current: true,
  orphan: false,
  state: 'RUNNING',
  stateLabel: 'Running',
  cpu: 4,
  memoryGb: 8,
  diskGb: 80,
  hourly: 0.16,
  totalUsd: 1.42,
  deadline: now + 11.5 * 60_000,
  limitAt: now + 95 * 60_000,
  windowMs: 4 * 3_600_000,
  canExtend: true,
  canPause: true
}
const pausedVm: NodiaMachine = {
  ...runningVm,
  id: 'box-5e6f.sbx-7a8b',
  name: 'billing-export',
  state: 'PAUSED',
  stateLabel: 'Paused',
  totalUsd: 6.08,
  deadline: undefined,
  limitAt: undefined,
  canExtend: false
}
const unattachedVm: NodiaMachine = {
  ...pausedVm,
  id: 'box-9c0d.sbx-1e2f',
  name: 'orca-4f1c9a2e7b',
  workspaceId: undefined,
  orphan: true,
  totalUsd: 0.37
}
// Reached at once: Nodia gives the command with every running VM that this computer manages.
const reachableVm: NodiaMachine = {
  ...runningVm,
  id: 'box-3a4b.sbx-5c6d',
  name: 'orca-91be07c2d4',
  workspaceId: undefined,
  orphan: true,
  sshCommand: 'node nodia.cjs attach orca-91be07c2d4 --expect box-3a4b.sbx-5c6d'
}

function row(width: number, machine: NodiaMachine, openMenu = false) {
  return defineFixture({
    // The frame's own p-4 padding sits around the content.
    width: width + 32,
    render: () => (
      <div className="settings-view-shell bg-background text-foreground">
        <SettingsGroup title="Luxor VMs">
          <SettingsGroupScrollRows rowCount={1} label="Luxor VMs">
            <MachineRow
              machine={machine}
              asOf={now}
              disabled={false}
              run={none}
              destroy={none}
              reconnectLogin={none}
            />
          </SettingsGroupScrollRows>
        </SettingsGroup>
        {/* Room for the open menu, which would otherwise hang below the frame. */}
        {openMenu && <div className="h-28" />}
      </div>
    ),
    interact: (frame) => {
      if (openMenu) {
        frame
          .querySelector('[aria-haspopup="menu"]')
          ?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
      }
    }
  })
}

// Dialogs are fixed to the window, so a transformed box stands in for one of this width.
function Stage({ width }: { width: number }) {
  const [box, setBox] = useState<HTMLElement | null>(null)
  return (
    <div ref={setBox} className="relative h-80 translate-x-0 bg-background" style={{ width }}>
      {box && (
        <PortalContainerContext.Provider value={box}>
          <ReconnectLogin machine={runningVm} agent="claude" onClose={none} />
        </PortalContainerContext.Provider>
      )}
    </div>
  )
}

function reconnect(width: number) {
  return defineFixture({ width: width + 32, render: () => <Stage width={width} /> })
}

export const pausesSoon = row(SETTINGS, runningVm)
export const pausesSoonNarrow = row(NARROW, runningVm)
export const paused = row(SETTINGS, pausedVm)
export const pausedNarrow = row(NARROW, pausedVm)
export const unattached = row(SETTINGS, unattachedVm)
export const unattachedNarrow = row(NARROW, unattachedVm)
export const menu = row(SETTINGS, runningVm, true)
export const menuNarrow = row(NARROW, runningVm, true)
export const menuUnattached = row(SETTINGS, unattachedVm, true)
export const reachable = row(SETTINGS, reachableVm)
export const reachableNarrow = row(NARROW, reachableVm)
export const reconnectLogin = reconnect(SETTINGS)
export const reconnectLoginNarrow = reconnect(NARROW)
