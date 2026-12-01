import { getUpdateInstallBlockGuidance } from '../../maintenance/update-card/update-install-block-guidance'
import type React from 'react'
import { Download, Loader2, Power, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '../../ui/button'
import { useTranslate } from '@/i18n/use-translate'
import {
  getUpdateCheckClickOptions,
  getUpdateCheckHint
} from '@/app-shell/updates/update-check-click-options'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import {
  ReleaseSourceDownloadButtons,
  ReleaseSourceListErrors,
  ReleaseSourceUpdateHint
} from './ReleaseSourceUpdateControls'
import { useReleaseSourceStatuses } from './use-release-source-statuses'
import { SingleSourceUpdateHint } from './SingleSourceUpdateHint'
import { runUpdateCheck } from './run-update-check'
import type { UpdateStatusAction } from './update-status-row-model'
import {
  RELEASE_SOURCES,
  getReleaseSource,
  getVersionReleaseSource
} from '../../../../../shared/updater/release-sources'
import type { UpdateStatus } from '../../../../../shared/updater/update-status-types'

function CheckForUpdatesButton({
  updateStatus,
  onCheck,
  holdWhileStaged = false,
  blocked
}: {
  updateStatus: UpdateStatus
  onCheck: (event: React.MouseEvent<HTMLButtonElement>) => void
  /** Multi-source rows: a staged cross-source build must be restarted into, not checked past. */
  holdWhileStaged?: boolean
  /** The team turned updates off, as upstream's Check honours. */
  blocked: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const staged = holdWhileStaged && updateStatus.state === 'downloaded'
  return (
    <Button
      variant="outline"
      size="sm"
      // Modifier clicks are one-off update actions, not saved toggles.
      onClick={onCheck}
      title={
        staged
          ? t(
              'auto.components.settings.GeneralUpdateSettingsSection.stagedHold',
              'Restart to install the downloaded update first.'
            )
          : getUpdateCheckHint()
      }
      disabled={
        updateStatus.state === 'checking' ||
        updateStatus.state === 'downloading' ||
        (updateStatus.state === 'error' && updateStatus.messageCode === 'macStagingTimeout') ||
        (updateStatus.state === 'downloaded' && updateStatus.installing) ||
        staged ||
        blocked
      }
    >
      {updateStatus.state === 'checking' ? (
        <Loader2 className="size-3.5 animate-spin" />
      ) : (
        <RefreshCw className="size-3.5" />
      )}
      {t('auto.components.settings.GeneralUpdateSettingsSection.6d27bd46e3', 'Check for updates')}
    </Button>
  )
}

/** Upstream's held-release action, which it moved from Update delay into the status row. */
function SkipDelayButton({ disabled }: { disabled: boolean }): React.JSX.Element {
  const t = useTranslate()
  const hint = t(
    'settings.updateDelay.skipDelayOnceHint',
    'Check for this release now. Your delay setting stays the same.'
  )
  return (
    <Button
      variant="outline"
      size="sm"
      type="button"
      title={disabled ? undefined : hint}
      disabled={disabled}
      onClick={() => runUpdateCheck({ ignoreUpdateDelay: true })}
    >
      {t('settings.about.action.skipDelay', 'Skip delay')}
    </Button>
  )
}

function DownloadUpdateButton(): React.JSX.Element {
  const t = useTranslate()
  return (
    <Button
      variant="default"
      size="sm"
      onClick={() => {
        void window.api.updater.download().catch((error) => {
          toast.error(
            t(
              'auto.components.settings.GeneralUpdateSettingsSection.02dc082e70',
              'Could not start the update download.'
            ),
            { description: readIpcErrorDetail(error) ?? String(error) }
          )
        })
      }}
    >
      <Download className="size-3.5" />
      {t('auto.components.settings.GeneralUpdateSettingsSection.downloadUpdate', 'Download update')}
    </Button>
  )
}

function RestartToUpdateButton({
  installing,
  onRestart
}: {
  installing?: boolean
  onRestart: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Button variant="default" size="sm" onClick={onRestart} disabled={installing}>
      <Download className="size-3.5" />
      {t(
        'auto.components.settings.GeneralUpdateSettingsSection.restartToUpdate',
        'Restart to update'
      )}
    </Button>
  )
}

function RetryInstallButton({ onRetry }: { onRetry: () => void }): React.JSX.Element {
  const t = useTranslate()
  return (
    <Button variant="default" size="sm" onClick={onRetry}>
      <RefreshCw className="size-3.5" />
      {t('auto.components.UpdateCard.b3b02a9d84', 'Try again')}
    </Button>
  )
}

type ReleaseSourceUpdateRowProps = {
  updateStatus: UpdateStatus
  appVersion: string | null
  /** macOS staged the update for a normal quit and a restart can't install it now. */
  showManualRestart: boolean
  /** No download target is known, so an error reads as a failed check. */
  checkFailed: boolean
  /** The team turned updates off, so nothing here may start a check. */
  checksBlocked: boolean
  /** Upstream's primary action for this state; only its Skip delay has no fork button. */
  action: UpdateStatusAction
  onRestart: () => void
}

/**
 * LOCAL: the About status row of a multi-source build, one download per release source. An
 * upstream build has one source and keeps upstream's row; the source read is never issued for it.
 */
export function ReleaseSourceUpdateRow({
  updateStatus,
  appVersion,
  showManualRestart,
  checkFailed,
  checksBlocked,
  action,
  onRestart
}: ReleaseSourceUpdateRowProps): React.JSX.Element {
  const t = useTranslate()
  const releaseSources = useReleaseSourceStatuses(true)
  const runningSource = appVersion
    ? getReleaseSource(getVersionReleaseSource(appVersion) ?? '')
    : null
  const localBuildOffered = updateStatus.source === 'local'
  const installRetryOffered =
    !showManualRestart &&
    updateStatus.state === 'error' &&
    updateStatus.retryAction === 'install' &&
    updateStatus.retryable !== false
  // An automatic install restarts by itself, so it offers no restart button.
  const automaticInstall =
    updateStatus.state === 'downloaded' &&
    updateStatus.automaticDownload === true &&
    updateStatus.installing === true

  const handleCheck = (event: React.MouseEvent<HTMLButtonElement>): void => {
    runUpdateCheck(getUpdateCheckClickOptions(event))
    // Why force: the click means "what is out there now", not "what did the cache say five minutes ago".
    void releaseSources.reload({ force: true })
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm">
          {runningSource
            ? t(
                'auto.components.settings.GeneralUpdateSettingsSection.currentVersionWithSource',
                'Current version: {{value0}} · {{value1}}',
                { value0: appVersion ?? '...', value1: runningSource.label }
              )
            : t('settings.general.about.version', 'Orca {{version}}', {
                version: appVersion ?? '…'
              })}
        </span>
        <div className="flex flex-wrap items-center gap-3">
          <CheckForUpdatesButton
            updateStatus={updateStatus}
            onCheck={handleCheck}
            holdWhileStaged
            blocked={checksBlocked}
          />
          {action.kind === 'skip-delay' ? <SkipDelayButton disabled={action.disabled} /> : null}
          {updateStatus.state === 'downloaded' && !automaticInstall && !showManualRestart ? (
            <RestartToUpdateButton installing={updateStatus.installing} onRestart={onRestart} />
          ) : installRetryOffered ? (
            <RetryInstallButton onRetry={onRestart} />
          ) : localBuildOffered && updateStatus.state === 'available' ? (
            // Why: a local build (Option-click on macOS) is no source's release, so it keeps
            // the generic action instead of wearing a source button's label.
            <DownloadUpdateButton />
          ) : null}
          <ReleaseSourceDownloadButtons
            sources={releaseSources.sources}
            loading={releaseSources.loading}
            placeholders={RELEASE_SOURCES}
            runningSourceId={runningSource?.id ?? null}
            updateStatus={updateStatus}
            appVersion={appVersion}
            checksBlocked={checksBlocked}
          />
        </div>
      </div>

      {showManualRestart && (
        // The action follows its copy and wraps below it, end-aligned, when narrow.
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <p className="text-xs text-muted-foreground">
            <span className="block font-medium text-foreground">
              {t('updates.installOnQuit.title', 'Update ready to install')}
            </span>
            {t('updates.installOnQuit.summary', 'Quit Orca. Reopen after installation.')}
          </p>
          <Button
            variant="default"
            size="sm"
            onClick={() => void window.api.app.quit().catch(console.error)}
            className="ms-auto"
          >
            <Power className="size-3.5" />
            {t('updates.installOnQuit.quit', 'Quit Orca')}
          </Button>
        </div>
      )}
      <p className="text-xs text-muted-foreground empty:hidden">
        {showManualRestart ? null : updateStatus.state === 'error' && updateStatus.installBlock ? (
          getUpdateInstallBlockGuidance(updateStatus.installBlock, t).explainer
        ) : !localBuildOffered ? (
          <ReleaseSourceUpdateHint
            runningSourceId={runningSource?.id ?? null}
            updateStatus={updateStatus}
            checkFailed={checkFailed}
          />
        ) : (
          <SingleSourceUpdateHint updateStatus={updateStatus} checkFailed={checkFailed} />
        )}
      </p>
      <ReleaseSourceListErrors sources={releaseSources.sources} error={releaseSources.error} />
    </div>
  )
}
