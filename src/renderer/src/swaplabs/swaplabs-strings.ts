import { i18n } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import catalog from './swaplabs-strings.json'

export type SwapLabsStringKey = keyof typeof catalog.en

// No resources are registered under this namespace, so t() only fills in the text it is given and can never read an upstream key.
const UNREGISTERED_NAMESPACE = 'swaplabs'

const translations: Record<string, Partial<Record<SwapLabsStringKey, string>> | undefined> = catalog

function localizedText(key: SwapLabsStringKey): string {
  for (const language of i18n.languages) {
    const text = translations[language]?.[key]
    if (text) {
      return text
    }
  }
  return catalog.en[key]
}

/** The fork's own copy, kept in swaplabs-strings.json and out of upstream's locale catalogs. */
export function swapLabsString(
  t: Translate,
  key: SwapLabsStringKey,
  values?: Record<string, string | number>
): string {
  return t(key, localizedText(key), { ...values, ns: UNREGISTERED_NAMESPACE })
}
