import { useState } from 'react'
import type { NodiaResults } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { SettingsGroup } from '../../section-layout/SettingsGroup'
import { NodiaSettingRows } from './NodiaSettings'

// The Settings column is at most 720px wide.
const SETTINGS = 720
const NARROW = 360
// Labels, paragraphs and values are Nodia's. These are the ones it answers with.
const acceleration = {
  id: 'acceleration',
  label: 'Start VMs faster',
  detail: [
    'For GitHub projects on this computer, all HTTPS traffic of the session, that of the agents included, can pass through a proxy that Luxor runs. Your Git login is shared with Luxor to copy the code, and withdrawn again once the code is checked out.',
    'After two starts of a project, its code, also when it is private, and the dependencies of a project you trust can be stored in your Luxor workspace. Everybody with access to that workspace can read them. Building and storing them is paid for. A stored copy is deleted after seven days without use.'
  ],
  value: 'off',
  revision: 'a'.repeat(64),
  choices: [
    { value: 'on', label: 'On' },
    { value: 'off', label: 'Off' }
  ]
}
const away = {
  id: 'away',
  label: 'Keep running while this computer is off',
  detail: [
    'How long a VM may keep running after this computer goes away, for example when it sleeps or is switched off. After that time the VM is paused.',
    'A VM is billed for that time even when nothing happens in it.'
  ],
  value: '4h',
  revision: 'b'.repeat(64),
  choices: [
    { value: '15m', label: '15 minutes' },
    { value: '1h', label: '1 hour' },
    { value: '2h', label: '2 hours' },
    { value: '4h', label: '4 hours' },
    { value: '8h', label: '8 hours' },
    { value: '12h', label: '12 hours' }
  ]
}
type Listed = NodiaResults['settings.list']
const listed: Listed = { settings: [acceleration, away] }
// A running time that cannot be read is offered with nothing chosen, and Nodia says why.
const damagedTime: Listed = {
  settings: [acceleration, { ...away, value: '', revision: 'c'.repeat(64) }],
  problem:
    'The running time saved on this computer is damaged. Until one is chosen again, no VM can be started.'
}

async function shows(text: string) {
  for (let i = 0; i < 50 && !document.body.textContent?.includes(text); i++) {
    await new Promise((done) => setTimeout(done, 100))
  }
}

function Rows({ first }: { first: Listed }) {
  const [shown, setListed] = useState(first)
  return (
    <div className="settings-view-shell bg-background text-foreground">
      <SettingsGroup title="Luxor VMs">
        <NodiaSettingRows listed={shown} onListed={setListed} />
      </SettingsGroup>
    </div>
  )
}

/** Both settings. `pick` opens the list of times, or chooses one that this stand-in refuses to save. */
const rows = (width: number, pick?: string, first = listed) =>
  defineFixture({
    // The frame's own p-4 padding sits around the content.
    width: width + 32,
    setup: () =>
      void Reflect.set(window.api, 'ephemeralVm', {
        nodia: async ({ method }: { method: string }) =>
          method === 'settings.list'
            ? { ok: true, result: first }
            : {
                ok: false,
                error: {
                  code: 'plan_changed',
                  remediation:
                    'Luxor setup changed. Select Luxor again to review the updated setup.'
                }
              }
      }),
    render: () => (
      <>
        <Rows first={first} />
        {/* Room for the open list, which would otherwise hang below the frame. */}
        {pick === '' && <div className="h-40" />}
      </>
    ),
    interact: async (frame) => {
      if (pick === undefined) {
        return
      }
      frame
        .querySelector('[role="combobox"]')
        ?.dispatchEvent(
          new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' })
        )
      await shows('8 hours')
      if (pick) {
        Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'))
          .find((option) => option.textContent === pick)
          ?.click()
        await shows('setup changed')
      }
    }
  })

export const settings = rows(SETTINGS)
export const settingsNarrow = rows(NARROW)
export const choices = rows(SETTINGS, '')
export const notSaved = rows(SETTINGS, '8 hours')
export const notSavedNarrow = rows(NARROW, '8 hours')
export const damaged = rows(SETTINGS, undefined, damagedTime)
export const damagedNarrow = rows(NARROW, undefined, damagedTime)
