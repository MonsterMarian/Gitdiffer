import { build } from 'esbuild'
import { mkdirSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const rootDir = resolve(__dirname, '..')
const outDir = resolve(rootDir, 'dist-electron')

mkdirSync(outDir, { recursive: true })

await Promise.all([
  build({
    entryPoints: [resolve(rootDir, 'electron/main.ts')],
    outfile: resolve(outDir, 'main.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    external: ['electron'],
    sourcemap: true,
  }),
  build({
    entryPoints: [resolve(rootDir, 'electron/preload.ts')],
    outfile: resolve(outDir, 'preload.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    external: ['electron'],
    sourcemap: true,
  }),
])

console.log('Built Electron main & preload into dist-electron/')
