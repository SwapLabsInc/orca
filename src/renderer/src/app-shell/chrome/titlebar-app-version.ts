import { useEffect, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { swapLabsString } from '@/swaplabs/swaplabs-strings'

export type TitlebarAppVersion = {
  /** The upstream Orca version the build is based on, e.g. `1.4.197` or `1.4.198-rc.1`. */
  upstream: string
  /** The last segment of the fork suffix, e.g. `3` for `1.4.197-swaplabs.3`. */
  revision: string | null
}

const SWAPLABS_SUFFIX = /[-.]swaplabs(?:\.(.*))?$/

export function parseTitlebarAppVersion(version: string): TitlebarAppVersion | null {
  const trimmed = version.trim()
  if (!trimmed) {
    return null
  }
  const match = SWAPLABS_SUFFIX.exec(trimmed)
  if (!match) {
    return { upstream: trimmed, revision: null }
  }
  const revision = match[1]?.split('.').pop()
  return {
    upstream: trimmed.slice(0, match.index),
    revision: revision ? revision : null
  }
}

function useTitlebarAppVersion(): TitlebarAppVersion | null {
  const [appVersion, setAppVersion] = useState<TitlebarAppVersion | null>(null)
  useEffect(() => {
    let cancelled = false
    // Why a promise first: a window without the updater API must reject, not throw into the titlebar.
    Promise.resolve()
      .then(() => window.api.updater.getVersion())
      .then((version) => {
        if (!cancelled) {
          setAppVersion(parseTitlebarAppVersion(version))
        }
      })
      // Why: without a version the label stays "Forca (SwapLabs)" rather than failing the titlebar.
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])
  return appVersion
}

export function useTitlebarAppName(): string {
  const t = useTranslate()
  const appVersion = useTitlebarAppVersion()
  const name = swapLabsString(t, 'titlebarAppName', {
    version: appVersion ? ` ${appVersion.upstream}` : '',
    revision: appVersion?.revision ? `/${appVersion.revision}` : ''
  })
  // Why: upstream's label stays the fallback, and its catalog entry needs a call site now that the fork's name is not in the catalogs.
  return name || t('auto.App.5096cbbc86', 'Orca')
}
