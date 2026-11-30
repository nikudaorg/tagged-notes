/**
 * Builds the desktop app.
 *
 *   node scripts/build.ts                       compile into dist/ (what `electron .` runs)
 *   node scripts/build.ts --package             also package it as a standalone app in out/
 *   node scripts/build.ts --package --install   package it and install it to ~/Applications instead (macOS)
 *
 * Options: --name "My Notes" (default "Notes"), --url http://localhost:4317 (the server's default address).
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { packager } from '@electron/packager'
import { appConfigFileName, appConfigSchema } from '../src/config.ts'

const desktopDir = path.resolve(import.meta.dirname, '..')
const { values: args } = parseArgs({
  options: {
    name: { type: 'string', default: 'Notes' },
    url: { type: 'string', default: 'http://localhost:4317' },
    package: { type: 'boolean', default: false },
    install: { type: 'boolean', default: false },
  },
})
if (args.install && !args.package) throw new Error('--install needs --package')
if (args.install && process.platform !== 'darwin') throw new Error('--install is only supported on macOS')

const config = appConfigSchema.parse({ name: args.name, serverUrl: args.url })

fs.rmSync(path.join(desktopDir, 'dist'), { recursive: true, force: true })
execFileSync(path.join(desktopDir, 'node_modules/.bin/tsc'), ['-p', 'tsconfig.build.json'], { cwd: desktopDir, stdio: 'inherit' })
fs.writeFileSync(path.join(desktopDir, 'dist', appConfigFileName), JSON.stringify(config, null, 2))
console.log(`Built dist/ for "${config.name}" at ${config.serverUrl}`)

if (args.package) {
  // When installing, package into a temporary folder: a second copy left in out/ would show up in Spotlight too.
  const outDir = args.install ? fs.mkdtempSync(path.join(os.tmpdir(), 'notes-desktop-')) : path.join(desktopDir, 'out')
  const [packaged] = await packager({
    dir: desktopDir,
    out: outDir,
    overwrite: true,
    name: config.name,
    appBundleId: 'local.notes-app.desktop',
    appCategoryType: 'public.app-category.productivity',
    icon: path.join(desktopDir, 'assets/icon.icns'),
    asar: true,
    prune: true,
    ignore: [/^\/(src|scripts|assets|out)(\/|$)/, /^\/node_modules\/\./, /^\/tsconfig.*\.json$/, /^\/pnpm-[^/]*\.yaml$/],
  })
  if (packaged === undefined) throw new Error('packager produced no app')
  const bundle = path.join(packaged, `${config.name}.app`)
  if (process.platform === 'darwin') {
    // Renaming the bundle invalidates Electron's signature; Apple silicon refuses to run unsigned code.
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', bundle], { stdio: 'inherit' })
  }
  console.log(`Packaged ${process.platform === 'darwin' ? bundle : packaged}`)

  if (args.install) {
    const target = path.join(os.homedir(), 'Applications', `${config.name}.app`)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.rmSync(target, { recursive: true, force: true })
    execFileSync('ditto', [bundle, target], { stdio: 'inherit' })
    // Registers it right away for Spotlight, Raycast and Launchpad.
    execFileSync('/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister', ['-f', target])
    fs.rmSync(outDir, { recursive: true, force: true })
    console.log(`Installed ${target}`)
  }
}
