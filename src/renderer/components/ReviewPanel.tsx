import React, { useEffect, useState } from 'react'
import { needsSending, ReviewInfo, ReviewShot } from '../../core/types'

const STATUS_LABEL: Record<ReviewInfo['status'], string> = {
  editing: 'AI pracuje',
  pending: 'Čeká na tebe',
  accepted: 'Přijato',
  rejected: 'Odmítnuto',
}

interface ReviewSidebarProps {
  reviews: ReviewInfo[]
  selectedId: string | null
  busy: boolean
  onSelect: (id: string) => void
  onSend: () => void
}

export const ReviewSidebar: React.FC<ReviewSidebarProps> = ({ reviews, selectedId, busy, onSelect, onSend }) => {
  const unsent = reviews.filter(needsSending).length
  return (
  <div className="review-list">
    {reviews.length > 0 && (
      <div className="review-send">
        <button type="button" className="btn-primary" disabled={busy || unsent === 0} onClick={onSend}>
          Odeslat AI ({unsent})
        </button>
        <span>pošle jen to, co jsi od minula posoudil</span>
      </div>
    )}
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
          {needsSending(r) && <span className="review-unsent-dot" title="Ještě neodesláno AI" />}
          {r.title}
        </span>
        <span className={`review-status review-status-${r.status}`}>{STATUS_LABEL[r.status]}</span>
        <span className="review-list-meta">
          {new Date(r.createdAt).toLocaleString('cs-CZ')} · {r.baseBranch}
        </span>
      </button>
    ))}
  </div>
  )
}

const ShotImage: React.FC<{ src: string | null | undefined; shot: ReviewShot; label: string }> = ({ src, shot, label }) => (
  <figure className="review-shot-figure">
    <figcaption>{label}</figcaption>
    <div className="review-shot-frame">
      {src ? <img src={src} alt={`${shot.name} – ${label}`} /> : <div className="review-shot-missing">{src === undefined ? 'načítám…' : 'obrázek chybí'}</div>}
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

interface ReviewPaneProps {
  repoPath: string
  review: ReviewInfo | null
  busy: boolean
  onAccept: (review: ReviewInfo, comment: string) => void
  onReject: (review: ReviewInfo, comment: string) => void
  onComment: (review: ReviewInfo, comment: string) => void
  onShowCode: (review: ReviewInfo) => void
}

export const ReviewPane: React.FC<ReviewPaneProps> = ({ repoPath, review, busy, onAccept, onReject, onComment, onShowCode }) => {
  const [images, setImages] = useState<Record<string, string | null>>({})
  const [comment, setComment] = useState('')

  useEffect(() => {
    setComment(review?.comment ?? '')
  }, [review?.id, review?.comment])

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
  }, [repoPath, review])

  if (!review) {
    return <div className="review-pane review-pane-empty">Vyber změnu vlevo.</div>
  }

  const open = review.status === 'pending' || review.status === 'editing'
  return (
    <div className="review-pane">
      <div className="review-header">
        <div>
          <div className="review-title">{review.title}</div>
          <div className="review-subtitle">
            {review.branch} → {review.baseBranch}
            {review.push ? ' · po přijetí push' : ' · bez pushe'}
          </div>
        </div>
        <div className="review-actions">
          {review.status === 'pending' && (
            <button type="button" className="btn-secondary" onClick={() => onShowCode(review)}>
              Kód
            </button>
          )}
          {review.status === 'pending' && (
            <button
              type="button"
              className="btn-secondary"
              disabled={busy || !comment.trim()}
              title="Nech změnu čekat a pošli AI, co upravit"
              onClick={() => onComment(review, comment)}
            >
              Jen komentář
            </button>
          )}
          {open && (
            <button type="button" className="btn-secondary review-reject" disabled={busy} onClick={() => onReject(review, comment)}>
              Odmítnout
            </button>
          )}
          {review.status === 'pending' && (
            <button type="button" className="btn-primary" disabled={busy} onClick={() => onAccept(review, comment)}>
              Přijmout
            </button>
          )}
          {!open && <span className={`review-status review-status-${review.status}`}>{STATUS_LABEL[review.status]}</span>}
        </div>
      </div>

      {open ? (
        <textarea
          className="review-comment"
          placeholder="Komentář pro AI (nepovinný): co se ti líbí nebo nelíbí…"
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          rows={2}
        />
      ) : (
        review.comment && <div className="review-comment-saved">„{review.comment}“</div>
      )}
      {review.decidedAt && (
        <div className="review-sent-state">
          {needsSending(review) ? 'Čeká na Odeslat AI' : 'Odesláno AI'}
        </div>
      )}

      {review.status === 'editing' && (
        <div className="review-empty">AI změnu ještě dělá, screenshoty se objeví po dokončení.</div>
      )}

      {review.shots.map((shot) => (
        <section key={shot.name} className="review-shot">
          <div className="review-shot-head">
            <strong>{shot.name}</strong>
            <span className={shot.box ? '' : 'review-warning'}>
              {shot.box ? `změněno ${shot.changedPercent} % obrazovky` : 'změna není na screenshotu vidět'}
            </span>
            {shot.note && <span className={shot.note.startsWith('CHYBA') ? 'review-warning' : ''}>{shot.note}</span>}
          </div>
          <div className="review-shot-pair">
            <ShotImage src={images[shot.before]} shot={shot} label="Před" />
            <ShotImage src={images[shot.after]} shot={shot} label="Po" />
          </div>
        </section>
      ))}
    </div>
  )
}
