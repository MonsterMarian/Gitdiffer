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
  })
})
