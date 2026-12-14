import { t } from '../i18n'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import yauzl from 'yauzl'

/**
 * 流式解压 zip / tpz，避免 1GB 级模板包被整包读进内存
 */
export function extractZip(
  zipPath: string,
  targetDir: string,
  onEntry?: (entryName: string) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    mkdirSync(targetDir, { recursive: true })
    yauzl.open(zipPath, { lazyEntries: true, autoClose: true }, (err, zipfile) => {
      if (err || !zipfile) {
        reject(err ?? new Error(t('无法打开压缩包')))
        return
      }

      zipfile.on('error', reject)
      zipfile.readEntry()

      zipfile.on('entry', (entry: yauzl.Entry) => {
        const name = entry.fileName.replace(/\\/g, '/')
        if (name.startsWith('/') || name.includes('..')) {
          zipfile.readEntry()
          return
        }
        onEntry?.(name)

        if (/\/$/.test(name)) {
          mkdirSync(`${targetDir}/${name}`, { recursive: true })
          zipfile.readEntry()
          return
        }

        zipfile.openReadStream(entry, (streamErr, stream) => {
          if (streamErr || !stream) {
            reject(streamErr ?? new Error(t('读取压缩项失败')))
            return
          }
          const fullPath = `${targetDir}/${name}`
          mkdirSync(dirname(fullPath), { recursive: true })
          const out = require('node:fs').createWriteStream(fullPath)
          stream.pipe(out)
          out.on('finish', () => zipfile.readEntry())
          out.on('error', reject)
        })
      })

      zipfile.on('end', () => resolve())
    })
  })
}
