import { describe, expect, it, afterEach } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  buildProviderUrls,
  classifyProvider,
  detectPushTarget,
  parseGitRemoteUrl,
  parseSshConfigHosts,
} from '../src/core/providerDetector'
import { runGit } from '../src/core/gitRunner'

const tempDirs: string[] = []

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await fs.rm(dir, { recursive: true, force: true })
  }
})

describe('providerDetector - URL, SSH config & classification', () => {
  it('parses SSH Host aliases and resolves HostName', () => {
    const sshCfg = `
Host gh-work
  HostName github.com
  User git

Host gl-corp gl-backup
  HostName gitlab.firma.internal
`
    const map = parseSshConfigHosts(sshCfg)
    expect(map.get('gh-work')).toBe('github.com')
    expect(map.get('gl-corp')).toBe('gitlab.firma.internal')
    expect(map.get('gl-backup')).toBe('gitlab.firma.internal')

    const parsed = parseGitRemoteUrl('git@gl-corp:platform/backend/api.git', map)
    expect(parsed.resolvedHost).toBe('gitlab.firma.internal')
    expect(parsed.slug).toBe('platform/backend/api')
    expect(parsed.webBaseUrl).toBe('https://gitlab.firma.internal/platform/backend/api')
    expect(classifyProvider(parsed.resolvedHost, parsed.pathSegments)).toBe('gitlab')
  })

  it('classifies GitHub and GitLab including nested subgroups', () => {
    const gh = parseGitRemoteUrl('https://github.com/octocat/Hello-World.git')
    expect(classifyProvider(gh.resolvedHost, gh.pathSegments)).toBe('github')
    expect(gh.slug).toBe('octocat/Hello-World')

    const glNested = parseGitRemoteUrl('ssh://git@gitlab.com/org/team/sub/service.git')
    expect(classifyProvider(glNested.resolvedHost, glNested.pathSegments)).toBe('gitlab')
    expect(glNested.slug).toBe('org/team/sub/service')

    // Custom host with 3+ path segments implies GitLab subgroups
    const customNested = parseGitRemoteUrl('git@git.company.cz:dept/subdept/app.git')
    expect(classifyProvider(customNested.resolvedHost, customNested.pathSegments)).toBe('gitlab')
  })

  it('builds GitHub and GitLab web URLs cleanly', () => {
    const ghUrls = buildProviderUrls({
      name: 'origin',
      fetchUrl: 'https://github.com/a/b.git',
      pushUrl: 'https://github.com/a/b.git',
      provider: 'github',
      host: 'github.com',
      resolvedHost: 'github.com',
      pathSegments: ['a', 'b'],
      slug: 'a/b',
      webBaseUrl: 'https://github.com/a/b',
    })
    expect(ghUrls?.branchUrl('feat/x')).toBe('https://github.com/a/b/tree/feat/x')
    expect(ghUrls?.commitUrl('abc123')).toBe('https://github.com/a/b/commit/abc123')
    expect(ghUrls?.compareUrl('main', 'feat/x')).toBe('https://github.com/a/b/compare/main...feat/x')

    const glUrls = buildProviderUrls({
      name: 'gitlab',
      fetchUrl: 'https://gitlab.com/org/sub/repo.git',
      pushUrl: 'https://gitlab.com/org/sub/repo.git',
      provider: 'gitlab',
      host: 'gitlab.com',
      resolvedHost: 'gitlab.com',
      pathSegments: ['org', 'sub', 'repo'],
      slug: 'org/sub/repo',
      webBaseUrl: 'https://gitlab.com/org/sub/repo',
    })
    expect(glUrls?.branchUrl('feat/x')).toBe('https://gitlab.com/org/sub/repo/-/tree/feat/x')
    expect(glUrls?.commitUrl('abc123')).toBe('https://gitlab.com/org/sub/repo/-/commit/abc123')
    expect(glUrls?.compareUrl('main', 'feat/x')).toBe(
      'https://gitlab.com/org/sub/repo/-/compare/main...feat/x',
    )
  })
})

describe('providerDetector - real git push history & config priority', () => {
  it('auto-detects push target from git reflog update by push when repo has both GH and GL remotes', async () => {
    const root = await makeTempDir('gd-dual-')
    const bareGl = path.join(root, 'bare-gitlab.git')
    const work = path.join(root, 'work')

    await fs.mkdir(bareGl)
    await fs.mkdir(work)
    await runGit(bareGl, ['init', '--bare', '-b', 'main'])
    await runGit(work, ['init', '-b', 'main'])
    await runGit(work, ['config', 'user.email', 'test@example.com'])
    await runGit(work, ['config', 'user.name', 'Tester'])
    await runGit(work, ['config', 'core.logAllRefUpdates', 'true'])

    await fs.writeFile(path.join(work, 'README.md'), 'hello\n', 'utf8')
    await runGit(work, ['add', '.'])
    await runGit(work, ['commit', '-m', 'init'])

    // Add GitHub as origin and GitLab as secondary remote (fetch url = gitlab.com, pushurl = local bare repo)
    await runGit(work, ['remote', 'add', 'origin', 'https://github.com/org/mirror.git'])
    await runGit(work, ['remote', 'add', 'gitlab', 'https://gitlab.com/org/team/mirror.git'])
    await runGit(work, ['remote', 'set-url', '--push', 'gitlab', bareGl])

    // Perform a real push to gitlab without -u so branch.main.remote is NOT set, only reflog records push!
    const pushRes = await runGit(work, ['push', 'gitlab', 'main'])
    expect(pushRes.exitCode).toBe(0)

    const detected = await detectPushTarget(work, 'main', {
      sshAliases: new Map(),
    })
    expect(detected.pushTarget).not.toBeNull()
    expect(detected.pushTarget?.remoteName).toBe('gitlab')
    expect(detected.pushTarget?.reason).toBe('push-reflog-branch')
    expect(detected.pushTarget?.remote.provider).toBe('gitlab')
    expect(detected.pushTarget?.detectionSource).toContain('logs/refs/remotes/gitlab/main')

    // Now set remote.pushDefault to origin and verify priority overrides reflog
    await runGit(work, ['config', 'remote.pushDefault', 'origin'])
    const afterPushDefault = await detectPushTarget(work, 'main', {
      sshAliases: new Map(),
    })
    expect(afterPushDefault.pushTarget?.remoteName).toBe('origin')
    expect(afterPushDefault.pushTarget?.reason).toBe('remote-push-default')
    expect(afterPushDefault.pushTarget?.remote.provider).toBe('github')

    // Now set branch.main.pushRemote back to gitlab and verify highest priority
    await runGit(work, ['config', 'branch.main.pushRemote', 'gitlab'])
    const afterBranchPushRemote = await detectPushTarget(work, 'main', {
      sshAliases: new Map(),
    })
    expect(afterBranchPushRemote.pushTarget?.remoteName).toBe('gitlab')
    expect(afterBranchPushRemote.pushTarget?.reason).toBe('branch-push-remote')
  })

  it('handles remote names containing dots from local git config', async () => {
    const dir = await makeTempDir('gd-dots-')
    await runGit(dir, ['init', '-b', 'main'])
    await runGit(dir, ['remote', 'add', 'corp.gitlab', 'https://gitlab.corp.cz/team/sub/project.git'])

    const detected = await detectPushTarget(dir, 'main', { sshAliases: new Map() })
    expect(detected.remotes).toHaveLength(1)
    expect(detected.remotes[0].name).toBe('corp.gitlab')
    expect(detected.remotes[0].provider).toBe('gitlab')
    expect(detected.remotes[0].slug).toBe('team/sub/project')
    expect(detected.pushTarget?.remoteName).toBe('corp.gitlab')
  })
})
