import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import {
  DetectedPushTarget,
  GitProvider,
  PushDetectionReason,
  RemoteInfo,
} from './types'
export { buildProviderUrls } from './providerUrls'
import { resolveGitDirs, runGit } from './gitRunner'

export interface ParsedRemoteUrl {
  host: string
  resolvedHost: string
  pathSegments: string[]
  slug: string | null
  webBaseUrl: string | null
  isLocal: boolean
}

export interface ReflogPushEntry {
  remoteName: string
  branchName: string
  timestamp: number
  reflogPath: string
}

export interface RepoProviderMarkers {
  hasGithubDir: boolean
  hasGitlabCi: boolean
}

export function parseSshConfigHosts(content: string): Map<string, string> {
  const aliases = new Map<string, string>()
  let currentHosts: string[] = []

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim()
    if (!line) continue

    const match = line.match(/^(\S+)\s+(.+)$/)
    if (!match) continue

    const keyword = match[1].toLowerCase()
    const value = match[2].trim().replace(/^["']|["']$/g, '')

    if (keyword === 'host') {
      currentHosts = value
        .split(/\s+/)
        .map((h) => h.trim())
        .filter((h) => h && !h.includes('*') && !h.includes('?'))
    } else if (keyword === 'hostname' && currentHosts.length > 0) {
      for (const hostAlias of currentHosts) {
        aliases.set(hostAlias.toLowerCase(), value.toLowerCase())
      }
    } else if (keyword === 'match') {
      currentHosts = []
    }
  }

  return aliases
}

export async function readUserSshConfigHosts(): Promise<Map<string, string>> {
  try {
    const sshConfigPath = path.join(os.homedir(), '.ssh', 'config')
    const content = await fs.readFile(sshConfigPath, 'utf8')
    return parseSshConfigHosts(content)
  } catch {
    return new Map<string, string>()
  }
}

export function applyInsteadOfRules(
  rawUrl: string,
  pushInsteadOf: Map<string, string>,
  insteadOf: Map<string, string>,
  isPush: boolean,
): string {
  const rewrite = (url: string, rules: Map<string, string>): string => {
    let bestPrefix = ''
    let bestBase = ''
    for (const [prefix, base] of rules.entries()) {
      if (url.startsWith(prefix) && prefix.length > bestPrefix.length) {
        bestPrefix = prefix
        bestBase = base
      }
    }
    if (!bestPrefix) return url
    return bestBase + url.slice(bestPrefix.length)
  }

  if (isPush) {
    const afterPushRule = rewrite(rawUrl, pushInsteadOf)
    if (afterPushRule !== rawUrl) {
      return afterPushRule
    }
  }
  return rewrite(rawUrl, insteadOf)
}

function cleanRepoSegments(rawPath: string): string[] {
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
  if (!normalized) return []
  const segments = normalized.split('/').filter(Boolean)
  if (segments.length > 0) {
    const last = segments[segments.length - 1]
    if (last.endsWith('.git')) {
      segments[segments.length - 1] = last.slice(0, -4)
    }
  }
  return segments.filter(Boolean)
}

export function parseGitRemoteUrl(
  rawUrl: string,
  sshAliases: Map<string, string> = new Map(),
): ParsedRemoteUrl {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    return {
      host: '',
      resolvedHost: '',
      pathSegments: [],
      slug: null,
      webBaseUrl: null,
      isLocal: false,
    }
  }

  // Local filesystem path (Windows drive, UNC path, Unix root, or file://)
  if (
    /^[a-zA-Z]:[\\/]/.test(trimmed) ||
    trimmed.startsWith('\\\\') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('./') ||
    trimmed.startsWith('../') ||
    trimmed.startsWith('file://')
  ) {
    const withoutScheme = trimmed.startsWith('file://')
      ? trimmed.replace(/^file:\/\/+/, '')
      : trimmed
    const segments = cleanRepoSegments(withoutScheme)
    const slug = segments.length > 0 ? segments[segments.length - 1] : null
    return {
      host: 'local',
      resolvedHost: 'local',
      pathSegments: segments,
      slug,
      webBaseUrl: null,
      isLocal: true,
    }
  }

  let protocol = 'https'
  let rawHost = ''
  let rawPath = ''

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    try {
      const parsed = new URL(trimmed)
      protocol = parsed.protocol === 'http:' ? 'http' : 'https'
      rawHost = parsed.hostname.toLowerCase()
      rawPath = parsed.pathname
    } catch {
      return {
        host: '',
        resolvedHost: '',
        pathSegments: [],
        slug: null,
        webBaseUrl: null,
        isLocal: false,
      }
    }
  } else {
    // SCP-like syntax: [user@]host:path/to/repo.git
    const scpMatch = trimmed.match(/^(?:[^@]+@)?([^:/]+):(.+)$/)
    if (scpMatch) {
      rawHost = scpMatch[1].toLowerCase()
      rawPath = scpMatch[2]
    }
  }

  if (!rawHost) {
    return {
      host: '',
      resolvedHost: '',
      pathSegments: [],
      slug: null,
      webBaseUrl: null,
      isLocal: false,
    }
  }

  const resolvedHost = sshAliases.get(rawHost) ?? rawHost
  const pathSegments = cleanRepoSegments(rawPath)
  const slug = pathSegments.length > 0 ? pathSegments.join('/') : null
  const webBaseUrl =
    slug && resolvedHost !== 'local'
      ? `${protocol}://${resolvedHost}/${slug}`
      : null

  return {
    host: rawHost,
    resolvedHost,
    pathSegments,
    slug,
    webBaseUrl,
    isLocal: false,
  }
}

export function classifyProvider(
  resolvedHost: string,
  pathSegments: string[],
  markers?: RepoProviderMarkers,
): GitProvider {
  const host = resolvedHost.toLowerCase()
  if (!host || host === 'local') {
    return 'unknown'
  }
  if (host === 'github.com' || host.endsWith('.github.com') || host.includes('github')) {
    return 'github'
  }
  if (
    host === 'gitlab.com' ||
    host.endsWith('.gitlab.com') ||
    host.includes('gitlab') ||
    pathSegments.length >= 3
  ) {
    return 'gitlab'
  }
  if (markers?.hasGitlabCi) {
    return 'gitlab'
  }
  if (markers?.hasGithubDir) {
    return 'github'
  }
  return 'unknown'
}

async function detectRepoMarkers(repoPath: string): Promise<RepoProviderMarkers> {
  const check = async (rel: string): Promise<boolean> => {
    try {
      await fs.access(path.join(repoPath, rel))
      return true
    } catch {
      return false
    }
  }
  const [hasGithubDir, hasGitlabCiFile, hasGitlabDir] = await Promise.all([
    check('.github'),
    check('.gitlab-ci.yml'),
    check('.gitlab'),
  ])
  return {
    hasGithubDir,
    hasGitlabCi: hasGitlabCiFile || hasGitlabDir,
  }
}

async function collectFilesRecursive(dirPath: string): Promise<string[]> {
  const results: string[] = []
  let entries
  try {
    entries = await fs.readdir(dirPath, { withFileTypes: true })
  } catch {
    return results
  }

  for (const entry of entries) {
    const full = path.join(dirPath, entry.name)
    if (entry.isDirectory()) {
      const nested = await collectFilesRecursive(full)
      results.push(...nested)
    } else if (entry.isFile()) {
      results.push(full)
    }
  }
  return results
}

export async function readPushHistoryFromReflogs(
  gitCommonDir: string,
): Promise<ReflogPushEntry[]> {
  const remoteLogsRoot = path.join(gitCommonDir, 'logs', 'refs', 'remotes')
  const files = await collectFilesRecursive(remoteLogsRoot)
  const entries: ReflogPushEntry[] = []

  for (const filePath of files) {
    const rel = path.relative(remoteLogsRoot, filePath).replace(/\\/g, '/')
    const slashIdx = rel.indexOf('/')
    if (slashIdx <= 0) continue

    const remoteName = rel.slice(0, slashIdx)
    const branchName = rel.slice(slashIdx + 1)
    if (!branchName || branchName === 'HEAD') continue

    let content = ''
    try {
      content = await fs.readFile(filePath, 'utf8')
    } catch {
      continue
    }

    for (const line of content.split(/\r?\n/)) {
      if (!line) continue
      // Format: <old-oid> <new-oid> <name> <<email>> <timestamp> <tz>\t<message>
      const tabIdx = line.indexOf('\t')
      if (tabIdx === -1) continue
      const msg = line.slice(tabIdx + 1)
      if (!msg.toLowerCase().includes('update by push')) continue

      const meta = line.slice(0, tabIdx).trim()
      const tsMatch = meta.match(/\s(\d{9,12})\s+[+-]\d{4}$/)
      const timestamp = tsMatch ? Number.parseInt(tsMatch[1], 10) : 0
      entries.push({
        remoteName,
        branchName,
        timestamp,
        reflogPath: `.git/logs/refs/remotes/${rel}`,
      })
    }
  }

  entries.sort((a, b) => b.timestamp - a.timestamp)
  return entries
}

async function readFetchHeadTarget(
  gitDir: string,
  remotes: RemoteInfo[],
): Promise<{ remoteName: string; branchName: string | null } | null> {
  try {
    const fetchHeadPath = path.join(gitDir, 'FETCH_HEAD')
    const content = await fs.readFile(fetchHeadPath, 'utf8')
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim()
      if (!line) continue
      // e.g. "<sha>\t\tbranch 'main' of https://github.com/user/repo"
      // or "<sha>\tnot-for-merge\tbranch 'feat' of git@gitlab.com:org/repo"
      const ofMatch = line.match(/\bof\s+(\S+)\s*$/)
      if (!ofMatch) continue
      const sourceStr = ofMatch[1]
      const branchMatch = line.match(/\bbranch\s+'([^']+)'/)
      const branchName = branchMatch ? branchMatch[1] : null

      const byName = remotes.find((r) => r.name === sourceStr)
      if (byName) return { remoteName: byName.name, branchName }

      const normalizeUrlForCompare = (u: string) => u.replace(/\/+$/, '').replace(/\.git$/, '')
      const normalizedSource = normalizeUrlForCompare(sourceStr)
      const byUrl = remotes.find(
        (r) =>
          normalizeUrlForCompare(r.fetchUrl) === normalizedSource ||
          normalizeUrlForCompare(r.pushUrl) === normalizedSource,
      )
      if (byUrl) return { remoteName: byUrl.name, branchName }
    }
  } catch {
    // FETCH_HEAD may not exist on fresh repos
  }
  return null
}

function parseGitConfigMaps(localStdout: string, allStdout: string): {
  remoteFetch: Map<string, string>
  remotePush: Map<string, string>
  pushInsteadOf: Map<string, string>
  insteadOf: Map<string, string>
  branchPushRemote: Map<string, string>
  branchRemote: Map<string, string>
  remotePushDefault: string | null
} {
  const remoteFetch = new Map<string, string>()
  const remotePush = new Map<string, string>()
  const pushInsteadOf = new Map<string, string>()
  const insteadOf = new Map<string, string>()
  const branchPushRemote = new Map<string, string>()
  const branchRemote = new Map<string, string>()
  let remotePushDefault: string | null = null

  // Local repo config owns remotes and branch tracking/pushRemote
  for (const rawLine of localStdout.split(/\r?\n/)) {
    if (!rawLine) continue
    const eqIdx = rawLine.indexOf('=')
    if (eqIdx === -1) continue
    const key = rawLine.slice(0, eqIdx)
    const val = rawLine.slice(eqIdx + 1)

    const remoteUrlMatch = key.match(/^remote\.(.+)\.(url|pushurl)$/)
    if (remoteUrlMatch) {
      const name = remoteUrlMatch[1]
      const field = remoteUrlMatch[2]
      if (field === 'url') remoteFetch.set(name, val.trim())
      else remotePush.set(name, val.trim())
      continue
    }

    const branchMatch = key.match(/^branch\.(.+)\.(pushremote|remote)$/)
    if (branchMatch) {
      const branchName = branchMatch[1]
      const field = branchMatch[2]
      if (field === 'pushremote') branchPushRemote.set(branchName, val.trim())
      else branchRemote.set(branchName, val.trim())
    }
  }

  // Global/system/local config can define remote.pushDefault and url.*.insteadOf
  for (const rawLine of allStdout.split(/\r?\n/)) {
    if (!rawLine) continue
    const eqIdx = rawLine.indexOf('=')
    if (eqIdx === -1) continue
    const key = rawLine.slice(0, eqIdx)
    const val = rawLine.slice(eqIdx + 1)

    if (key === 'remote.pushdefault') {
      remotePushDefault = val.trim()
      continue
    }

    const urlRewriteMatch = key.match(/^url\.(.+)\.(pushinsteadof|insteadof)$/)
    if (urlRewriteMatch) {
      const base = urlRewriteMatch[1]
      const field = urlRewriteMatch[2]
      if (field === 'pushinsteadof') pushInsteadOf.set(val.trim(), base)
      else insteadOf.set(val.trim(), base)
    }
  }

  return {
    remoteFetch,
    remotePush,
    pushInsteadOf,
    insteadOf,
    branchPushRemote,
    branchRemote,
    remotePushDefault,
  }
}

export async function detectPushTarget(
  repoPath: string,
  currentBranch: string | null,
  options?: {
    gitDir?: string
    gitCommonDir?: string
    sshAliases?: Map<string, string>
  },
): Promise<{ pushTarget: DetectedPushTarget | null; remotes: RemoteInfo[] }> {
  const dirs =
    options?.gitDir && options?.gitCommonDir
      ? { gitDir: options.gitDir, gitCommonDir: options.gitCommonDir }
      : await resolveGitDirs(repoPath)

  const [localConfigRes, allConfigRes, sshAliases, markers, pushHistory] = await Promise.all([
    runGit(repoPath, ['config', '--list', '--local']),
    runGit(repoPath, ['config', '--list']),
    options?.sshAliases ? Promise.resolve(options.sshAliases) : readUserSshConfigHosts(),
    detectRepoMarkers(repoPath),
    readPushHistoryFromReflogs(dirs.gitCommonDir),
  ])

  const parsedCfg = parseGitConfigMaps(localConfigRes.stdout, allConfigRes.stdout)
  const remoteNames = new Set<string>([
    ...parsedCfg.remoteFetch.keys(),
    ...parsedCfg.remotePush.keys(),
  ])

  const remotes: RemoteInfo[] = []
  for (const name of remoteNames) {
    const rawFetch = parsedCfg.remoteFetch.get(name) ?? parsedCfg.remotePush.get(name) ?? ''
    const rawPush = parsedCfg.remotePush.get(name) ?? rawFetch
    const fetchUrl = applyInsteadOfRules(
      rawFetch,
      parsedCfg.pushInsteadOf,
      parsedCfg.insteadOf,
      false,
    )
    const pushUrl = applyInsteadOfRules(
      rawPush,
      parsedCfg.pushInsteadOf,
      parsedCfg.insteadOf,
      true,
    )

    const parsedPush = parseGitRemoteUrl(pushUrl || fetchUrl, sshAliases)
    let provider = classifyProvider(parsedPush.resolvedHost, parsedPush.pathSegments, markers)
    let parsed = parsedPush

    if ((provider === 'unknown' || parsedPush.isLocal) && fetchUrl && fetchUrl !== pushUrl) {
      const parsedFetch = parseGitRemoteUrl(fetchUrl, sshAliases)
      const fetchProvider = classifyProvider(
        parsedFetch.resolvedHost,
        parsedFetch.pathSegments,
        markers,
      )
      if (fetchProvider !== 'unknown') {
        provider = fetchProvider
        parsed = parsedFetch
      }
    }

    const latestForRemote = pushHistory.find((h) => h.remoteName === name)

    remotes.push({
      name,
      fetchUrl,
      pushUrl,
      provider,
      host: parsed.host,
      resolvedHost: parsed.resolvedHost,
      pathSegments: parsed.pathSegments,
      slug: parsed.slug,
      webBaseUrl: parsed.webBaseUrl,
      lastPushedAt: latestForRemote?.timestamp,
      lastPushedBranch: latestForRemote?.branchName,
    })
  }

  if (remotes.length === 0) {
    return { pushTarget: null, remotes: [] }
  }

  const findRemote = (name: string | undefined | null): RemoteInfo | undefined =>
    name ? remotes.find((r) => r.name === name) : undefined

  const makeResult = (
    remote: RemoteInfo,
    reason: PushDetectionReason,
    reasonLabel: string,
    detectionSource: string,
    targetBranch: string | null,
  ): { pushTarget: DetectedPushTarget; remotes: RemoteInfo[] } => ({
    pushTarget: {
      remoteName: remote.name,
      remote,
      reason,
      reasonLabel,
      detectionSource,
      targetBranch,
    },
    remotes,
  })

  if (currentBranch) {
    const branchPushRemote = parsedCfg.branchPushRemote.get(currentBranch)
    const matchedPushRemote = findRemote(branchPushRemote)
    if (matchedPushRemote) {
      return makeResult(
        matchedPushRemote,
        'branch-push-remote',
        `branch.${currentBranch}.pushRemote v .git/config`,
        `.git/config [branch "${currentBranch}"].pushRemote = ${matchedPushRemote.name}`,
        currentBranch,
      )
    }
  }

  const matchedPushDefault = findRemote(parsedCfg.remotePushDefault)
  if (matchedPushDefault) {
    return makeResult(
      matchedPushDefault,
      'remote-push-default',
      'remote.pushDefault v git config',
      `git config remote.pushDefault = ${matchedPushDefault.name}`,
      currentBranch,
    )
  }

  if (currentBranch) {
    const branchTrackRemote = parsedCfg.branchRemote.get(currentBranch)
    const matchedTrackRemote = findRemote(branchTrackRemote)
    if (matchedTrackRemote) {
      return makeResult(
        matchedTrackRemote,
        'branch-tracking-remote',
        `Tracking remote větve ${currentBranch} v .git/config`,
        `.git/config [branch "${currentBranch}"].remote = ${matchedTrackRemote.name}`,
        currentBranch,
      )
    }

    const branchReflogPush = pushHistory.find(
      (h) => h.branchName === currentBranch && findRemote(h.remoteName),
    )
    if (branchReflogPush) {
      const rem = findRemote(branchReflogPush.remoteName)!
      return makeResult(
        rem,
        'push-reflog-branch',
        `Poslední push větve ${currentBranch} v git reflogu`,
        `${branchReflogPush.reflogPath} (update by push)`,
        currentBranch,
      )
    }
  }

  const repoReflogPush = pushHistory.find((h) => findRemote(h.remoteName))
  if (repoReflogPush) {
    const rem = findRemote(repoReflogPush.remoteName)!
    return makeResult(
      rem,
      'push-reflog-repo',
      `Historie předchozího pushe v git reflogu (${repoReflogPush.branchName})`,
      `${repoReflogPush.reflogPath} (update by push)`,
      repoReflogPush.branchName,
    )
  }

  const fetchHeadTarget = await readFetchHeadTarget(dirs.gitDir, remotes)
  if (fetchHeadTarget) {
    const rem = findRemote(fetchHeadTarget.remoteName)
    if (rem) {
      return makeResult(
        rem,
        'fetch-head',
        'Detekováno podle posledního fetch v .git/FETCH_HEAD',
        `.git/FETCH_HEAD (${rem.name})`,
        fetchHeadTarget.branchName ?? currentBranch,
      )
    }
  }

  const originRemote = findRemote('origin')
  if (originRemote) {
    return makeResult(
      originRemote,
      'origin-fallback',
      'Výchozí remote origin z .git/config',
      `.git/config [remote "origin"].url`,
      currentBranch,
    )
  }

  const firstRemote = remotes[0]
  return makeResult(
    firstRemote,
    'first-remote-fallback',
    `První nakonfigurovaný remote (${firstRemote.name})`,
    `.git/config [remote "${firstRemote.name}"].url`,
    currentBranch,
  )
}

