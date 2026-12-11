import type { CatalogItem } from '../../shared/types'

export const GRADLE_VERSION = '8.10'

export function gradleCatalog(): CatalogItem[] {
  return [
    {
      id: `gradle:${GRADLE_VERSION}`,
      kind: 'gradle',
      label: `Gradle ${GRADLE_VERSION}`,
      version: GRADLE_VERSION,
      platform: 'windows',
      arch: 'x64',
      url: `https://services.gradle.org/distributions/gradle-${GRADLE_VERSION}-bin.zip`,
      sizeBytes: 0,
      strategy: 'unzip',
      requires: ['jdk']
    }
  ]
}

/** Gradle 的 .sha256 就在包旁边，安装时按需取 */
export async function fetchGradleCatalog(): Promise<CatalogItem[]> {
  return gradleCatalog()
}
