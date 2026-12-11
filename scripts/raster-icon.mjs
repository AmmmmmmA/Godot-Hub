import { readFileSync, writeFileSync } from 'node:fs'

const svg = readFileSync('build/icon-flat.svg', 'base64')
const targets = await (await fetch('http://127.0.0.1:9222/json')).json()
const page = targets.find((t) => t.type === 'page')
const ws = new WebSocket(page.webSocketDebuggerUrl)
let nextId = 1
const pending = new Map()
const send = (method, params = {}, timeout = 40000) =>
  new Promise((resolve) => {
    const id = nextId++
    const timer = setTimeout(() => {
      pending.delete(id)
      resolve({ timeout: true })
    }, timeout)
    pending.set(id, (v) => {
      clearTimeout(timer)
      resolve(v)
    })
    ws.send(JSON.stringify({ id, method, params }))
  })
ws.addEventListener('message', (event) => {
  const msg = JSON.parse(event.data)
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg.result ?? msg.error)
    pending.delete(msg.id)
  }
})
await new Promise((r) => ws.addEventListener('open', r))

const sizes = [1024, 512, 256, 128, 96, 64, 48, 32, 24, 16]
const expr = `(async () => {
  const img = new Image()
  img.src = 'data:image/svg+xml;base64,${svg}'
  await img.decode()
  const out = {}
  for (const size of ${JSON.stringify(sizes)}) {
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, size, size)
    out[size] = canvas.toDataURL('image/png').split(',')[1]
  }
  return out
})()`

const res = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, 50000)
const data = res?.result?.value
if (!data || typeof data !== 'object') {
  console.log('render failed', JSON.stringify(res).slice(0, 300))
  process.exit(1)
}
for (const size of sizes) {
  writeFileSync(`build/icon-${size}.png`, Buffer.from(data[size], 'base64'))
}
writeFileSync('build/icon.png', Buffer.from(data[1024], 'base64'))
writeFileSync('resources/icon.png', Buffer.from(data[512], 'base64'))
writeFileSync('src/renderer/src/assets/icon.png', Buffer.from(data[96], 'base64'))
console.log('rendered', sizes.join(','))
ws.close()
process.exit(0)
