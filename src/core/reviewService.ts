import fs from 'node:fs/promises'
import path from 'node:path'
import { resolveGitDirs, runGit } from './gitRunner'
import { needsSending, ReviewActionResult, ReviewInfo } from './types'

// Reviews are written by plugin/skills/review/review.mjs into <git-common-dir>/gitdiffer/reviews/<id>/.
async function reviewsDir(repoPath: string): Promise<string> {
  const dirs = await resolveGitDirs(repoPath)
  return path.join(dirs.gitCommonDir, 'gitdiffer', 'reviews')
}

export async function listReviews(repoPath: string): Promise<ReviewInfo[]> {
  const root = await reviewsDir(repoPath)
  let ids: string[]
  try {
    ids = await fs.readdir(root)
  } catch {
    return []
  }
  const reviews: ReviewInfo[] = []
  for (const id of ids) {
    try {
      reviews.push(JSON.parse(await fs.readFile(path.join(root, id, 'review.json'), 'utf8')))
    } catch {
      // half-written or foreign folder
    }
  }
  return reviews.sort((a, b) => b.id.localeCompare(a.id))
}

export async function readReviewImage(repoPath: string, id: string, file: string): Promise<string | null> {
  if (!/^[\w.-]+$/.test(id) || !/^[\w.-]+\.png$/.test(file)) return null
  try {
    const data = await fs.readFile(path.join(await reviewsDir(repoPath), id, file))
    return `data:image/png;base64,${data.toString('base64')}`
  } catch {
    return null
  }
}

async function load(repoPath: string, id: string): Promise<{ review: ReviewInfo; file: string }> {
  if (!/^[\w.-]+$/.test(id)) throw new Error('Neplatné id review.')
  const file = path.join(await reviewsDir(repoPath), id, 'review.json')
  return { review: JSON.parse(await fs.readFile(file, 'utf8')), file }
}

async function git(repoPath: string, args: string[]): Promise<string> {
  const res = await runGit(repoPath, args)
  if (res.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${res.stderr.trim()}`)
  return res.stdout.trim()
}

async function leaveReviewBranch(repoPath: string, review: ReviewInfo): Promise<void> {
  if ((await git(repoPath, ['status', '--porcelain'])) !== '') {
    throw new Error('V pracovním adresáři jsou necommitnuté změny. Commitni je nebo zahoď a zkus to znovu.')
  }
  const current = await git(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD'])
  if (current !== review.baseBranch) await git(repoPath, ['switch', review.baseBranch])
}

async function save(file: string, review: ReviewInfo, changes: Partial<ReviewInfo>): Promise<void> {
  await fs.writeFile(file, JSON.stringify({ ...review, ...changes }, null, 2))
}

// Comment is optional; the AI only learns about decisions when the user presses "Odeslat AI" (sendFeedback).
export async function acceptReview(repoPath: string, id: string, comment = ''): Promise<ReviewActionResult> {
  try {
    const { review, file } = await load(repoPath, id)
    if (review.status !== 'pending') return { ok: false, error: 'Tahle review nečeká na rozhodnutí.' }
    await leaveReviewBranch(repoPath, review)
    const ff = await runGit(repoPath, ['merge', '--ff-only', review.branch])
    if (ff.exitCode !== 0) {
      const merge = await runGit(repoPath, ['merge', '--no-edit', review.branch])
      if (merge.exitCode !== 0) {
        await runGit(repoPath, ['merge', '--abort'])
        return { ok: false, error: `Sloučení do ${review.baseBranch} má konflikt, nic jsem nezměnil.` }
      }
    }
    await git(repoPath, ['branch', '-d', review.branch])
    let message = `Změna sloučena do ${review.baseBranch}.`
    if (review.push) {
      const upstream = await runGit(repoPath, ['rev-parse', '--abbrev-ref', '@{u}'])
      if (upstream.exitCode === 0) {
        const push = await runGit(repoPath, ['push'])
        message += push.exitCode === 0 ? ' Pushnuto.' : ` Push selhal: ${push.stderr.trim()}`
      } else {
        message += ' Větev nemá upstream, nepushuji.'
      }
    }
    await save(file, review, { status: 'accepted', comment, decidedAt: new Date().toISOString() })
    return { ok: true, message }
  } catch (err) {
    return { ok: false, error: (err as Error).message }
  }
}

export async function rejectReview(repoPath: string, id: string, comment = ''): Promise<ReviewActionResult> {
  try {
    const { review, file } = await load(repoPath, id)
    if (review.status !== 'pending' && review.status !== 'editing') {
      return { ok: false, error: 'Tahle review už je vyřízená.' }
    }
    await leaveReviewBranch(repoPath, review)
    await runGit(repoPath, ['branch', '-D', review.branch])
    await save(file, review, { status: 'rejected', comment, decidedAt: new Date().toISOString() })
    return { ok: true, message: `Změna zahozena, jsi zpět na ${review.baseBranch}.` }
  } catch (err) {
    return { ok: false, error: (err as Error).message }
  }
}

// "Uprav to": keeps the change waiting and asks the AI to revise it on the same branch.
export async function commentReview(repoPath: string, id: string, comment: string): Promise<ReviewActionResult> {
  try {
    const { review, file } = await load(repoPath, id)
    if (review.status !== 'pending') return { ok: false, error: 'Komentář bez rozhodnutí jde jen u čekající změny.' }
    if (!comment.trim()) return { ok: false, error: 'Napiš, co upravit.' }
    await save(file, review, { comment, decidedAt: new Date().toISOString() })
    return { ok: true, message: 'Komentář uložen, AI ho dostane po Odeslat AI.' }
  } catch (err) {
    return { ok: false, error: (err as Error).message }
  }
}

// Writes one feedback batch for everything decided since the last send; review.mjs "wait" hands it to the AI.
export async function sendFeedback(repoPath: string): Promise<ReviewActionResult> {
  try {
    const root = await reviewsDir(repoPath)
    const toSend = (await listReviews(repoPath)).filter(needsSending)
    if (toSend.length === 0) return { ok: false, error: 'Není co odeslat.' }
    const sentAt = new Date().toISOString()
    const items = toSend.map((r) => ({
      id: r.id,
      title: r.title,
      status: r.status,
      comment: r.comment ?? '',
      branch: r.branch,
    }))
    const dir = path.join(root, '..', 'feedback')
    await fs.mkdir(dir, { recursive: true })
    const name = sentAt.replace(/[-:.]/g, '')
    await fs.writeFile(path.join(dir, `${name}.tmp`), JSON.stringify({ sentAt, items }, null, 2))
    await fs.rename(path.join(dir, `${name}.tmp`), path.join(dir, `${name}.json`))
    for (const r of toSend) {
      await save(path.join(root, r.id, 'review.json'), r, { sentAt })
    }
    return { ok: true, message: `Odesláno AI: ${toSend.length}.` }
  } catch (err) {
    return { ok: false, error: (err as Error).message }
  }
}
