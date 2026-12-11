// 从 build/godot-icon.svg 渲染透明底官方徽标：node scripts/make-godot-logo.mjs
import { readFileSync, writeFileSync } from 'node:fs'

const svg = readFileSync('build/godot-icon.svg', 'utf-8')
const svgBase64 = Buffer.from(svg).toString('base64')

const targets = await (await fetch('http://127.0.0.1:9222/json')).json()
const page = targets.find((t) => t.type === 'page')
const ws = new WebSocket(page.webSocketDebuggerUrl)
let id = 0
const pending = new Map()
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const msgId = ++id
    pending.set(msgId, { resolve, reject })
    ws.send(JSON.stringify({ id: msgId, method, params }))
  })
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data)
  if (!msg.id) return
  const slot = pending.get(msg.id)
  if (!slot) return
  pending.delete(msg.id)
  msg.error ? slot.reject(new Error(JSON.stringify(msg.error))) : slot.resolve(msg.result)
}
await new Promise((resolve) => (ws.onopen = resolve))

const expr = `(async () => {
  const src = 'data:image/svg+xml;base64,${svgBase64}'
  const img = new Image()
  img.src = src
  await img.decode()

  const S = 1024
  const c = document.createElement('canvas')
  c.width = S; c.height = S
  const ctx = c.getContext('2d')
  ctx.drawImage(img, 0, 0, S, S)

  // 裁掉透明外边，再补 3% 内边距，得到紧凑徽标
  const d = ctx.getImageData(0, 0, S, S).data
  let minX = S, minY = S, maxX = 0, maxY = 0
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      if (d[(y * S + x) * 4 + 3] > 8) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }
  const w = maxX - minX + 1
  const h = maxY - minY + 1
  const pad = Math.round(Math.max(w, h) * 0.03)
  const side = Math.max(w, h) + pad * 2

  const out = document.createElement('canvas')
  out.width = side; out.height = side
  const octx = out.getContext('2d')
  octx.drawImage(c, minX, minY, w, h, (side - w) / 2, (side - h) / 2, w, h)

  const big = document.createElement('canvas')
  big.width = 512; big.height = 512
  const bctx = big.getContext('2d')
  bctx.imageSmoothingQuality = 'high'
  bctx.drawImage(out, 0, 0, 512, 512)
  return big.toDataURL('image/png').split(',')[1]
})()`

const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
if (!r.result?.value) throw new Error('render failed: ' + JSON.stringify(r))
const png = Buffer.from(r.result.value, 'base64')
writeFileSync('build/godot-logo-512.png', png)
console.log('wrote build/godot-logo-512.png', png.length)

// 输出 96px 版本给渲染层用
const shrunk = await send('Runtime.evaluate', {
  expression: `(async () => {
    const img = new Image()
    img.src = 'data:image/png;base64,${png.toString('base64')}'
    await img.decode()
    const c = document.createElement('canvas')
    c.width = 192; c.height = 192
    const ctx = c.getContext('2d')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, 192, 192)
    return c.toDataURL('image/png').split(',')[1]
  })()`,
  returnByValue: true,
  awaitPromise: true
})
writeFileSync('src/renderer/src/assets/godot-logo.png', Buffer.from(shrunk.result.value, 'base64'))
console.log('wrote src/renderer/src/assets/godot-logo.png')
ws.close()
