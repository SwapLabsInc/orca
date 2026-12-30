import { useState } from 'react'
import type { NodiaResults } from '#shared/remote-runtime/ephemeral-vm-recipes/nodia'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { SettingsGroup } from '../../section-layout/SettingsGroup'
import { NodiaSettingRow } from './NodiaSettings'

// The Settings column is at most 720px wide.
const SETTINGS = 720
const NARROW = 360
// Labels and paragraphs are Nodia's. These stand in for them.
const acceleration = {
  id: 'acceleration',
  label: 'Accelerated Luxor workspaces',
  detail: [
    'For GitHub projects on this computer, Luxor can proxy HTTPS during the session. Your Git credential is shared with Luxor for cloning, and the grant is revoked after checkout.',
    'After two launches, private code and trusted project dependencies can be stored in your Luxor workspace. Members with access can read this data. Builder and storage charges apply. Snapshots expire after seven days without use.'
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
  detail: ['A VM is billed for that time even when nothing happens in it.'],
  value: '14400000',
  revision: 'b'.repeat(64),
  choices: [
    { value: '900000', label: '15 minutes' },
    { value: '3600000', label: '1 hour' },
    { value: '7200000', label: '2 hours' },
    { value: '14400000', label: '4 hours' },
    { value: '28800000', label: '8 hours' }
  ]
}
const listed: NodiaResults['settings.list'] = { settings: [acceleration, away] }

async function shows(text: string) {
  for (let i = 0; i < 50 && !document.body.textContent?.includes(text); i++) {
    await new Promise((done) => setTimeout(done, 100))
  }
}

function Rows() {
  const [{ settings }, setListed] = useState(listed)
  return (
    <div className="settings-view-shell bg-background text-foreground">
      <SettingsGroup title="Luxor VMs">
        {settings.map((setting) => (
          <NodiaSettingRow key={setting.id} setting={setting} onListed={setListed} />
        ))}
      </SettingsGroup>
    </div>
  )
}

/** Both settings. `pick` opens the list of times, or chooses one that this stand-in refuses to save. */
const rows = (width: number, pick?: string) =>
  defineFixture({
    // The frame's own p-4 padding sits around the content.
    width: width + 32,
    setup: () =>
      void Reflect.set(window.api, 'ephemeralVm', {
        nodia: async ({ method }: { method: string }) =>
          method === 'settings.list'
            ? { ok: true, result: listed }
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
        <Rows />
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
