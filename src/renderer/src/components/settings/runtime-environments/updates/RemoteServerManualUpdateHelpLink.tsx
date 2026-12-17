import type { RemoteServerUpdateEntry } from '../../../../../../shared/remote-runtime/host-updates/remote-server-update-coordinator'
import { getManualUpdateHelpUrl } from '../../../../../../shared/remote-runtime/host-catalog/remote-server-update-help-url'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { swapLabsString } from '@/swaplabs/swaplabs-strings'

/** Trails the manual-update help text; renders nothing for a host that published no link. */
export function RemoteServerManualUpdateHelpLink({
  entry
}: {
  entry: RemoteServerUpdateEntry
}): React.JSX.Element | null {
  const t = useTranslate()
  const helpUrl =
    entry.phase === 'manual' && !entry.error ? getManualUpdateHelpUrl(entry.support) : null
  if (!helpUrl) {
    return null
  }
  return (
    <>
      {' '}
      <Button
        type="button"
        variant="link"
        size="xs"
        className="h-auto align-baseline"
        onClick={() => void window.api.shell.openUrl(helpUrl)}
      >
        {swapLabsString(t, 'serverUpdateHowToUpdate')}
      </Button>
    </>
  )
}
