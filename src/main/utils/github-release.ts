/**
 * GitHub release discovery with a no-API fallback.
 *
 * The direct `api.github.com` host is unreachable on some networks (DPI,
 * corporate firewalls, TLS interception) while the regular `github.com`
 * site keeps working. Since checking updates is the whole point of a
 * DPI-bypass tool, we try the REST API first and then parse the public
 * release pages, which are served by a different host.
 */

const USER_AGENT = 'Nexus-Updater'
const API_TIMEOUT_MS = 3000
const HTML_TIMEOUT_MS = 12000

export interface GithubReleaseAsset {
  name: string
  url: string
  size?: number
}

export interface GithubReleaseInfo {
  tag?: string
  htmlUrl?: string
  publishedAt?: string
  body?: string
  draft?: boolean
  prerelease?: boolean
  assets: GithubReleaseAsset[]
  /** Which transport produced this result. Handy for logs. */
  source: 'api' | 'html'
}

interface ApiAsset {
  name?: string
  browser_download_url?: string
  size?: number
}

interface ApiRelease {
  tag_name?: string
  name?: string
  html_url?: string
  published_at?: string
  body?: string
  draft?: boolean
  prerelease?: boolean
  assets?: ApiAsset[]
}

function fetchWithTimeout(
  url: string,
  timeoutMs: number,
  headers: Record<string, string> = {}
): Promise<Response> {
  return fetch(url, {
    headers: { 'User-Agent': USER_AGENT, ...headers },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs)
  })
}

/** Short, human-readable reason for a failed fetch (UND_ERR_CONNECT_TIMEOUT etc). */
export function describeFetchError(e: unknown): string {
  if (e instanceof Error) {
    const cause = (e as { cause?: { code?: string; message?: string } }).cause
    if (cause?.code) return cause.code
    if (cause?.message) return cause.message
    return e.message
  }
  return String(e)
}

function parseSize(text: string): number | undefined {
  const m = text.match(/([\d.]+)\s*(B|KB|MB|GB)\b/i)
  if (!m) return undefined
  const value = parseFloat(m[1])
  if (!isFinite(value)) return undefined
  const unit = m[2].toUpperCase()
  const mult = unit === 'GB' ? 1024 ** 3 : unit === 'MB' ? 1024 ** 2 : unit === 'KB' ? 1024 : 1
  return Math.round(value * mult)
}

function parseAssetList(html: string): GithubReleaseAsset[] {
  const assets: GithubReleaseAsset[] = []
  const chunks = html.split(/<li\b/i).slice(1)
  for (const chunk of chunks) {
    const href = chunk.match(/href="([^"]*\/releases\/download\/[^"]+)"/i)?.[1]
    if (!href) continue
    const path = decodeURIComponent(href)
    const name = path.split('/').pop() ?? path
    const size = parseSize(chunk.replace(/<[^>]+>/g, ' '))
    assets.push({
      name,
      url: href.startsWith('http') ? href : `https://github.com${href}`,
      size
    })
  }
  return assets
}

async function fromApi(repo: string): Promise<GithubReleaseInfo> {
  const res = await fetchWithTimeout(
    `https://api.github.com/repos/${repo}/releases/latest`,
    API_TIMEOUT_MS,
    { Accept: 'application/vnd.github+json' }
  )
  if (!res.ok) throw new Error(`GitHub API ${res.status}`)
  const json = (await res.json()) as ApiRelease
  return {
    tag: json.tag_name?.trim() || json.name?.trim() || undefined,
    htmlUrl: json.html_url,
    publishedAt: json.published_at,
    body: json.body,
    draft: json.draft,
    prerelease: json.prerelease,
    assets: (json.assets ?? [])
      .filter((a): a is ApiAsset & { name: string; browser_download_url: string } =>
        Boolean(a.name && a.browser_download_url)
      )
      .map((a) => ({
        name: a.name,
        url: a.browser_download_url,
        size: typeof a.size === 'number' ? a.size : undefined
      })),
    source: 'api'
  }
}

async function fromHtml(repo: string): Promise<GithubReleaseInfo> {
  const latest = await fetchWithTimeout(
    `https://github.com/${repo}/releases/latest`,
    HTML_TIMEOUT_MS
  )
  if (!latest.ok) throw new Error(`GitHub ${latest.status}`)

  // `/releases/latest` redirects to the concrete tag page; the final URL
  // carries everything we need to build the asset URLs.
  const tag = latest.url.match(/\/releases\/tag\/([^/?#]+)/i)?.[1]
  if (!tag) throw new Error('не удалось определить тег релиза')
  const decodedTag = decodeURIComponent(tag)

  let assets: GithubReleaseAsset[] = []
  try {
    const expanded = await fetchWithTimeout(
      `https://github.com/${repo}/releases/expanded_assets/${encodeURIComponent(decodedTag)}`,
      HTML_TIMEOUT_MS
    )
    if (expanded.ok) assets = parseAssetList(await expanded.text())
  } catch {
    // Asset list is nice-to-have; the release itself is already known.
  }

  return {
    tag: decodedTag,
    htmlUrl: latest.url,
    draft: false,
    prerelease: false,
    assets,
    source: 'html'
  }
}

/**
 * Latest release for `repo` (owner/name). Tries the API first, then the
 * public HTML pages so a blocked api.github.com does not break updates.
 */
export async function fetchLatestRelease(repo: string): Promise<GithubReleaseInfo> {
  try {
    return await fromApi(repo)
  } catch (apiError) {
    try {
      return await fromHtml(repo)
    } catch (htmlError) {
      throw new Error(
        `нет связи с GitHub (${describeFetchError(apiError)}, ${describeFetchError(htmlError)})`
      )
    }
  }
}
