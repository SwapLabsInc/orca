// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import type { RemoteServerUpdateSupport } from '../../../../../../shared/remote-runtime/host-catalog/remote-server-update'
import type { RemoteServerUpdateEntry } from '../../../../../../shared/remote-runtime/host-updates/remote-server-update-coordinator'
import type { RemoteServerUpdateCheck } from '@/store/slices/runtime-host-updates/remote-server-updates'
import { RemoteServerUpdateDialog } from './RemoteServerUpdateDialog'

const HELP_URL = 'https://example.com/runbooks/orca-update'
const HEADLESS_SERVE_HELP =
  'Remote updates are off: this server runs orca serve without an update supervisor, so it cannot restart itself into a new version. Update Orca on the server, then restart its service.'

const manual: RemoteServerUpdateSupport = {
  installMode: 'unsupported-headless-serve',
  automatic: false,
  reason: 'manual-service-update-required'
}

const openUrl = vi.fn(async () => undefined)

function renderDialog(support: RemoteServerUpdateSupport): void {
  const entry: RemoteServerUpdateEntry = {
    environmentId: 'server-a',
    name: 'Test server A',
    phase: 'manual',
    currentVersion: '1.4.150-rc.0',
    targetVersion: null,
    progress: null,
    runtimeId: 'runtime-a',
    liveTabCount: 0,
    liveLeafCount: 0,
    support,
    error: null
  }
  useAppStore.setState({
    remoteServerUpdates: new Map([[entry.environmentId, entry]]),
    remoteServerUpdatesCheckRevision: 0,
    remoteServerUpdateDialogOpen: true,
    // The dialog's own check never settles; the rows render from the store either way.
    refreshRemoteServerUpdates: () => new Promise<RemoteServerUpdateCheck | undefined>(() => {})
  })
  render(
    <TooltipProvider>
      <RemoteServerUpdateDialog />
    </TooltipProvider>
  )
}

beforeEach(() => {
  openUrl.mockClear()
  Object.defineProperty(window, 'api', { configurable: true, value: { shell: { openUrl } } })
})

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  Object.defineProperty(window, 'api', { configurable: true, value: undefined })
})

describe('RemoteServerUpdateDialog manual update help link', () => {
  it('links a managed server to its update instructions in the external browser', () => {
    renderDialog({ ...manual, helpUrl: HELP_URL })

    const link = screen.getByRole('button', { name: 'How to update' })
    expect(link.parentElement?.textContent).toBe(
      'Updates for this server are managed by its deployment. How to update'
    )
    fireEvent.click(link)
    expect(openUrl).toHaveBeenCalledExactlyOnceWith(HELP_URL)
  })

  it('renders exactly the existing help for a manual server that published no link', () => {
    renderDialog(manual)

    const help = screen.getByText(HEADLESS_SERVE_HELP)
    expect(help.tagName).toBe('P')
    expect(help.innerHTML).toBe(HEADLESS_SERVE_HELP)
    expect(screen.queryByRole('button', { name: 'How to update' })).toBeNull()
  })
})
