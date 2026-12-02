import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { runGit } from '../src/core/gitRunner'
import {
  getBranchDiffSummary,
  getBranchFileDiff,
  getCommitFileDiff,
  getCommitFiles,
  getCommits,
  getRepoState,
  switchBranch,
} from '../src/core/gitService'

const tempDirs: string[] = []

async function makeTempRepo(): Promise<{ repoPath: string; shas: string[] }> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gd-service-'))
  tempDirs.push(dir)

  await runGit(dir, ['init', '-b', 'main'])
  await runGit(dir, ['config', 'user.email', 'dev@example.com'])
  await runGit(dir, ['config', 'user.name', 'Dev'])
  await runGit(dir, ['remote', 'add', 'origin', 'https://gitlab.com/acme/web/gitdiffer-demo.git'])

  // Commit 1 (root commit)
  await fs.writeFile(path.join(dir, 'index.ts'), 'export const a = 1\n', 'utf8')
  await runGit(dir, ['add', '.'])
  await runGit(dir, ['commit', '-m', 'Initial root commit'])
  const sha1 = (await runGit(dir, ['rev-parse', 'HEAD'])).stdout.trim()

  // Commit 2 on feature branch
  await runGit(dir, ['switch', '-c', 'feature/diff-view'])
  await fs.writeFile(path.join(dir, 'index.ts'), 'export const a = 2\nexport const b = 3\n', 'utf8')
  await fs.writeFile(path.join(dir, 'helper.ts'), 'export function help() { return true }\n', 'utf8')
  await runGit(dir, ['add', '.'])
  await runGit(dir, ['commit', '-m', 'Add diff helper'])
  const sha2 = (await runGit(dir, ['rev-parse', 'HEAD'])).stdout.trim()

  // Commit 3 on feature branch
  await fs.writeFile(path.join(dir, 'helper.ts'), 'export function help() { return false }\n', 'utf8')
  await runGit(dir, ['add', '.'])
  await runGit(dir, ['commit', '-m', 'Update helper return'])
  const sha3 = (await runGit(dir, ['rev-parse', 'HEAD'])).stdout.trim()

  return { repoPath: dir, shas: [sha1, sha2, sha3] }
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await fs.rm(dir, { recursive: true, force: true })
  }
})

describe('gitService - commits, branch diff & branch switching', () => {
  it('loads repo state, commits, root commit diff, and multi-commit diff', async () => {
    const { repoPath, shas } = await makeTempRepo()
    const [sha1, sha2, sha3] = shas

    const state = await getRepoState(repoPath)
    expect(state.currentBranch).toBe('feature/diff-view')
    expect(state.defaultBaseBranch).toBe('main')
    expect(state.pushTarget?.remote.provider).toBe('gitlab')

    const commits = await getCommits(repoPath, { ref: 'HEAD', limit: 10 })
    expect(commits).toHaveLength(3)
    expect(commits[0].sha).toBe(sha3)

    // Root commit file diff
    const rootFiles = await getCommitFiles(repoPath, [sha1])
    expect(rootFiles.map((f) => f.path)).toEqual(['index.ts'])
    const rootDiff = await getCommitFileDiff(repoPath, [sha1], 'index.ts', 'A')
    expect(rootDiff.additions).toBe(1)

    // Multi-commit range [sha2, sha3]
    const rangeFiles = await getCommitFiles(repoPath, [sha2, sha3])
    expect(rangeFiles.map((f) => f.path).sort()).toEqual(['helper.ts', 'index.ts'])
    const helperRangeDiff = await getCommitFileDiff(repoPath, [sha2, sha3], 'helper.ts', 'A')
    expect(helperRangeDiff.hunks[0].lines.some((l) => l.content.includes('return false'))).toBe(true)
  })

  it('computes branch diff summary and switches branches safely', async () => {
    const { repoPath } = await makeTempRepo()

    const summary = await getBranchDiffSummary(repoPath, 'main', 'feature/diff-view', 'three-dot')
    expect(summary.commits).toHaveLength(2)
    expect(summary.files.map((f) => f.path).sort()).toEqual(['helper.ts', 'index.ts'])
    expect(summary.totalAdditions).toBeGreaterThan(0)

    const fileDiff = await getBranchFileDiff(
      repoPath,
      'main',
      'feature/diff-view',
      'three-dot',
      'index.ts',
      'M',
    )
    expect(fileDiff.additions).toBe(2)
    expect(fileDiff.deletions).toBe(1)

    // Switch back to main
    const swRes = await switchBranch(repoPath, {
      name: 'main',
      isRemote: false,
      shortName: 'main',
    })
    expect(swRes.ok).toBe(true)
    expect(swRes.newBranch).toBe('main')

    // Dirty conflict check: modify index.ts on main and try switching back
    await fs.writeFile(path.join(repoPath, 'index.ts'), 'dirty conflict\n', 'utf8')
    const conflictRes = await switchBranch(repoPath, {
      name: 'feature/diff-view',
      isRemote: false,
      shortName: 'feature/diff-view',
    })
    expect(conflictRes.ok).toBe(false)
    expect(conflictRes.hasConflicts).toBe(true)

    // Same-branch short-circuit returns empty summary
    const sameSummary = await getBranchDiffSummary(repoPath, 'main', 'main', 'three-dot')
    expect(sameSummary.files).toHaveLength(0)
    expect(sameSummary.commits).toHaveLength(0)
    expect(sameSummary.totalAdditions).toBe(0)
  })

  it('accurately assigns rename stats with -z when multiple files share basename index.ts', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gd-rename-'))
    tempDirs.push(dir)

    await runGit(dir, ['init', '-b', 'main'])
    await runGit(dir, ['config', 'user.email', 'dev@example.com'])
    await runGit(dir, ['config', 'user.name', 'Dev'])

    await fs.mkdir(path.join(dir, 'src', 'a'), { recursive: true })
    await fs.mkdir(path.join(dir, 'src', 'c'), { recursive: true })
    await fs.writeFile(
      path.join(dir, 'src', 'a', 'index.ts'),
      'export const alpha = 1\nexport const beta = 2\nexport const gamma = 3\nexport const delta = 4\n',
      'utf8',
    )
    await fs.writeFile(path.join(dir, 'src', 'c', 'index.ts'), 'export const c = 1\n', 'utf8')
    await runGit(dir, ['add', '.'])
    await runGit(dir, ['commit', '-m', 'base files'])

    await fs.mkdir(path.join(dir, 'src', 'b'), { recursive: true })
    await runGit(dir, ['mv', 'src/a/index.ts', 'src/b/index.ts'])
    // Add 1 line to renamed file and 5 lines to src/c/index.ts
    await fs.writeFile(
      path.join(dir, 'src', 'b', 'index.ts'),
      'export const alpha = 1\nexport const beta = 2\nexport const gamma = 3\nexport const delta = 4\nexport const eps = 5\n',
      'utf8',
    )
    await fs.writeFile(
      path.join(dir, 'src', 'c', 'index.ts'),
      'export const c = 1\nexport const c2 = 2\nexport const c3 = 3\nexport const c4 = 4\nexport const c5 = 5\nexport const c6 = 6\n',
      'utf8',
    )
    await runGit(dir, ['add', '.'])
    await runGit(dir, ['commit', '-m', 'rename src/a/index.ts and edit src/c/index.ts'])

    const headSha = (await runGit(dir, ['rev-parse', 'HEAD'])).stdout.trim()
    const files = await getCommitFiles(dir, [headSha])
    const renamed = files.find((f) => f.path === 'src/b/index.ts')
    const other = files.find((f) => f.path === 'src/c/index.ts')

    expect(renamed).toBeDefined()
    expect(renamed?.status).toBe('R')
    expect(renamed?.oldPath).toBe('src/a/index.ts')
    expect(renamed?.additions).toBe(1)
    expect(renamed?.deletions).toBe(0)

    expect(other).toBeDefined()
    expect(other?.status).toBe('M')
    expect(other?.additions).toBe(5)
    expect(other?.deletions).toBe(0)
  })
})
