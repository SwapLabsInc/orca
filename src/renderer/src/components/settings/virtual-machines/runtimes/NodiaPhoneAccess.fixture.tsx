import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { NodiaPhonePanel } from './NodiaPhoneAccess'
import { NodiaPhonePairingDialog, PairingCode, PairingComparison } from './NodiaPhonePairingDialog'

const later = Date.now() + 6 * 86_400_000
const phone = (name: string, scopes: string[], revocation?: 'pending') => ({
  device: name.padEnd(43, 'x').replace(/\W/g, 'x'),
  label: name,
  platform: 'iPhone',
  scopes,
  until: later,
  revocation
})
// Modules of a made-up picture. It decodes to nothing.
const picture = Array.from({ length: 37 }, (_, y) =>
  Array.from({ length: 18 }, (_unused, x) =>
    (x * 7 + y * 5 + x * y) % 3 ? '' : `M${x * 2} ${y}h1v1h-1z`
  ).join('')
).join('')

const none = () => {}

export const empty = defineFixture({
  width: 720,
  render: () => <NodiaPhonePanel devices={[]} onPair={none} onRevoke={none} />
})
export const phones = defineFixture({
  width: 720,
  render: () => (
    <NodiaPhonePanel
      devices={[
        phone('My iPhone', ['inventory', 'attach']),
        phone('Test tablet', ['inventory']),
        phone('Old phone', ['inventory'], 'pending')
      ]}
      onPair={none}
      onRevoke={none}
    />
  )
})
export const choosing = defineFixture({
  width: 720,
  render: () => <NodiaPhonePairingDialog configured={false} onClose={none} />
})
export const code = defineFixture({
  width: 720,
  render: () => (
    <Dialog open>
      <DialogContent surface="security" aria-describedby={undefined}>
        <DialogTitle>Scan this inside the app</DialogTitle>
        <PairingCode
          started={{
            invitation: 'iv-0',
            expiresAt: Date.now() + 9.5 * 60_000,
            code: '7QKM-2XRD',
            qr: { size: 37, path: picture },
            preview: [
              {
                workspace: 'ws-1',
                label: 'Old experiment',
                state: 'excluded',
                reason: 'This computer cannot confirm that it owns this machine.'
              }
            ]
          }}
        />
      </DialogContent>
    </Dialog>
  )
})
export const comparing = defineFixture({
  width: 720,
  render: () => (
    <Dialog open>
      <DialogContent surface="security" aria-describedby={undefined}>
        <DialogTitle>Pair phone</DialogTitle>
        <PairingComparison
          candidate={{ label: 'My iPhone', platform: 'iPhone', verification: '098923' }}
          busy={false}
          onApprove={() => {}}
          onReject={() => {}}
        />
      </DialogContent>
    </Dialog>
  )
})
