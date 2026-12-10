import React, { useEffect, useState } from 'react'
import { needsSending, ReviewInfo, ReviewShot, ShotFeedback } from '../../core/types'

const STATUS_LABEL: Record<ReviewInfo['status'], string> = {
  editing: 'AI pracuje',
  pending: 'Čeká na tebe',
  accepted: 'Sloučeno',
  rejected: 'Zahozeno',
}

interface ReviewSidebarProps {
  reviews: ReviewInfo[]
  selectedId: string | null
  onSelect: (id: string) => void
}

export const ReviewSidebar: React.FC<ReviewSidebarProps> = ({ reviews, selectedId, onSelect }) => (
  <div className="review-list">
    {reviews.length === 0 && (
      <div className="review-empty">
        Zatím žádné AI změny. Vzniknou, když v Claude Code použiješ <code>/gitdiffer:review</code>.
      </div>
    )}
    {reviews.map((r) => (
      <button
        key={r.id}
        type="button"
        className={`review-list-row ${r.id === selectedId ? 'selected' : ''}`}
        onClick={() => onSelect(r.id)}
      >
        <span className="review-list-title">
          {needsSending(r) && <span className="review-unsent-dot" title="Hodnocení ještě není odeslané AI" />}
          {r.title}
        </span>
        <span className={`review-status review-status-${r.status}`}>{STATUS_LABEL[r.status]}</span>
        <span className="review-list-meta">
          {new Date(r.createdAt).toLocaleString('cs-CZ')} · {r.shots.length} screenshotů · {r.baseBranch}
        </span>
      </button>
    ))}
  </div>
)

const ShotImage: React.FC<{ src: string | null | undefined; shot: ReviewShot; label: string }> = ({ src, shot, label }) => (
  <figure className="review-shot-figure">
    <figcaption>{label}</figcaption>
    <div className="review-shot-frame">
      {src ? (
        <img src={src} alt={`${shot.name} – ${label}`} />
      ) : (
        <div className="review-shot-missing">{src === undefined ? 'načítám…' : 'obrázek chybí'}</div>
      )}
      {src && shot.box && (
        <div
          className="review-shot-box"
          style={{
            left: `${(shot.box.x / shot.width) * 100}%`,
            top: `${(shot.box.y / shot.height) * 100}%`,
            width: `${(shot.box.w / shot.width) * 100}%`,
            height: `${(shot.box.h / shot.height) * 100}%`,
          }}
        />
      )}
    </div>
  </figure>
)

type Feedback = Record<string, ShotFeedback>

interface ReviewPaneProps {
  repoPath: string
  review: ReviewInfo | null
  busy: boolean
  onSave: (review: ReviewInfo, comment: string, feedback: Feedback) => void
  onSend: (review: ReviewInfo, comment: string, feedback: Feedback) => void
  onShowCode: (review: ReviewInfo) => void
}

export const ReviewPane: React.FC<ReviewPaneProps> = ({ repoPath, review, busy, onSave, onSend, onShowCode }) => {
  const [images, setImages] = useState<Record<string, string | null>>({})
  const [comment, setComment] = useState('')
  const [feedback, setFeedback] = useState<Feedback>({})

  // Reset drafts only when another review or a new round of screenshots arrives, never while typing.
  useEffect(() => {
    setComment(review?.comment ?? '')
    setFeedback(review?.feedback ?? {})
  }, [review?.id, review?.finishedAt])

  useEffect(() => {
    setImages({})
    if (!review) return
    let cancelled = false
    ;(async () => {
      const files = review.shots.flatMap((s) => [s.before, s.after])
      const loaded = await Promise.all(files.map((f) => window.gitDiffer.getReviewImage(repoPath, review.id, f)))
      if (!cancelled) setImages(Object.fromEntries(files.map((f, i) => [f, loaded[i]])))
    })()
    return () => {
      cancelled = true
    }
  }, [repoPath, review?.id, review?.finishedAt])

  if (!review) {
    return <div className="review-pane review-pane-empty">Vyber změnu vlevo.</div>
  }

  const editable = review.status === 'pending'
  const shotFeedback = (name: string): ShotFeedback => feedback[name] ?? { verdict: null, comment: '' }
  const setShot = (name: string, patch: Partial<ShotFeedback>, save: boolean) => {
    const next = { ...feedback, [name]: { ...shotFeedback(name), ...patch } }
    setFeedback(next)
    if (save) onSave(review, comment, next)
  }

  return (
    <div className="review-pane">
      <div className="review-header">
        <div>
          <div className="review-title">{review.title}</div>
          <div className="review-subtitle">
            {review.branch} → {review.baseBranch}
          </div>
        </div>
        <div className="review-actions">
          {editable && (
            <button type="button" className="btn-secondary" onClick={() => onShowCode(review)}>
              Kód
            </button>
          )}
          {editable ? (
            <button type="button" className="btn-primary" disabled={busy} onClick={() => onSend(review, comment, feedback)}>
              Odeslat AI
            </button>
          ) : (
            <span className={`review-status review-status-${review.status}`}>{STATUS_LABEL[review.status]}</span>
          )}
        </div>
      </div>

      {editable && (
        <>
          <textarea
            className="review-comment"
            placeholder="Komentář k celé změně (nepovinný)…"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            onBlur={() => onSave(review, comment, feedback)}
            rows={2}
          />
          <div className="review-sent-state">
            Hodnocení se jen ukládá. AI ho dostane najednou po <strong>Odeslat AI</strong>
            {needsSending(review) ? ' (máš neodeslané hodnocení).' : review.sentAt ? ' (vše odesláno).' : '.'}
          </div>
        </>
      )}
      {review.status === 'editing' && (
        <div className="review-empty">AI na změně pracuje, nové screenshoty se objeví po dokončení.</div>
      )}

      {review.shots.map((shot) => {
        const f = shotFeedback(shot.name)
        return (
          <section key={shot.name} className={`review-shot review-shot-${f.verdict ?? 'open'}`}>
            <div className="review-shot-head">
              <strong>{shot.name}</strong>
              <span className={shot.box ? '' : 'review-warning'}>
                {shot.box ? `změněno ${shot.changedPercent} % obrazovky` : 'změna není na screenshotu vidět'}
              </span>
              {shot.note && <span className={shot.note.startsWith('CHYBA') ? 'review-warning' : ''}>{shot.note}</span>}
              {editable && (
                <span className="review-verdict">
                  <button
                    type="button"
                    className={`btn-secondary review-verdict-accept ${f.verdict === 'accepted' ? 'active' : ''}`}
                    onClick={() => setShot(shot.name, { verdict: f.verdict === 'accepted' ? null : 'accepted' }, true)}
                  >
                    Přijmout
                  </button>
                  <button
                    type="button"
                    className={`btn-secondary review-verdict-reject ${f.verdict === 'rejected' ? 'active' : ''}`}
                    onClick={() => setShot(shot.name, { verdict: f.verdict === 'rejected' ? null : 'rejected' }, true)}
                  >
                    Odmítnout
                  </button>
                </span>
              )}
            </div>
            {editable && (
              <input
                className="review-comment review-shot-comment"
                placeholder="Komentář k tomuhle screenshotu…"
                value={f.comment}
                onChange={(e) => setShot(shot.name, { comment: e.target.value }, false)}
                onBlur={() => onSave(review, comment, feedback)}
              />
            )}
            <div className="review-shot-pair">
              <ShotImage src={images[shot.before]} shot={shot} label="Před" />
              <ShotImage src={images[shot.after]} shot={shot} label="Po" />
            </div>
          </section>
        )
      })}
    </div>
  )
}
