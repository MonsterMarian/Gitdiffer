import fs from 'node:fs/promises'
import path from 'node:path'
import { resolveGitDirs } from './gitRunner'
import { needsSending, ReviewActionResult, ReviewInfo, ShotFeedback } from './types'

// Reviews are written by plugin/skills/review/review.mjs into <git-common-dir>/gitdiffer/reviews/<id>/.
// The app never touches git here: verdicts are only feedback, the AI merges or reworks after "Odeslat AI".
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

// Stores the user's verdicts; items that changed get a fresh timestamp so only they go out with the next send.
export async function saveReviewFeedback(
  repoPath: string,
  id: string,
  comment: string,
  feedback: Record<string, ShotFeedback>,
): Promise<ReviewActionResult> {
  try {
    if (!/^[\w.-]+$/.test(id)) throw new Error('Neplatné id review.')
    const file = path.join(await reviewsDir(repoPath), id, 'review.json')
    const review: ReviewInfo = JSON.parse(await fs.readFile(file, 'utf8'))
    if (review.status !== 'pending') return { ok: false, error: 'Tahle review teď nečeká na hodnocení.' }
    const now = new Date().toISOString()
    const old = review.feedback ?? {}
    const next: Record<string, ShotFeedback> = {}
    let changed = false
    for (const shot of review.shots) {
      const f = feedback[shot.name] ?? { verdict: null, comment: '' }
      const prev = old[shot.name]
      const same = Boolean(prev) && prev.verdict === f.verdict && prev.comment === f.comment
      next[shot.name] = { verdict: f.verdict, comment: f.comment, at: same ? prev.at : now }
      if (!same && (f.verdict || f.comment || prev)) changed = true
    }
    const commentChanged = (review.comment ?? '') !== comment
    if (!changed && !commentChanged) return { ok: true }
    const updated: ReviewInfo = {
      ...review,
      feedback: next,
      comment,
      commentAt: commentChanged ? now : review.commentAt,
      decidedAt: now,
    }
    await fs.writeFile(file, JSON.stringify(updated, null, 2))
    return { ok: true }
  } catch (err) {
    return { ok: false, error: (err as Error).message }
  }
}

// One batch with everything judged since the last send; review.mjs "wait" hands it to the AI.
export async function sendFeedback(repoPath: string): Promise<ReviewActionResult> {
  try {
    const root = await reviewsDir(repoPath)
    const toSend = (await listReviews(repoPath)).filter(needsSending)
    const sentAt = new Date().toISOString()
    const batch = toSend
      .map((r) => {
        const since = r.sentAt ?? ''
        const items = r.shots
          .map((s) => ({ name: s.name, ...(r.feedback?.[s.name] ?? { verdict: null, comment: '' }) }))
          .filter((f) => (f.verdict || f.comment) && (f.at ?? '') > since)
          .map(({ name, verdict, comment }) => ({ name, verdict, comment }))
        const comment = r.comment && (r.commentAt ?? '') > since ? r.comment : ''
        const unjudged = r.shots.filter((s) => !r.feedback?.[s.name]?.verdict).map((s) => s.name)
        return { id: r.id, title: r.title, comment, items, unjudged }
      })
      .filter((r) => r.comment || r.items.length)
    if (batch.length === 0) {
      return { ok: false, error: 'Není co odeslat. Ohodnoť aspoň jeden screenshot nebo napiš komentář.' }
    }
    const dir = path.join(root, '..', 'feedback')
    await fs.mkdir(dir, { recursive: true })
    const name = sentAt.replace(/[-:.]/g, '')
    await fs.writeFile(path.join(dir, `${name}.tmp`), JSON.stringify({ sentAt, reviews: batch }, null, 2))
    await fs.rename(path.join(dir, `${name}.tmp`), path.join(dir, `${name}.json`))
    for (const r of toSend) {
      await fs.writeFile(path.join(root, r.id, 'review.json'), JSON.stringify({ ...r, sentAt }, null, 2))
    }
    return { ok: true, message: 'Odesláno AI.' }
  } catch (err) {
    return { ok: false, error: (err as Error).message }
  }
}
