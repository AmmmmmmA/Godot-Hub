import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { promises as fsp } from 'node:fs'
import { join } from 'node:path'
import type { CatalogItem } from '../../shared/types'
import { componentsDir } from '../paths'
import { extractZip } from './unzip'

export const jdkDir = (): string => join(componentsDir, 'jdk')
export const androidDir = (): string => join(componentsDir, 'android-sdk')
export const gradleDir = (): string => join(componentsDir, 'gradle')

/** 解压出来的目录通常套了一层，把它拍平到目标路径 */
async function settleInto(source: string, target: string): Promise<void> {
  mkdirSync(join(target, '..'), { recursive: true })
  if (existsSync(target)) rmSync(target, { recursive: true, force: true })
  try {
    await fsp.rename(source, target)
  } catch {
    await fsp.cp(source, target, { recursive: true })
    rmSync(source, { recursive: true, force: true })
  }
}

function flattenRoot(temp: string): string {
  const entries = readdirSync(temp)
  if (entries.length === 1) {
    const only = join(temp, entries[0])
    try {
      if (statSync(only).isDirectory()) return only
    } catch {
      /* 忽略 */
    }
  }
  return temp
}

export async function installJdk(zip: string, version: string, jobId: string): Promise<string> {
  const temp = join(jdkDir(), `.tmp-${jobId.slice(0, 8)}`)
  rmSync(temp, { recursive: true, force: true })
  await extractZip(zip, temp)

  let root = flattenRoot(temp)
  // JDK 包可能多套一层（jdk-17.0.13+11）
  for (const entry of readdirSync(root)) {
    if (/bin/i.test(entry) && statSync(join(root, entry)).isDirectory()) break
    if (statSync(join(root, entry)).isDirectory() && existsSync(join(root, entry, 'bin'))) {
      root = join(root, entry)
      break
    }
  }

  const target = join(jdkDir(), version)
  await settleInto(root, target)
  rmSync(temp, { recursive: true, force: true })
  return target
}

/** cmdline-tools / platform-tools / build-tools / platforms 都走同一套落盘规则 */
export async function installAndroidPackage(
  zip: string,
  item: CatalogItem,
  jobId: string
): Promise<string> {
  const path = item.id.replace('android:', '')
  const target =
    path === 'cmdline-tools;latest'
      ? join(androidDir(), 'cmdline-tools', 'latest')
      : join(androidDir(), ...path.split(';'))

  const temp = join(androidDir(), `.tmp-${jobId.slice(0, 8)}`)
  rmSync(temp, { recursive: true, force: true })
  await extractZip(zip, temp)
  await settleInto(flattenRoot(temp), target)
  rmSync(temp, { recursive: true, force: true })

  ensureAndroidLicenses()
  return target
}

/** 预写 license 哈希，避免 sdkmanager / Gradle 卡在交互式授权 */
export function ensureAndroidLicenses(): void {
  const licenses = join(androidDir(), 'licenses')
  mkdirSync(licenses, { recursive: true })
  const sdkLicense = ['24333f8a63b6825ea9c5514f83c2829b004d1fee', 'd56f5187479451eabf01fb78af6dfcb131a6481e']
  writeFileSync(join(licenses, 'android-sdk-license'), `${sdkLicense.join('\n')}\n`, 'utf-8')
  writeFileSync(join(licenses, 'android-sdk-preview-license'), '84831b9409646a918e30573bab4c9c91346d8abd\n', 'utf-8')
}

export async function installGradle(zip: string, version: string, jobId: string): Promise<string> {
  const temp = join(gradleDir(), `.tmp-${jobId.slice(0, 8)}`)
  rmSync(temp, { recursive: true, force: true })
  await extractZip(zip, temp)
  const target = join(gradleDir(), version)
  await settleInto(flattenRoot(temp), target)
  rmSync(temp, { recursive: true, force: true })
  return target
}
