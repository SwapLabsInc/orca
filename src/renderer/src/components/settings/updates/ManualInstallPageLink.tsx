import type React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { UpdateStatus } from '../../../../../shared/updater/update-status-types'

/** LOCAL: links the release page of a build the updater refused to install; null otherwise. */
export function ManualInstallPageLink({
  status
}: {
  status: UpdateStatus
}): React.JSX.Element | null {
  const t = useTranslate()
  if (status.state !== 'error' || !status.manualInstallUrl) {
    return null
  }
  return (
    <p className="text-settings-detail text-muted-foreground">
      <a
        href={status.manualInstallUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="underline hover:text-foreground"
      >
        {t(
          'auto.components.settings.GeneralUpdateSettingsSection.openReleasePage',
          'Open download page'
        )}
      </a>
    </p>
  )
}
