import { execSync } from 'node:child_process'
import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

const shared = resolve(__dirname, 'src/shared')

function gitValue(command: string, fallback: string): string {
  try {
    return execSync(command, { cwd: __dirname, encoding: 'utf8' }).trim() || fallback
  } catch {
    return fallback
  }
}

const buildInfo = {
  buildTime: new Date().toISOString(),
  commit: gitValue('git rev-parse --short HEAD', 'dev'),
  tag: gitValue('git describe --tags --always', 'dev')
}
const buildDefine = {
  __BUILD_TIME__: JSON.stringify(buildInfo.buildTime),
  __GIT_COMMIT__: JSON.stringify(buildInfo.commit),
  __GIT_TAG__: JSON.stringify(buildInfo.tag)
}

export default defineConfig({
  main: {
    define: buildDefine,
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { '@shared': shared } },
    build: {
      rollupOptions: { input: { index: resolve(__dirname, 'src/main/index.ts') } }
    }
  },
  preload: {
    define: buildDefine,
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: { '@shared': shared } },
    build: {
      rollupOptions: { input: { index: resolve(__dirname, 'src/preload/index.ts') } }
    }
  },
  renderer: {
    define: buildDefine,
    root: resolve(__dirname, 'src/renderer'),
    resolve: {
      alias: {
        '@shared': shared,
        '@renderer': resolve(__dirname, 'src/renderer/src')
      }
    },
    plugins: [react()],
    build: {
      rollupOptions: { input: { index: resolve(__dirname, 'src/renderer/index.html') } }
    }
  }
})
