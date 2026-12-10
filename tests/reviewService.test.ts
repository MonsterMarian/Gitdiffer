import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { runGit } from '../src/core/gitRunner'
import { acceptReview, listReviews, readReviewImage, rejectReview, sendFeedback } from '../src/core/reviewService'
import { needsSending } from '../src/core/types'

const tempDirs: string[] = []
afterEach(async () => {
  while (tempDirs.length) await fs.rm(tempDirs.pop()!, { recursive: true, force: true })
})

const git = async (cwd: string, ...args: string[]) => (await runGit(cwd, args)).stdout.trim()

// Same layout review.mjs produces: branch review/<id> with one commit + .git/gitdiffer/reviews/<id>/review.json
async function makeRepoWithReview(id: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gd-review-svc-'))
  tempDirs.push(dir)
  await git(dir, 'init', '-b', 'main')
  await git(dir, 'config', 'user.email', 'dev@example.com')
  await git(dir, 'config', 'user.name', 'Dev')
  await fs.writeFile(path.join(dir, 'a.txt'), 'before\n')
  await git(dir, 'add', '.')
  await git(dir, 'commit', '-m', 'init')
  const baseSha = await git(dir, 'rev-parse', 'HEAD')
  await git(dir, 'switch', '-c', `review/${id}`)
  await fs.writeFile(path.join(dir, 'a.txt'), 'after\n')
  await git(dir, 'commit', '-am', 'AI change')
  const reviewDir = path.join(dir, '.git', 'gitdiffer', 'reviews', id)
  await fs.mkdir(reviewDir, { recursive: true })
  await fs.writeFile(path.join(reviewDir, 'x.after.png'), Buffer.from([1, 2, 3]))
  await fs.writeFile(
    path.join(reviewDir, 'review.json'),
    JSON.stringify({
      id,
      title: 'AI change',
      status: 'pending',
      baseBranch: 'main',
      baseSha,
      branch: `review/${id}`,
      push: true,
      createdAt: new Date().toISOString(),
      shots: [],
    }),
  )
  return dir
}

describe('reviewService', () => {
  it('accept merges into the base branch, deletes the review branch, skips push without upstream', async () => {
    const repo = await makeRepoWithReview('20261210-100000')
    expect((await listReviews(repo)).map((r) => r.status)).toEqual(['pending'])

    const res = await acceptReview(repo, '20261210-100000', 'pěkné')
    expect(res).toMatchObject({ ok: true })
    expect(res.message).toMatch(/nemá upstream/)
    expect(await git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main')
    expect(await fs.readFile(path.join(repo, 'a.txt'), 'utf8')).toBe('after\n')
    expect(await git(repo, 'branch', '--list', 'review/*')).toBe('')
    const [accepted] = await listReviews(repo)
    expect(accepted).toMatchObject({ status: 'accepted', comment: 'pěkné' })
    expect(needsSending(accepted)).toBe(true)
    expect((await sendFeedback(repo)).ok).toBe(true)
    expect(needsSending((await listReviews(repo))[0])).toBe(false)
    expect((await acceptReview(repo, '20261210-100000')).ok).toBe(false)
  })

  it('reject returns to the base branch and drops the change', async () => {
    const repo = await makeRepoWithReview('20261210-110000')
    const res = await rejectReview(repo, '20261210-110000')
    expect(res.ok).toBe(true)
    expect(await git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main')
    expect(await fs.readFile(path.join(repo, 'a.txt'), 'utf8')).toBe('before\n')
    expect(await git(repo, 'branch', '--list', 'review/*')).toBe('')
    expect((await listReviews(repo))[0].status).toBe('rejected')
  })

  it('refuses to act on a dirty working tree and keeps everything', async () => {
    const repo = await makeRepoWithReview('20261210-120000')
    await fs.writeFile(path.join(repo, 'a.txt'), 'user work\n')
    const res = await rejectReview(repo, '20261210-120000')
    expect(res.ok).toBe(false)
    expect(await fs.readFile(path.join(repo, 'a.txt'), 'utf8')).toBe('user work\n')
    expect(await git(repo, 'branch', '--list', 'review/*')).not.toBe('')
  })

  it('serves review images only by safe names', async () => {
    const repo = await makeRepoWithReview('20261210-130000')
    expect(await readReviewImage(repo, '20261210-130000', 'x.after.png')).toBe('data:image/png;base64,AQID')
    expect(await readReviewImage(repo, '..', 'x.after.png')).toBeNull()
    expect(await readReviewImage(repo, '20261210-130000', '../review.json')).toBeNull()
  })
})
