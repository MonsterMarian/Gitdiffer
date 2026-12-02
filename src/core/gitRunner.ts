import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import fs from 'node:fs/promises'

const execFileAsync = promisify(execFile)

export interface GitCommandResult {
  stdout: string
  stderr: string
  exitCode: number
}

export interface ResolvedGitDirs {
  gitDir: string
  gitCommonDir: string
}

const DEFAULT_MAX_BUFFER = 25 * 1024 * 1024

export async function runGit(
  cwd: string,
  args: string[],
  maxBuffer = DEFAULT_MAX_BUFFER,
): Promise<GitCommandResult> {
  try {
    const { stdout, stderr } = await execFileAsync(
      'git',
      ['-c', 'core.quotepath=false', ...args],
      {
        cwd,
        maxBuffer,
        encoding: 'utf8',
        windowsHide: true,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0',
          LC_ALL: 'C',
        },
      },
    )
    return {
      stdout: stdout ?? '',
      stderr: stderr ?? '',
      exitCode: 0,
    }
  } catch (err: unknown) {
    const error = err as {
      stdout?: string | Buffer
      stderr?: string | Buffer
      code?: number | string
      message?: string
    }
    const stdoutStr =
      typeof error.stdout === 'string'
        ? error.stdout
        : error.stdout
          ? error.stdout.toString('utf8')
          : ''
    const stderrStr =
      typeof error.stderr === 'string'
        ? error.stderr
        : error.stderr
          ? error.stderr.toString('utf8')
          : error.message || 'Unknown git error'
    const exitCode = typeof error.code === 'number' ? error.code : 1
    return {
      stdout: stdoutStr,
      stderr: stderrStr,
      exitCode,
    }
  }
}

export async function isGitRepository(dirPath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(dirPath)
    if (!stat.isDirectory()) return false
  } catch {
    return false
  }
  const res = await runGit(dirPath, ['rev-parse', '--is-inside-work-tree'])
  return res.exitCode === 0 && res.stdout.trim() === 'true'
}

export async function getRepoTopLevel(dirPath: string): Promise<string | null> {
  const res = await runGit(dirPath, ['rev-parse', '--show-toplevel'])
  if (res.exitCode !== 0) return null
  const top = res.stdout.trim()
  return top ? path.resolve(top) : null
}

export async function resolveGitDirs(repoPath: string): Promise<ResolvedGitDirs> {
  const res = await runGit(repoPath, ['rev-parse', '--git-dir', '--git-common-dir'])
  if (res.exitCode !== 0) {
    const fallback = path.join(repoPath, '.git')
    return { gitDir: fallback, gitCommonDir: fallback }
  }
  const lines = res.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  const rawGitDir = lines[0] ?? '.git'
  const rawCommonDir = lines[1] ?? rawGitDir
  return {
    gitDir: path.resolve(repoPath, rawGitDir),
    gitCommonDir: path.resolve(repoPath, rawCommonDir),
  }
}

export function normalizeGitPath(filePath: string): string {
  return filePath.replace(/\\/g, '/')
}
