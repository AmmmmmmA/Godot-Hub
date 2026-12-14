import { t } from '../i18n'
import type { CatalogItem } from '../../shared/types'
import { fetchJdkCatalog } from './adoptium'
import { fetchAndroidCatalog } from './android'
import { fetchGodotCatalog } from './godot'
import { fetchGradleCatalog } from './gradle'

/** 引擎 + 组件统一清单；单个源失败不影响其它源 */
export async function fetchAllCatalog(force = false): Promise<CatalogItem[]> {
  const results = await Promise.allSettled([
    fetchGodotCatalog(force),
    fetchJdkCatalog(force),
    fetchAndroidCatalog(force),
    fetchGradleCatalog()
  ])

  const items: CatalogItem[] = []
  for (const result of results) {
    if (result.status === 'fulfilled') items.push(...result.value)
  }
  if (items.length === 0) throw new Error(t('所有组件源均不可用（检查网络或代理）'))
  return items
}
