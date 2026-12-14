import { createContext, useContext, useMemo, type ReactNode, type JSX } from 'react'
import { DEFAULT_LOCALE, makeT, type Locale, type T } from '../../shared/i18n'

interface I18nValue {
  locale: Locale
  t: T
}

const I18nContext = createContext<I18nValue>({ locale: DEFAULT_LOCALE, t: makeT(DEFAULT_LOCALE) })

export function I18nProvider({ locale, children }: { locale: Locale; children: ReactNode }): JSX.Element {
  const value = useMemo(() => ({ locale, t: makeT(locale) }), [locale])
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>
}

export const useI18n = (): I18nValue => useContext(I18nContext)
export const useT = (): T => useContext(I18nContext).t
export const useLocale = (): Locale => useContext(I18nContext).locale
