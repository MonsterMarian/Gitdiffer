import fs from 'node:fs/promises'
import path from 'node:path'
import {
  BranchDiffMode,
  BranchDiffSummary,
  BranchInfo,
  ChangedFile,
  CommitInfo,
  FetchResult,
  FileChangeStatus,
  ParsedFileDiff,
  RepoState,
  SwitchBranchResult,
} from './types'
import { normalizeGitPath, resolveGitDirs, runGit } from './gitRunner'
import { detectPushTarget } from './providerDetector'
import { parseUnifiedDiff } from './diffParser'

const EMPTY_TREE_HASH = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
const RECORD_SEP = '\x1e'
const FIELD_SEP = '\x1f'

async function getHeadAndBranches(
  repoPath: string,
): Promise<{
  currentBranch: string | null
  headSha: string | null
  isDetached: boolean
  branches: BranchInfo[]
}> {
  const [branchRes, headShaRes, refsRes] = await Promise.all([
    runGit(repoPath, ['symbolic-ref', '--quiet', '--short', 'HEAD']),
    runGit(repoPath, ['rev-parse', '--verify', 'HEAD']),
    runGit(repoPath, [
      'for-each-ref',
      '--sort=-committerdate',
      '--format=%(refname)%09%(refname:short)%09%(HEAD)%09%(upstream:short)%09%(upstream:track,nobracket)%09%(objectname)%09%(committerdate:iso-strict)%09%(contents:subject)',
      'refs/heads',
      'refs/remotes',
    ]),
  ])

  const currentBranch = branchRes.exitCode === 0 ? branchRes.stdout.trim() || null : null
  const headSha = headShaRes.exitCode === 0 ? headShaRes.stdout.trim() || null : null
  const isDetached = Boolean(headSha && !currentBranch)

  const branches: BranchInfo[] = []
  for (const rawLine of refsRes.stdout.split(/\r?\n/)) {
    if (!rawLine) continue
    const [
      fullRef = '',
      shortRef = '',
      headMarker = '',
      upstream = '',
      track = '',
      commitSha = '',
      commitDateIso = '',
      ...subjectParts
    ] = rawLine.split('\t')
    if (!fullRef || fullRef.endsWith('/HEAD')) continue

    const isRemote = fullRef.startsWith('refs/remotes/')
    let remoteName: string | undefined
    let shortName = shortRef
    if (isRemote) {
      const slash = shortRef.indexOf('/')
      if (slash > 0) {
        remoteName = shortRef.slice(0, slash)
        shortName = shortRef.slice(slash + 1)
      }
    }

    let ahead: number | undefined
    let behind: number | undefined
    if (track) {
      const aheadMatch = track.match(/ahead (\d+)/)
      const behindMatch = track.match(/behind (\d+)/)
      if (aheadMatch) ahead = Number.parseInt(aheadMatch[1], 10)
      if (behindMatch) behind = Number.parseInt(behindMatch[1], 10)
    }

    branches.push({
      name: shortRef,
      shortName,
      isRemote,
      remoteName,
      isCurrent: headMarker.trim() === '*' && !isRemote,
      upstream: upstream || undefined,
      ahead,
      behind,
      commitSha,
      commitDateIso: commitDateIso || undefined,
      commitSubject: subjectParts.join('\t') || undefined,
    })
  }

  return { currentBranch, headSha, isDetached, branches }
}

async function resolveDefaultBaseBranch(
  repoPath: string,
  gitCommonDir: string,
  preferredRemoteName: string | null,
  branches: BranchInfo[],
  currentBranch: string | null,
): Promise<string | null> {
  if (preferredRemoteName) {
    try {
      const remoteHeadPath = path.join(
        gitCommonDir,
        'refs',
        'remotes',
        preferredRemoteName,
        'HEAD',
      )
      const refContent = (await fs.readFile(remoteHeadPath, 'utf8')).trim()
      const refMatch = refContent.match(/^ref:\s*refs\/remotes\/([^/]+)\/(.+)$/)
      if (refMatch) {
        const candidateShort = refMatch[2]
        if (branches.some((b) => !b.isRemote && b.name === candidateShort)) {
          return candidateShort
        }
        const remoteFull = `${refMatch[1]}/${candidateShort}`
        if (branches.some((b) => b.isRemote && b.name === remoteFull)) {
          return remoteFull
        }
      }
    } catch {
      // Ignore if refs/remotes/<remote>/HEAD is absent
    }

    const symRes = await runGit(repoPath, [
      'symbolic-ref',
      '--quiet',
      `refs/remotes/${preferredRemoteName}/HEAD`,
    ])
    if (symRes.exitCode === 0) {
      const prefix = `refs/remotes/${preferredRemoteName}/`
      const out = symRes.stdout.trim()
      if (out.startsWith(prefix)) {
        const cand = out.slice(prefix.length)
        if (branches.some((b) => !b.isRemote && b.name === cand)) return cand
        if (branches.some((b) => b.isRemote && b.name === `${preferredRemoteName}/${cand}`)) {
          return `${preferredRemoteName}/${cand}`
        }
      }
    }
  }

  for (const candidate of ['main', 'master', 'develop', 'trunk']) {
    if (branches.some((b) => !b.isRemote && b.name === candidate)) {
      return candidate
    }
  }
  if (preferredRemoteName) {
    for (const candidate of ['main', 'master']) {
      const remoteCand = `${preferredRemoteName}/${candidate}`
      if (branches.some((b) => b.isRemote && b.name === remoteCand)) {
        return remoteCand
      }
    }
  }

  const fallbackLocal = branches.find((b) => !b.isRemote && b.name !== currentBranch)
  if (fallbackLocal) return fallbackLocal.name
  return currentBranch ?? branches[0]?.name ?? null
}

async function getDirtyFileCount(repoPath: string): Promise<number> {
  const res = await runGit(repoPath, ['status', '--porcelain=v1'])
  if (res.exitCode !== 0) return 0
  return res.stdout.split(/\r?\n/).filter((l) => l.trim().length > 0).length
}

export async function getRepoState(
  repoPath: string,
  preferredRemoteName?: string,
): Promise<RepoState> {
  const dirs = await resolveGitDirs(repoPath)
  const [{ currentBranch, headSha, isDetached, branches }, dirtyFileCount] =
    await Promise.all([getHeadAndBranches(repoPath), getDirtyFileCount(repoPath)])

  const { pushTarget, remotes } = await detectPushTarget(repoPath, currentBranch, {
    gitDir: dirs.gitDir,
    gitCommonDir: dirs.gitCommonDir,
  })

  const effectiveRemoteName =
    (preferredRemoteName && remotes.some((r) => r.name === preferredRemoteName)
      ? preferredRemoteName
      : pushTarget?.remoteName) ??
    remotes[0]?.name ??
    null

  const defaultBaseBranch = await resolveDefaultBaseBranch(
    repoPath,
    dirs.gitCommonDir,
    effectiveRemoteName,
    branches,
    currentBranch,
  )

  return {
    repoPath,
    repoName: path.basename(repoPath) || repoPath,
    gitDir: dirs.gitDir,
    gitCommonDir: dirs.gitCommonDir,
    currentBranch,
    headSha,
    isDetached,
    dirtyFileCount,
    branches,
    remotes,
    pushTarget,
    defaultBaseBranch,
    activeRemoteName: effectiveRemoteName,
  }
}

export async function switchBranch(
  repoPath: string,
  branch: {
    name: string
    isRemote: boolean
    remoteName?: string
    shortName: string
  },
): Promise<SwitchBranchResult> {
  if (!branch.isRemote) {
    const res = await runGit(repoPath, ['switch', branch.name])
    if (res.exitCode === 0) {
      return { ok: true, newBranch: branch.name }
    }
    const errText = (res.stderr || res.stdout).trim()
    const hasConflicts = /would be overwritten by checkout|local changes|overwritten/i.test(
      errText,
    )
    return {
      ok: false,
      error: errText || `Nelze přepnout na větev ${branch.name}`,
      hasConflicts,
    }
  }

  // Remote branch: check if local branch of same shortName already exists
  const localExists = await runGit(repoPath, [
    'show-ref',
    '--verify',
    '--quiet',
    `refs/heads/${branch.shortName}`,
  ])
  if (localExists.exitCode === 0) {
    const res = await runGit(repoPath, ['switch', branch.shortName])
    if (res.exitCode === 0) {
      return { ok: true, newBranch: branch.shortName }
    }
    const errText = (res.stderr || res.stdout).trim()
    return {
      ok: false,
      error: errText || `Nelze přepnout na lokální větev ${branch.shortName}`,
      hasConflicts: /would be overwritten|local changes/i.test(errText),
    }
  }

  const res = await runGit(repoPath, [
    'switch',
    '--track',
    '-c',
    branch.shortName,
    branch.name,
  ])
  if (res.exitCode === 0) {
    return { ok: true, newBranch: branch.shortName }
  }
  const errText = (res.stderr || res.stdout).trim()
  return {
    ok: false,
    error: errText || `Nelze vytvořit tracking větev z ${branch.name}`,
    hasConflicts: /would be overwritten|local changes/i.test(errText),
  }
}

export async function fetchRemote(
  repoPath: string,
  remoteName?: string,
): Promise<FetchResult> {
  let target = remoteName
  if (!target) {
    const detected = await detectPushTarget(repoPath, null)
    target = detected.pushTarget?.remoteName ?? detected.remotes[0]?.name ?? 'origin'
  }
  const res = await runGit(repoPath, ['fetch', target, '--prune'])
  if (res.exitCode === 0) {
    return {
      ok: true,
      remoteName: target,
      output: (res.stderr || res.stdout || `Fetched ${target}`).trim(),
    }
  }
  return {
    ok: false,
    remoteName: target,
    output: res.stdout.trim(),
    error: (res.stderr || res.stdout || `Fetch ${target} selhal`).trim(),
  }
}

function parseCommitsOutput(stdout: string): CommitInfo[] {
  const commits: CommitInfo[] = []
  const records = stdout.split(RECORD_SEP)
  for (const rawRecord of records) {
    const record = rawRecord.trim()
    if (!record) continue
    const [
      sha = '',
      shortSha = '',
      summary = '',
      body = '',
      authorName = '',
      authorEmail = '',
      authorDateIso = '',
      parentsStr = '',
      refsStr = '',
    ] = record.split(FIELD_SEP)
    if (!sha) continue

    const parents = parentsStr
      .trim()
      .split(/\s+/)
      .filter(Boolean)
    const refs = refsStr
      .split(',')
      .map((r) => r.trim())
      .filter(Boolean)
      .map((r) => r.replace(/^HEAD ->\s*/, ''))

    commits.push({
      sha: sha.trim(),
      shortSha: shortSha.trim(),
      summary: summary.trim(),
      body: body.trim(),
      authorName: authorName.trim(),
      authorEmail: authorEmail.trim(),
      authorDateIso: authorDateIso.trim(),
      parents,
      refs,
    })
  }
  return commits
}

export async function getCommits(
  repoPath: string,
  opts: { ref?: string; limit?: number; skip?: number; search?: string } = {},
): Promise<CommitInfo[]> {
  const limit = opts.limit ?? 80
  const skip = opts.skip ?? 0
  const format = `%x1e%H%x1f%h%x1f%s%x1f%b%x1f%an%x1f%ae%x1f%aI%x1f%P%x1f%D`
  const args = [
    'log',
    opts.ref || 'HEAD',
    `--max-count=${limit}`,
    `--skip=${skip}`,
    `--format=${format}`,
  ]
  if (opts.search?.trim()) {
    args.push(`--grep=${opts.search.trim()}`, '--regexp-ignore-case')
  }

  const res = await runGit(repoPath, args)
  if (res.exitCode !== 0) {
    // Fallback if search was a SHA or author name that --grep didn't match or repo is empty
    return []
  }

  let parsed = parseCommitsOutput(res.stdout)
  if (opts.search?.trim() && parsed.length === 0) {
    // Try author or SHA match if grep returned empty
    const q = opts.search.trim()
    const broadRes = await runGit(repoPath, [
      'log',
      opts.ref || 'HEAD',
      `--max-count=${Math.max(limit * 3, 200)}`,
      `--format=${format}`,
    ])
    if (broadRes.exitCode === 0) {
      const qLower = q.toLowerCase()
      parsed = parseCommitsOutput(broadRes.stdout)
        .filter(
          (c) =>
            c.sha.toLowerCase().startsWith(qLower) ||
            c.authorName.toLowerCase().includes(qLower) ||
            c.summary.toLowerCase().includes(qLower),
        )
        .slice(skip, skip + limit)
    }
  }
  return parsed
}

function normalizeStatusCode(rawCode: string): FileChangeStatus {
  const ch = rawCode.charAt(0).toUpperCase()
  if (ch === 'A' || ch === 'M' || ch === 'D' || ch === 'R' || ch === 'C' || ch === 'T' || ch === 'U') {
    return ch
  }
  return 'M'
}

function parseNameStatusAndNumstat(
  nameStatusOut: string,
  numstatOut: string,
): ChangedFile[] {
  const statsByKey = new Map<
    string,
    { additions: number | null; deletions: number | null; isBinary: boolean }
  >()

  const numTokens = numstatOut.split('\0')
  let nIdx = 0
  while (nIdx < numTokens.length) {
    const tok = numTokens[nIdx++]
    if (!tok) continue
    const firstTab = tok.indexOf('\t')
    const secondTab = firstTab >= 0 ? tok.indexOf('\t', firstTab + 1) : -1
    if (firstTab < 0 || secondTab < 0) continue

    const addRaw = tok.slice(0, firstTab)
    const delRaw = tok.slice(firstTab + 1, secondTab)
    const inlinePath = tok.slice(secondTab + 1)
    const isBinary = addRaw === '-' || delRaw === '-'
    const stat = {
      additions: isBinary ? null : Number.parseInt(addRaw, 10) || 0,
      deletions: isBinary ? null : Number.parseInt(delRaw, 10) || 0,
      isBinary,
    }

    if (inlinePath === '') {
      // Rename/copy entry in `-z` numstat: `<add>\t<del>\t\0<oldPath>\0<newPath>\0`
      const oldPath = numTokens[nIdx++] ?? ''
      const newPath = numTokens[nIdx++] ?? ''
      if (newPath) {
        statsByKey.set(`${oldPath}\0${newPath}`, stat)
        if (!statsByKey.has(newPath)) {
          statsByKey.set(newPath, stat)
        }
      }
    } else {
      statsByKey.set(inlinePath, stat)
    }
  }

  const files: ChangedFile[] = []
  const nsTokens = nameStatusOut.split('\0')
  let sIdx = 0
  while (sIdx < nsTokens.length) {
    const code = nsTokens[sIdx++]
    if (!code) continue
    const status = normalizeStatusCode(code)
    if (status === 'R' || status === 'C') {
      const oldPath = nsTokens[sIdx++] ?? ''
      const newPath = nsTokens[sIdx++] ?? ''
      if (!newPath) continue
      const stat = statsByKey.get(`${oldPath}\0${newPath}`) ?? statsByKey.get(newPath)
      files.push({
        path: newPath,
        oldPath,
        status,
        additions: stat?.additions ?? 0,
        deletions: stat?.deletions ?? 0,
        isBinary: stat?.isBinary ?? false,
      })
    } else {
      const filePath = nsTokens[sIdx++] ?? ''
      if (!filePath) continue
      const stat = statsByKey.get(filePath)
      files.push({
        path: filePath,
        status,
        additions: stat?.additions ?? 0,
        deletions: stat?.deletions ?? 0,
        isBinary: stat?.isBinary ?? false,
      })
    }
  }

  return files
}

async function resolveCommitRangeBaseAndHead(
  repoPath: string,
  shas: string[],
): Promise<{ baseRef: string; headRef: string; isRootSingle: boolean }> {
  if (shas.length === 0) {
    return { baseRef: EMPTY_TREE_HASH, headRef: 'HEAD', isRootSingle: false }
  }
  if (shas.length === 1) {
    const sha = shas[0]
    const parentRes = await runGit(repoPath, ['rev-parse', '--verify', `${sha}^`])
    if (parentRes.exitCode !== 0) {
      return { baseRef: EMPTY_TREE_HASH, headRef: sha, isRootSingle: true }
    }
    return { baseRef: parentRes.stdout.trim(), headRef: sha, isRootSingle: false }
  }

  // Order oldest -> newest using git rev-list
  const orderRes = await runGit(repoPath, [
    'rev-list',
    '--topo-order',
    '--reverse',
    ...shas,
  ])
  const selectedSet = new Set(shas)
  const ordered = orderRes.stdout
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s && selectedSet.has(s))

  const oldest = ordered[0] ?? shas[shas.length - 1]
  const newest = ordered[ordered.length - 1] ?? shas[0]

  const parentRes = await runGit(repoPath, ['rev-parse', '--verify', `${oldest}^`])
  if (parentRes.exitCode !== 0) {
    return { baseRef: EMPTY_TREE_HASH, headRef: newest, isRootSingle: true }
  }
  return { baseRef: parentRes.stdout.trim(), headRef: newest, isRootSingle: false }
}

export async function getCommitFiles(
  repoPath: string,
  shas: string[],
): Promise<ChangedFile[]> {
  if (shas.length === 0) return []
  const { baseRef, headRef } = await resolveCommitRangeBaseAndHead(repoPath, shas)

  const [nsRes, numRes] = await Promise.all([
    runGit(repoPath, ['diff', '--name-status', '-M', '-z', baseRef, headRef]),
    runGit(repoPath, ['diff', '--numstat', '-M', '-z', baseRef, headRef]),
  ])

  if (nsRes.exitCode !== 0) return []
  return parseNameStatusAndNumstat(nsRes.stdout, numRes.stdout)
}

export async function getCommitFileDiff(
  repoPath: string,
  shas: string[],
  filePath: string,
  status: FileChangeStatus = 'M',
  oldPath?: string,
  ignoreWhitespace = false,
): Promise<ParsedFileDiff> {
  if (shas.length === 0) {
    return parseUnifiedDiff('', filePath, status, oldPath)
  }
  const { baseRef, headRef } = await resolveCommitRangeBaseAndHead(repoPath, shas)
  const pathSpecs = [normalizeGitPath(filePath)]
  if (oldPath && oldPath !== filePath) {
    pathSpecs.unshift(normalizeGitPath(oldPath))
  }

  const args = ['diff', '--unified=3', '-M']
  if (ignoreWhitespace) args.push('-w')
  args.push(baseRef, headRef, '--', ...pathSpecs)

  const res = await runGit(repoPath, args)
  return parseUnifiedDiff(res.stdout, filePath, status, oldPath)
}

export async function getBranchDiffSummary(
  repoPath: string,
  baseRef: string,
  compareRef: string,
  mode: BranchDiffMode = 'three-dot',
): Promise<BranchDiffSummary> {
  if (!baseRef || !compareRef || baseRef === compareRef) {
    return {
      baseRef,
      compareRef,
      mode,
      files: [],
      commits: [],
      totalAdditions: 0,
      totalDeletions: 0,
      mergeBaseSha: null,
    }
  }

  const diffRange = mode === 'three-dot' ? `${baseRef}...${compareRef}` : `${baseRef}..${compareRef}`

  const [nsRes, numRes, mergeBaseRes, commits] = await Promise.all([
    runGit(repoPath, ['diff', '--name-status', '-M', '-z', diffRange]),
    runGit(repoPath, ['diff', '--numstat', '-M', '-z', diffRange]),
    runGit(repoPath, ['merge-base', baseRef, compareRef]),
    getCommits(repoPath, { ref: `${baseRef}..${compareRef}`, limit: 150 }),
  ])

  const files =
    nsRes.exitCode === 0 ? parseNameStatusAndNumstat(nsRes.stdout, numRes.stdout) : []

  let totalAdditions = 0
  let totalDeletions = 0
  for (const f of files) {
    totalAdditions += f.additions ?? 0
    totalDeletions += f.deletions ?? 0
  }

  return {
    baseRef,
    compareRef,
    mode,
    files,
    commits,
    totalAdditions,
    totalDeletions,
    mergeBaseSha: mergeBaseRes.exitCode === 0 ? mergeBaseRes.stdout.trim() || null : null,
  }
}

export async function getBranchFileDiff(
  repoPath: string,
  baseRef: string,
  compareRef: string,
  mode: BranchDiffMode,
  filePath: string,
  status: FileChangeStatus = 'M',
  oldPath?: string,
  ignoreWhitespace = false,
): Promise<ParsedFileDiff> {
  const diffRange = mode === 'three-dot' ? `${baseRef}...${compareRef}` : `${baseRef}..${compareRef}`
  const pathSpecs = [normalizeGitPath(filePath)]
  if (oldPath && oldPath !== filePath) {
    pathSpecs.unshift(normalizeGitPath(oldPath))
  }

  const args = ['diff', '--unified=3', '-M']
  if (ignoreWhitespace) args.push('-w')
  args.push(diffRange, '--', ...pathSpecs)

  const res = await runGit(repoPath, args)
  return parseUnifiedDiff(res.stdout, filePath, status, oldPath)
}
