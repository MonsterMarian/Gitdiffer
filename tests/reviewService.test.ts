import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { runGit } from '../src/core/gitRunner'
import { listReviews, readReviewImage, saveReviewFeedback, sendFeedback } from '../src/core/reviewService'
import { needsSending } from '../src/core/types'

const tempDirs: string[] = []
afterEach(async () => {
  while (tempDirs.length) await fs.rm(tempDirs.pop()!, { recursive: true, force: true })
})

const git = async (cwd: string, ...args: string[]) => (await runGit(cwd, args)).stdout.trim()
const shot = (name: string) => ({ name, before: `${name}.before.png`, after: `${name}.after.png`, changedPercent: 1, box: null, width: 1, height: 1 })

// Same layout review.mjs produces: branch review/<id> + .git/gitdiffer/reviews/<id>/review.json
async function makeRepoWithReview(id: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gd-review-svc-'))
  tempDirs.push(dir)
  await git(dir, 'init', '-b', 'main')
  await git(dir, 'config', 'user.email', 'dev@example.com')
  await git(dir, 'config', 'user.name', 'Dev')
  await fs.writeFile(path.join(dir, 'a.txt'), 'before\n')
  await git(dir, 'add', '.')
  await git(dir, 'commit', '-m', 'init')
  await git(dir, 'branch', `review/${id}`)
  const reviewDir = path.join(dir, '.git', 'gitdiffer', 'reviews', id)
  await fs.mkdir(reviewDir, { recursive: true })
  await fs.writeFile(path.join(reviewDir, 'home.after.png'), Buffer.from([1, 2, 3]))
  await fs.writeFile(
    path.join(reviewDir, 'review.json'),
    JSON.stringify({
      id,
      title: 'AI change',
      status: 'pending',
      baseBranch: 'main',
      baseSha: await git(dir, 'rev-parse', 'HEAD'),
      branch: `review/${id}`,
      push: true,
      createdAt: new Date().toISOString(),
      shots: [shot('home'), shot('settings'), shot('menu')],
    }),
  )
  return dir
}

const feedbackDir = (repo: string) => path.join(repo, '.git', 'gitdiffer', 'feedback')

describe('reviewService', () => {
  it('stores verdicts without touching git and sends only what changed since the last send', async () => {
    const repo = await makeRepoWithReview('20261210-100000')
    const id = '20261210-100000'
    expect((await sendFeedback(repo)).ok).toBe(false)

    await saveReviewFeedback(repo, id, '', {
      home: { verdict: 'accepted', comment: '' },
      settings: { verdict: 'rejected', comment: 'moc křiklavé' },
    })
    expect(needsSending((await listReviews(repo))[0])).toBe(true)
    // nothing in git changed: still on main, review branch still there
    expect(await git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main')
    expect(await git(repo, 'branch', '--list', `review/${id}`)).not.toBe('')

    expect((await sendFeedback(repo)).ok).toBe(true)
    const [first] = await fs.readdir(feedbackDir(repo))
    const batch = JSON.parse(await fs.readFile(path.join(feedbackDir(repo), first), 'utf8'))
    expect(batch.reviews).toEqual([
      {
        id,
        title: 'AI change',
        comment: '',
        items: [
          { name: 'home', verdict: 'accepted', comment: '' },
          { name: 'settings', verdict: 'rejected', comment: 'moc křiklavé' },
        ],
        unjudged: ['menu'],
      },
    ])
    expect(needsSending((await listReviews(repo))[0])).toBe(false)

    // Second round: only the newly judged screenshot and the new overall comment go out.
    await new Promise((r) => setTimeout(r, 5))
    await saveReviewFeedback(repo, id, 'souvisí to s menu', {
      home: { verdict: 'accepted', comment: '' },
      settings: { verdict: 'rejected', comment: 'moc křiklavé' },
      menu: { verdict: 'accepted', comment: '' },
    })
    expect((await sendFeedback(repo)).ok).toBe(true)
    const files = (await fs.readdir(feedbackDir(repo))).sort()
    const second = JSON.parse(await fs.readFile(path.join(feedbackDir(repo), files[1]), 'utf8'))
    expect(second.reviews[0]).toMatchObject({
      comment: 'souvisí to s menu',
      items: [{ name: 'menu', verdict: 'accepted', comment: '' }],
      unjudged: [],
    })
  })

  it('refuses verdicts while the AI is still working on the review', async () => {
    const repo = await makeRepoWithReview('20261210-110000')
    const file = path.join(repo, '.git', 'gitdiffer', 'reviews', '20261210-110000', 'review.json')
    await fs.writeFile(file, JSON.stringify({ ...JSON.parse(await fs.readFile(file, 'utf8')), status: 'editing' }))
    const res = await saveReviewFeedback(repo, '20261210-110000', 'x', {})
    expect(res.ok).toBe(false)
  })

  it('serves review images only by safe names', async () => {
    const repo = await makeRepoWithReview('20261210-130000')
    expect(await readReviewImage(repo, '20261210-130000', 'home.after.png')).toBe('data:image/png;base64,AQID')
    expect(await readReviewImage(repo, '..', 'home.after.png')).toBeNull()
    expect(await readReviewImage(repo, '20261210-130000', '../review.json')).toBeNull()
  })
})
