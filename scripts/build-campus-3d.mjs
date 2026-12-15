import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(__dirname, '..')
const srcDir = join(repoRoot, 'scripts', 'campus-3d-src')
const outDir = join(repoRoot, 'public', 'campus-3d')
const esbuildBin = join(
  repoRoot,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'esbuild.cmd' : 'esbuild'
)
const threeLicensePath = join(repoRoot, 'node_modules', 'three', 'LICENSE')

mkdirSync(outDir, { recursive: true })

const bundleArgs = [
  join(srcDir, 'viewer.js'),
  '--bundle',
  '--format=iife',
  '--minify',
  '--legal-comments=none',
  '--loader:.css=text'
]
const bundleCode = process.platform === 'win32'
  ? execFileSync('cmd.exe', ['/d', '/c', esbuildBin, ...bundleArgs], {
      cwd: repoRoot,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024
    })
  : execFileSync(esbuildBin, bundleArgs, {
      cwd: repoRoot,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024
    })

const license = readFileSync(threeLicensePath, 'utf8').trim()
writeFileSync(join(outDir, 'viewer.bundle.js'), `/*!\n${license}\n*/\n${bundleCode}`, 'utf8')
copyFileSync(join(srcDir, 'viewer.css'), join(outDir, 'viewer.css'))
copyFileSync(join(srcDir, 'viewer.html'), join(outDir, 'index.html'))

process.stdout.write(`Built campus-3d static bundle into ${outDir}\n`)
