import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

/** 渲染层由 Vite 直接构建：root 指到 src/renderer，产物给 Tauri 打包用 */
export default defineConfig({
  root: 'src/renderer',
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true
  },
  build: {
    outDir: '../../dist/renderer',
    emptyOutDir: true
  }
})