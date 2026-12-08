import { is } from '@electron-toolkit/utils'
import { existsSync, mkdirSync } from 'fs'
import { app } from 'electron'
import path from 'path'

export const homeDir = app.getPath('home')

export function isPortable(): boolean {
  return existsSync(path.join(exeDir(), 'PORTABLE'))
}

export function dataDir(): string {
  if (isPortable()) {
    return path.join(exeDir(), 'data')
  }
  return app.getPath('userData')
}

export function taskDir(): string {
  const dir = path.join(app.getPath('userData'), 'tasks')
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true })
  }
  return dir
}

export function exeDir(): string {
  return path.dirname(exePath())
}

export function exePath(): string {
  return app.getPath('exe')
}

export function resourcesDir(): string {
  if (is.dev) {
    // In dev __dirname is <project>/out/main, so ../.. resolves to the
    // project root which contains the `resources/` folder with all
    // Nexus runtime binaries (tgws/, zapret/, icon files).
    const root = path.join(__dirname, '../..')
    return path.join(root, 'resources')
  }
  if (app.getAppPath().endsWith('asar')) {
    return process.resourcesPath
  }
  return path.join(app.getAppPath(), 'resources')
}

export function resourcesFilesDir(): string {
  return path.join(resourcesDir(), 'files')
}

export function themesDir(): string {
  return path.join(dataDir(), 'themes')
}

export function appConfigPath(): string {
  return path.join(dataDir(), 'config.yaml')
}

export function logDir(): string {
  return path.join(dataDir(), 'logs')
}

export function logPath(): string {
  const date = new Date()
  const name = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`
  return path.join(logDir(), `${name}.log`)
}

export function runtimeDir(): string {
  return path.join(dataDir(), 'runtime')
}

export function tgwsRuntimeDir(): string {
  return path.join(runtimeDir(), 'tgws')
}

export function tgwsBinaryPath(): string {
  // The upstream Windows release is a tray app. Nexus deliberately uses the
  // console core built from the same Flowseal source so it owns the only tray.
  const runtimeCore = path.join(tgwsRuntimeDir(), 'TgWsProxy_core.exe')
  if (existsSync(runtimeCore)) return runtimeCore

  const bundledCore = path.join(resourcesDir(), 'tgws', 'TgWsProxy_core.exe')
  if (existsSync(bundledCore)) return bundledCore

  // Compatibility fallback for installations made before the console core.
  return path.join(resourcesDir(), 'tgws', 'TgWsProxy_windows.exe')
}

export function zapretRuntimeDir(): string {
  return path.join(runtimeDir(), 'zapret')
}

export function zapretBundleDir(): string {
  const rt = zapretRuntimeDir()
  if (existsSync(path.join(rt, 'general.bat'))) return rt
  return path.join(resourcesDir(), 'zapret')
}

export function zapretBinaryPath(): string {
  const dir = zapretBundleDir()
  // zapret2 (2.x) ships winws2.exe; classic zapret uses winws.exe.
  const winws2 = path.join(dir, 'bin', 'winws2.exe')
  if (existsSync(winws2)) return winws2
  return path.join(dir, 'bin', 'winws.exe')
}

export function singboxRuntimeDir(): string {
  return path.join(runtimeDir(), 'singbox')
}

export function singboxBinaryPath(): string {
  const rt = path.join(singboxRuntimeDir(), 'singbox.exe')
  if (existsSync(rt)) return rt
  return path.join(resourcesDir(), 'singbox', 'singbox.exe')
}
