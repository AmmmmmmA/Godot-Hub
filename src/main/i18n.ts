import { normalizeLocale, translate, type Locale, type T, type Values } from '../shared/i18n'

/**
 * 主进程当前语言。默认中文；启动时从 settings.language 初始化，设置变化时再更新。
 * 主进程产生的错误消息、托盘菜单、任务标题都走这里，保证和界面语言一致。
 */
let current: Locale = normalizeLocale(process.env['GODOTHUB_LOCALE'])

export const setMainLocale = (locale?: string | null): void => {
  current = normalizeLocale(locale)
}

export const getMainLocale = (): Locale => current

export const t: T = (source: string, values?: Values) => translate(current, source, values)
