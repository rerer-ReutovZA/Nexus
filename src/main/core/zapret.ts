import { spawn, spawnSync, ChildProcess } from 'child_process'
import {
  existsSync,
  readdirSync,
  readFileSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  renameSync,
  copyFileSync
} from 'fs'
import path from 'path'
import AdmZip from 'adm-zip'
import { BrowserWindow } from 'electron'
import { zapretBundleDir, zapretRuntimeDir, resourcesDir } from '../utils/dirs'
import { getAppConfig, patchAppConfig } from '../config'
import { pluginManager } from './plugin-manager'

export interface StrategyDescriptor {
  file: string
  title: string
  description: string
}

// Far Cry 6 authenticates through Ubisoft Connect on HTTPS and then opens
// high TCP/UDP game ports. The normal hostlists do not include Ubisoft, so
// the game-filter alone cannot catch the launch/authentication traffic.
const FARCRY6_HOSTS = [
  'ubisoft.com',
  'ubi.com',
  'ubisoftconnect.com',
  'uplay.com',
  'account.ubisoft.com',
  'connect.ubisoft.com',
  'connect.cdn.ubisoft.com',
  'dmx.upc.ubisoft.com',
  'channel-service.upc.ubi.com',
  'public-ubiservices.ubi.com',
  'public-ws-ubiservices.ubi.com',
  'ubiservices.cdn.ubi.com',
  'static3.cdn.ubi.com',
  'uplaypc-s-ubisoft.cdn.ubi.com',
  'ubistatic2-a.akamaihd.net',
  'ubisoft-avatars.akamaized.net',
  'files.cdn.ubisoft.com',
  'overlay.cdn.ubisoft.com',
  'wallet.ecom.ubi.com'
]

const FARCRY6_HOSTS_BEGIN = '# Nexus Far Cry 6 DNS BEGIN'
const FARCRY6_HOSTS_END = '# Nexus Far Cry 6 DNS END'

let child: ChildProcess | null = null
let status: CoreStatus = { state: 'stopped' }

/**
 * Binary names used by the supported zapret cores:
 *  - winws.exe   — classic zapret (1.x)
 *  - winws2.exe  — zapret2 (2.x, Lua-based)
 * Both may be present in transitional bundles, so every process check must
 * consider the whole list.
 */
const ZAPRET_IMAGE_NAMES = ['winws2.exe', 'winws.exe'] as const

/** Resolve the actual core binary inside a bundle directory, if any. */
export function findZapretBinary(dir: string): string | null {
  for (const image of ZAPRET_IMAGE_NAMES) {
    const candidate = path.join(dir, 'bin', image)
    if (existsSync(candidate)) return candidate
  }
  return null
}

function broadcast(channel: string, ...args: unknown[]): void {
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send(channel, ...args)
  }
}

function log(type: ControllerLog['type'], payload: string): void {
  broadcast('log', {
    time: Date.now(),
    type,
    source: 'zapret',
    payload
  } satisfies ControllerLog)
}

function setStatus(next: Partial<CoreStatus>): void {
  status = { ...status, ...next }
  broadcast('zapret:status', status)
  pluginManager.emitEvent('zapret:status', status)
}

export function getZapretStatus(): CoreStatus {
  return status
}

/**
 * Scan zapretBundleDir() for `general*.bat` and extract the first
 * one-line REM/rem comment as a description. Returns an empty array
 * if the bundle isn't present yet.
 */
export function listStrategies(): StrategyDescriptor[] {
  const dir = zapretBundleDir()
  if (!existsSync(dir)) return []
  const out: StrategyDescriptor[] = []
  for (const f of readdirSync(dir)) {
    if (!/^general.*\.bat$/i.test(f)) continue
    const full = path.join(dir, f)
    let description = ''
    try {
      const head = readFileSync(full, 'utf-8').split(/\r?\n/).slice(0, 14)
      for (const line of head) {
        const m = line.match(/^\s*(?:::|REM)\s*(.+)$/i)
        if (m) {
          const text = m[1].trim()
          // zapret2 strategies start with a code-page marker such as
          // `:: 65001 - UTF-8`; skip it and keep looking for a real note.
          if (/^\d+\s*[-–]\s*UTF-?8$/i.test(text)) continue
          description = text
          break
        }
      }
    } catch {
      /* noop */
    }
    out.push({
      file: f,
      title: f.replace(/\.bat$/i, ''),
      description
    })
  }
  return out.sort((a, b) => a.title.localeCompare(b.title))
}

function updateFarCry6ZapretLists(): void {
  const listsDir = path.join(zapretBundleDir(), 'lists')
  if (!existsSync(listsDir)) mkdirSync(listsDir, { recursive: true })
  const generalPath = path.join(listsDir, 'list-general-user.txt')
  const excludePath = path.join(listsDir, 'list-exclude-user.txt')
  const hostSet = new Set(FARCRY6_HOSTS)

  const readList = (file: string): string[] => {
    try {
      return existsSync(file)
        ? readFileSync(file, 'utf-8')
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean)
        : []
    } catch {
      // The normal Zapret startup will surface a permissions error if the
      // bundle is not writable; keep the profile itself usable in that case.
      return []
    }
  }

  // Remove the previous profile entries from the target list. They must be
  // excluded from desync, otherwise the launcher TLS/Demux handshake is
  // modified before Ubisoft can establish its service channel.
  const general = readList(generalPath).filter((line) => !hostSet.has(line.toLowerCase()))
  const excluded = [...new Set([...readList(excludePath), ...FARCRY6_HOSTS])]
  writeFileSync(generalPath, `${general.join('\n')}${general.length ? '\n' : ''}`, 'utf-8')
  writeFileSync(excludePath, `${excluded.join('\n')}\n`, 'utf-8')
}

interface DohAnswer {
  type?: number
  data?: string
}

interface DohResponse {
  Answer?: DohAnswer[]
}

async function resolveDoh(host: string): Promise<string[]> {
  const providers = [
    `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=A`,
    `https://dns.google/resolve?name=${encodeURIComponent(host)}&type=A`
  ]
  for (const url of providers) {
    try {
      const response = await fetch(url, { headers: { accept: 'application/dns-json' } })
      if (!response.ok) continue
      const payload = (await response.json()) as DohResponse
      const ips = (payload.Answer ?? [])
        .filter((answer) => answer.type === 1 && typeof answer.data === 'string')
        .map((answer) => answer.data!.trim())
        .filter((ip) => /^\d{1,3}(?:\.\d{1,3}){3}$/.test(ip))
      if (ips.length) return [...new Set(ips)]
    } catch {
      // Try the second provider before surfacing an actionable error.
    }
  }
  return []
}

async function refreshFarCry6Dns(): Promise<number> {
  if (process.platform !== 'win32') return 0
  const resolved = new Map<string, string[]>()
  for (const host of FARCRY6_HOSTS) {
    const ips = await resolveDoh(host)
    if (ips.length) resolved.set(host, ips)
  }
  const endpointIps = resolved.get('public-ubiservices.ubi.com') ?? []
  if (!endpointIps.length) {
    throw new Error('DoH не вернул адрес Ubisoft Connect (public-ubiservices.ubi.com)')
  }

  const systemRoot = process.env.SystemRoot ?? 'C:\\Windows'
  const hostsPath = path.join(systemRoot, 'System32', 'drivers', 'etc', 'hosts')
  let current = readFileSync(hostsPath, 'utf-8')
  const retained: string[] = []
  let inside = false
  for (const line of current.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed === FARCRY6_HOSTS_BEGIN) {
      inside = true
      continue
    }
    if (trimmed === FARCRY6_HOSTS_END) {
      inside = false
      continue
    }
    if (!inside) retained.push(line)
  }

  const block = [FARCRY6_HOSTS_BEGIN]
  for (const [host, ips] of resolved) {
    for (const ip of ips) block.push(`${ip} ${host}`)
  }
  block.push(FARCRY6_HOSTS_END)
  current = `${retained.join('\r\n').trimEnd()}\r\n\r\n${block.join('\r\n')}\r\n`
  writeFileSync(hostsPath, current, 'utf-8')
  spawnSync('ipconfig.exe', ['/flushdns'], { windowsHide: true, stdio: 'ignore' })
  return [...resolved.values()].reduce((sum, ips) => sum + ips.length, 0)
}

/**
 * Apply the conservative Far Cry 6 online preset and start/restart Zapret.
 * The selected strategy is preserved; if the user has not chosen one yet,
 * prefer the broad ALT strategy and fall back to the first available file.
 */
export async function enableFarCry6(): Promise<{
  strategy: string
  restarted: boolean
  dnsRecords: number
}> {
  const cfg = await getAppConfig()
  const strategies = listStrategies()
  const preferred = strategies.find((s) => /^general \(ALT\)\.bat$/i.test(s.file))
  const active = cfg.zapret?.activeStrategy
  const strategy =
    (active && strategies.some((s) => s.file === active) ? active : undefined) ??
    preferred?.file ??
    strategies[0]?.file

  if (!strategy) {
    throw new Error('Сборка Zapret или стратегии не найдены')
  }

  updateFarCry6ZapretLists()
  const dnsRecords = await refreshFarCry6Dns()
  await patchAppConfig({
    zapret: {
      ...(cfg.zapret as ZapretConfig),
      activeStrategy: strategy,
      gameFilter: 'all',
      ipsetMode: 'any'
    }
  })

  const wasRunning = status.state === 'running' || status.state === 'starting'
  if (wasRunning) await restartZapret()
  else await startZapret()
  return { strategy, restarted: wasRunning, dnsRecords }
}

// Upstream .bat files launch winws via `start ... /min`, which detaches the
// core from cmd.exe. Nexus needs it as a direct child so stdout is captured
// for health detection and taskkill /T can reach it. Keep this idempotent:
// it also repairs bundles that were copied/installed by older Nexus builds.
const START_WRAPPER_RE = /start\s+"zapret:\s*%~n0"\s+\/min\s+/gi

export function patchStrategyLaunchers(dir: string): void {
  if (!existsSync(dir)) return
  for (const file of readdirSync(dir)) {
    if (!/^general.*\.bat$/i.test(file)) continue
    const full = path.join(dir, file)
    try {
      const before = readFileSync(full, 'utf-8')
      const after = before.replace(START_WRAPPER_RE, '')
      if (after !== before) writeFileSync(full, after, 'utf-8')
    } catch {
      /* best-effort patch — bad encoding etc. */
    }
  }
}

export async function installZapretBundle(
  zipBytes: Uint8Array
): Promise<{ strategies: number; installedVersion?: string }> {
  if (!zipBytes || zipBytes.length === 0) {
    throw new Error('Пустой архив')
  }

  // Stop a running winws.exe before touching the bundle directory; locked
  // files on Windows would otherwise make rmSync fail with EBUSY.
  if (status.state === 'running' || status.state === 'starting') {
    try {
      await stopZapret()
    } catch {
      /* best-effort */
    }
  }

  // FORCE KILL any orphan zapret core to release DLL locks (cygwin1.dll etc)
  if (process.platform === 'win32') {
    for (const image of ZAPRET_IMAGE_NAMES) {
      spawnSync('taskkill.exe', ['/F', '/IM', image, '/T'], { windowsHide: true })
    }

    for (const name of WINDIVERT_SERVICE_NAMES) {
      try {
        spawnSync('sc.exe', ['stop', name], { windowsHide: true, timeout: 3000 })
      } catch {
        /* noop */
      }
      try {
        spawnSync('sc.exe', ['delete', name], { windowsHide: true, timeout: 3000 })
      } catch {
        /* noop */
      }
    }
    detectedWinDivertSvc = null
    // Give Windows a moment to actually close file handles
    await new Promise((r) => setTimeout(r, 1000))
  }

  let zip: AdmZip
  try {
    zip = new AdmZip(Buffer.from(zipBytes))
  } catch (e) {
    throw new Error(`Не удалось прочитать архив: ${e instanceof Error ? e.message : String(e)}`)
  }

  const entries = zip.getEntries()
  const normalize = (n: string): string => n.replace(/\\/g, '/')

  const generalEntry = entries.find(
    (e) => !e.isDirectory && /(^|\/)general\.bat$/i.test(normalize(e.entryName))
  )
  if (!generalEntry) {
    throw new Error('Архив не содержит general.bat — это не сборка Zapret')
  }

  const generalPath = normalize(generalEntry.entryName)
  const rootPrefix = generalPath.includes('/')
    ? generalPath.slice(0, generalPath.lastIndexOf('/') + 1)
    : ''

  // Accept both cores: zapret 1.x ships winws.exe, zapret2 2.x ships
  // winws2.exe. Transitional archives may contain both.
  const expectedBins = [`${rootPrefix}bin/winws2.exe`, `${rootPrefix}bin/winws.exe`]
  const coreBin = expectedBins.find((bin) =>
    entries.some(
      (e) => !e.isDirectory && normalize(e.entryName).toLowerCase() === bin.toLowerCase()
    )
  )
  if (!coreBin) {
    throw new Error('Архив повреждён или неполный: не найден bin/winws2.exe или bin/winws.exe')
  }

  const dest = zapretRuntimeDir()
  if (existsSync(dest)) {
    rmSync(dest, { recursive: true, force: true })
  }
  mkdirSync(dest, { recursive: true })

  let written = 0
  for (const e of entries) {
    if (e.isDirectory) continue
    const name = normalize(e.entryName)
    if (rootPrefix && !name.startsWith(rootPrefix)) continue
    const rel = name.slice(rootPrefix.length)
    if (!rel) continue
    if (rel.includes('..')) continue
    const out = path.join(dest, rel)
    mkdirSync(path.dirname(out), { recursive: true })
    writeFileSync(out, e.getData())
    written++
  }

  // Merge Nexus' curated default lists into the fresh bundle. Overwriting
  // would downgrade newer zapret2 hostlists; skipping entirely would lose
  // domains shipped only with Nexus. Union of both keeps every entry.
  const builtinListsDir = path.join(resourcesDir(), 'zapret', 'lists')
  const runtimeListsDir = path.join(dest, 'lists')
  if (existsSync(builtinListsDir)) {
    if (!existsSync(runtimeListsDir)) mkdirSync(runtimeListsDir, { recursive: true })
    const lists = readdirSync(builtinListsDir)
    for (const file of lists) {
      if (!file.endsWith('.txt')) continue
      const source = path.join(builtinListsDir, file)
      const target = path.join(runtimeListsDir, file)
      try {
        if (!existsSync(target)) {
          copyFileSync(source, target)
          continue
        }
        const existing = readFileSync(target, 'utf-8').split(/\r?\n/)
        const seen = new Set(
          existing.map((line) => line.trim().toLowerCase()).filter((line) => line.length > 0)
        )
        const additions: string[] = []
        for (const line of readFileSync(source, 'utf-8').split(/\r?\n/)) {
          const trimmed = line.trim()
          const key = trimmed.toLowerCase()
          if (!key || seen.has(key)) continue
          seen.add(key)
          additions.push(trimmed)
        }
        if (additions.length) {
          const base = existing.join('\n').replace(/\n+$/, '')
          writeFileSync(target, `${base}${base ? '\n' : ''}${additions.join('\n')}\n`, 'utf-8')
        }
      } catch {
        /* best-effort list merge */
      }
    }
  }

  patchStrategyLaunchers(dest)

  // Prefer the version declared by service.bat (works for both 1.x and 2.x
  // archives regardless of the zip layout). Fall back to the top-level
  // folder name, e.g. "zapret-discord-youtube-1.7.7/" → "1.7.7".
  let installedVersion: string | undefined
  try {
    const serviceBat = path.join(dest, 'service.bat')
    if (existsSync(serviceBat)) {
      const m = readFileSync(serviceBat, 'utf-8').match(/set\s+"LOCAL_VERSION=([^"\r\n]+)"/i)
      if (m) installedVersion = m[1].trim()
    }
  } catch {
    /* noop */
  }
  if (!installedVersion && rootPrefix) {
    const m = rootPrefix.match(/zapret-discord-youtube-(.+?)\/?$/i)
    if (m) installedVersion = m[1]
  }

  const list = listStrategies()
  log(
    'info',
    `Zapret bundle installed: ${written} files, ${list.length} strategies` +
      (installedVersion ? `, version ${installedVersion}` : '')
  )
  return { strategies: list.length, installedVersion }
}

// Serialise start/stop/restart so concurrent IPC invocations cannot race.
let opLock: Promise<void> = Promise.resolve()
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = opLock.then(fn, fn)
  opLock = next.then(
    () => undefined,
    () => undefined
  )
  return next
}

export function withZapretLock<T>(fn: () => Promise<T>): Promise<T> {
  return withLock(fn)
}

export function startZapret(): Promise<void> {
  return withLock(() => startZapretImpl())
}
export function stopZapret(): Promise<void> {
  return withLock(() => stopZapretImpl())
}

/** Kill any orphan core instance (winws.exe and/or winws2.exe). */
export function killWinws(): Promise<void> {
  return Promise.all(
    ZAPRET_IMAGE_NAMES.map(
      (image) =>
        new Promise<void>((resolve) => {
          const p = spawn('taskkill.exe', ['/F', '/T', '/IM', image], { windowsHide: true })
          p.on('exit', () => resolve())
          p.on('error', () => resolve())
        })
    )
  ).then(() => undefined)
}

/**
 * WinDivert service candidate names. Different zapret forks register
 * the driver under slightly different identifiers; we try them in order.
 * The first match is remembered in `detectedWinDivertSvc` to save on
 * repeated `sc query` calls during status checks.
 */
const WINDIVERT_SERVICE_NAMES = ['WinDivert', 'windivert', 'WinDivert64', 'windivert64'] as const
let detectedWinDivertSvc: string | null = null

interface ScQueryResult {
  exists: boolean
  state: 'running' | 'stopped' | 'start_pending' | 'stop_pending' | 'unknown'
  binaryPath: string | null
}

/** Run `sc query` + `sc qc` for a single service name. */
function scQueryOne(name: string): ScQueryResult {
  const q = spawnSync('sc.exe', ['query', name], {
    windowsHide: true,
    timeout: 2000,
    encoding: 'utf8'
  })
  if (q.status !== 0 || !q.stdout) return { exists: false, state: 'unknown', binaryPath: null }
  const stateMatch = q.stdout.match(/STATE\s*:\s*\d+\s+(\w+)/i)
  const stateRaw = (stateMatch?.[1] ?? '').toLowerCase()
  const state: ScQueryResult['state'] =
    stateRaw === 'running'
      ? 'running'
      : stateRaw === 'stopped'
        ? 'stopped'
        : stateRaw === 'start_pending'
          ? 'start_pending'
          : stateRaw === 'stop_pending'
            ? 'stop_pending'
            : 'unknown'
  // `sc qc` exposes BINARY_PATH_NAME — needed so we can detect a stale
  // registration pointing at a previous install directory.
  const qc = spawnSync('sc.exe', ['qc', name], {
    windowsHide: true,
    timeout: 2000,
    encoding: 'utf8'
  })
  const pathMatch = qc.stdout?.match(/BINARY_PATH_NAME\s*:\s*(.+)$/im)
  return {
    exists: true,
    state,
    binaryPath: pathMatch?.[1].trim() ?? null
  }
}

/** Find a registered WinDivert service (if any) and cache the winning name. */
function findWinDivertService(): { name: string; info: ScQueryResult } | null {
  const ordered = detectedWinDivertSvc
    ? [detectedWinDivertSvc, ...WINDIVERT_SERVICE_NAMES.filter((n) => n !== detectedWinDivertSvc)]
    : [...WINDIVERT_SERVICE_NAMES]
  for (const name of ordered) {
    const info = scQueryOne(name)
    if (info.exists) {
      detectedWinDivertSvc = name
      return { name, info }
    }
  }
  return null
}

/**
 * Pre-flight for Zapret: make sure WinDivert is loaded and ready BEFORE we
 * spawn winws.exe. Two failure modes we actively guard against:
 *
 *  1. Service registered but pointing at a stale path (user reinstalled
 *     Nexus to a different folder, or the resources/ layout changed).
 *     Detected by comparing `BINARY_PATH_NAME` to the current .sys location.
 *     Fix: `sc delete` so winws.exe re-registers on demand.
 *
 *  2. Service registered but stopped (previous Nexus quit ran `sc stop`).
 *     Fix: `sc start` it ourselves — this is synchronous from our process,
 *     so we avoid the SCM-is-busy race that used to hit winws.exe at boot.
 *
 * Returns silently on success; throws with a user-facing message on hard
 * failure so the caller can surface it through the Zapret status card.
 */
export function ensureWinDivertReady(): void {
  const bundle = zapretBundleDir()
  // Possible .sys locations across forks — pick whichever one actually
  // exists on disk so `sc create` (if needed) points at a real file.
  const sysCandidates = [
    path.join(bundle, 'bin', 'WinDivert64.sys'),
    path.join(bundle, 'bin', 'WinDivert.sys'),
    path.join(bundle, 'WinDivert64.sys'),
    path.join(bundle, 'WinDivert.sys')
  ]
  const expectedSys = sysCandidates.find((p) => existsSync(p))

  const svc = findWinDivertService()
  if (!svc) {
    log('info', 'WinDivert service not registered — winws.exe will register it')
    return
  }

  // Stale-path detection: the service points at a .sys that no longer
  // exists (old install folder was wiped). Wipe the registration so
  // winws.exe can re-create it at the current path.
  if (expectedSys && svc.info.binaryPath) {
    const registered = svc.info.binaryPath.replace(/^\\\?\?\\/, '').toLowerCase()
    const expected = expectedSys.toLowerCase()
    if (!existsSync(svc.info.binaryPath.replace(/^\\\?\?\\/, '')) || registered !== expected) {
      log('warn', `WinDivert service points at stale path: ${svc.info.binaryPath}; re-registering`)
      spawnSync('sc.exe', ['stop', svc.name], { windowsHide: true, timeout: 2000 })
      spawnSync('sc.exe', ['delete', svc.name], { windowsHide: true, timeout: 2000 })
      detectedWinDivertSvc = null
      return
    }
  }

  // Service exists and path looks right. Start it synchronously so the
  // driver is live BEFORE winws.exe tries to use it.
  if (svc.info.state !== 'running') {
    log('info', `starting WinDivert service (${svc.name}, was ${svc.info.state})`)
    const r = spawnSync('sc.exe', ['start', svc.name], {
      windowsHide: true,
      timeout: 5000,
      encoding: 'utf8'
    })
    if (r.status !== 0) {
      // 1056 = service already running — benign race; anything else is a
      // hard failure worth surfacing.
      const alreadyRunning = /1056/.test(r.stdout ?? '') || /1056/.test(r.stderr ?? '')
      if (!alreadyRunning) {
        log('error', `sc start ${svc.name} failed: ${(r.stdout || r.stderr || '').trim()}`)
      }
    }
  }
}

/**
 * Returns true if at least one zapret core (1.x or 2.x) is running.
 * A single unfiltered `tasklist` is faster than two filtered spawns, which
 * matters because the startup health loop calls this every 100 ms.
 */
export function isWinwsRunning(): Promise<boolean> {
  return new Promise((resolve) => {
    const p = spawn('tasklist.exe', ['/NH'], { windowsHide: true })
    let out = ''
    p.stdout?.on('data', (b) => {
      out += b.toString()
    })
    p.on('exit', () => resolve(/winws2?\.exe/i.test(out)))
    p.on('error', () => resolve(false))
  })
}

let stopRequested = false

/**
 * Health signals derived from winws.exe's own stdout. winws is the
 * authoritative source of truth on whether WinDivert actually loaded —
 * `sc query` is unreliable (modern WinDivert versions register the service
 * under version-suffixed names, or use unique per-session names). We trust
 * winws's logs instead.
 */
let winwsHealth: 'unknown' | 'capturing' | 'failed' = 'unknown'
let winwsLastError: string | null = null

function resetWinwsHealth(): void {
  winwsHealth = 'unknown'
  winwsLastError = null
}

function ingestWinwsLine(raw: string): void {
  // "windivert initialized. capture is started." — definitive success.
  // Variants from older Flowseal builds: "WinDivert: ok", "loaded".
  if (/windivert\s+initialized|capture\s+is\s+started|windivert.*\bok\b/i.test(raw)) {
    winwsHealth = 'capturing'
    return
  }
  // Hard failures we want to surface to the user instead of leaving
  // the UI sitting on "starting" until the 7-second timeout expires.
  if (
    /windivert.*failed|windivertopen.*failed|driver.*not.*loaded|access\s+is\s+denied|requires.*admin/i.test(
      raw
    )
  ) {
    winwsHealth = 'failed'
    winwsLastError = raw.trim()
  }
}

function ensureZapretFilters(z: ZapretConfig): void {
  const dir = zapretBundleDir()
  const utilsDir = path.join(dir, 'utils')
  if (!existsSync(utilsDir)) mkdirSync(utilsDir, { recursive: true })
  const gameFlagFile = path.join(utilsDir, 'game_filter.enabled')

  // 1. Game Filter
  // 1.9.x reads only the first line and expects a bare "all"/"tcp"/"udp".
  // 2.0.x parses `mode=...` plus optional `tcp=`/`udp=` port ranges, but it
  // also understands a bare `all` line. Writing the mode first and the
  // ranges afterwards satisfies both parsers.
  if (!z.gameFilter || z.gameFilter === 'disabled') {
    if (existsSync(gameFlagFile)) rmSync(gameFlagFile, { force: true })
  } else {
    writeFileSync(
      gameFlagFile,
      `${z.gameFilter}\ntcp=1024-65535\nudp=1024-65535\n`,
      'utf-8'
    )
  }

  // 2. IPSet Filter
  const listFile = path.join(dir, 'lists', 'ipset-all.txt')
  const backupFile = `${listFile}.backup`
  if (!existsSync(path.dirname(listFile))) mkdirSync(path.dirname(listFile), { recursive: true })

  if (z.ipsetMode === 'none') {
    if (existsSync(listFile) && !existsSync(backupFile)) {
      try {
        const content = readFileSync(listFile, 'utf-8')
        if (content.trim() !== '203.0.113.113/32' && content.trim() !== '') {
          writeFileSync(backupFile, content, 'utf-8')
        }
      } catch {
        /* noop */
      }
    }
    writeFileSync(listFile, '203.0.113.113/32\n', 'utf-8')
  } else if (z.ipsetMode === 'any') {
    if (existsSync(listFile) && !existsSync(backupFile)) {
      try {
        const content = readFileSync(listFile, 'utf-8')
        if (content.trim() !== '203.0.113.113/32' && content.trim() !== '') {
          writeFileSync(backupFile, content, 'utf-8')
        }
      } catch {
        /* noop */
      }
    }
    writeFileSync(listFile, '', 'utf-8')
  } else if (z.ipsetMode === 'loaded') {
    if (existsSync(backupFile)) {
      rmSync(listFile, { force: true })
      renameSync(backupFile, listFile)
    }
  }
}

async function startZapretImpl(): Promise<void> {
  if (child) return
  const cfg = await getAppConfig()
  const z = cfg.zapret
  if (!z || !z.activeStrategy) {
    throw new Error('no active zapret strategy configured')
  }
  const dir = zapretBundleDir()
  const coreBinary = findZapretBinary(dir)
  if (!coreBinary) {
    const message =
      'Ядро Zapret не найдено (bin/winws2.exe или bin/winws.exe). Обновите Zapret на странице Zapret.'
    setStatus({ state: 'error', lastError: message })
    log('error', message)
    throw new Error(message)
  }

  let strategy = z.activeStrategy
  let batPath = path.join(dir, strategy)
  if (!existsSync(batPath)) {
    // Upstream 2.x renamed/removed some 1.x strategies. Pick any available
    // one and persist it instead of leaving the user with a dead toggle.
    const fallback = listStrategies()[0]
    if (!fallback) {
      setStatus({ state: 'error', lastError: `strategy not found: ${batPath}` })
      log('error', `strategy not found: ${batPath}`)
      throw new Error(`zapret strategy not found: ${batPath}`)
    }
    log('warn', `strategy not found: ${batPath}; falling back to ${fallback.file}`)
    strategy = fallback.file
    batPath = path.join(dir, strategy)
    try {
      await patchAppConfig({
        zapret: { ...(cfg.zapret as ZapretConfig), activeStrategy: strategy }
      })
    } catch {
      /* best-effort — startup can still proceed */
    }
  }

  setStatus({ state: 'starting', startedAt: Date.now(), lastError: undefined })
  log('info', `launching: ${batPath} (${path.basename(coreBinary)})`)
  stopRequested = false

  ensureZapretFilters(z)

  // Only kill stale winws.exe if one actually exists — saves ~150ms at
  // autostart on a fresh boot when there's nothing to clean up. WinDivert
  // is loaded on first .bat run, so we want the spawn ASAP.
  if (await isWinwsRunning()) {
    log('info', 'stale zapret core detected — cleaning up')
    await killWinws()
  }

  // Repairs bundles installed by older Nexus builds (or copied by hand)
  // where `start ... /min` still detaches winws/winws2 from cmd.exe. Done
  // after the stale-core cleanup so cmd no longer holds the .bat open.
  patchStrategyLaunchers(dir)

  ensureWinDivertReady()
  resetWinwsHealth()

  // .bat files were patched at install time to drop `start /min`, so winws.exe
  // is now a direct child of cmd — no visible window, no taskbar icon, and
  // the whole tree can be killed via taskkill /F /T /PID.
  child = spawn('cmd.exe', ['/c', batPath], {
    cwd: dir,
    windowsHide: true,
    detached: false,
    env: {
      ...process.env,
      // Skip the .bat's network update check — it can hang for several
      // seconds on cold-boot autostart while DNS/network is initialising.
      NO_UPDATE_CHECK: '1'
    }
  })
  child.stdout?.on('data', (buf) => {
    const s = buf.toString()
    log('info', s.trimEnd())
    for (const line of s.split(/\r?\n/)) ingestWinwsLine(line)
  })
  child.stderr?.on('data', (buf) => {
    const s = buf.toString()
    log('warn', s.trimEnd())
    for (const line of s.split(/\r?\n/)) ingestWinwsLine(line)
  })
  child.on('error', (err) => {
    log('error', `child error: ${err.message}`)
    setStatus({ state: 'error', lastError: err.message })
    child = null
  })
  child.on('exit', (code, signal) => {
    log('info', `zapret exited code=${code} signal=${signal ?? 'none'}`)
    child = null
    if (stopRequested) {
      setStatus({ state: 'stopped', pid: undefined, lastError: undefined })
    } else {
      setStatus({
        state: code === 0 || signal === 'SIGTERM' ? 'stopped' : 'error',
        pid: undefined,
        lastError: code && code !== 0 ? `zapret core exited with code ${code}` : undefined
      })
    }
  })

  const deadline = Date.now() + 7000
  while (Date.now() < deadline) {
    if (!child) return // cmd already died — exit handler will set error

    if (winwsHealth === 'failed') {
      log('error', `zapret core reported a fatal error: ${winwsLastError ?? '(no detail)'}`)
      await killWinws()
      setStatus({
        state: 'error',
        pid: undefined,
        lastError:
          winwsLastError ??
          'WinDivert не загрузился. Запустите Nexus от администратора и попробуйте снова.'
      })
      return
    }

    if (winwsHealth === 'capturing' && (await isWinwsRunning())) {
      setStatus({ state: 'running', pid: child.pid })
      log('info', `zapret core is capturing (${Date.now() - (status.startedAt ?? Date.now())}ms)`)
      return
    }

    await new Promise((r) => setTimeout(r, 100))
  }

  if ((await isWinwsRunning()) && child) {
    setStatus({ state: 'running', pid: child.pid })
    log('warn', 'zapret core is up but no health signal seen in 7s — assuming OK')
    return
  }

  setStatus({
    state: 'error',
    lastError: 'Ядро Zapret не запустилось за 7с — запустите приложение от администратора'
  })
  log('error', 'zapret core did not appear — check admin rights / antivirus')
}

async function stopZapretImpl(): Promise<void> {
  stopRequested = true
  setStatus({ state: 'stopping', lastError: undefined })

  // Kill winws.exe by image name — most reliable since it's a single-instance
  // userland process holding the WinDivert handle.
  await killWinws()

  // Kill the launcher cmd tree too (in case it's still alive waiting).
  if (child?.pid) {
    await new Promise<void>((resolve) => {
      const p = spawn('taskkill.exe', ['/F', '/T', '/PID', String(child!.pid)], {
        windowsHide: true
      })
      p.on('exit', () => resolve())
      p.on('error', () => resolve())
    })
  }
  child = null
  await new Promise((r) => setTimeout(r, 150))
  setStatus({ state: 'stopped', pid: undefined, lastError: undefined })
  log('info', 'zapret stopped')
}

export async function restartZapret(): Promise<void> {
  await stopZapret()
  await new Promise((r) => setTimeout(r, 500))
  await startZapret()
}
