import React, { useRef } from 'react'
import { CommitInfo } from '../../core/types'

interface HistorySidebarProps {
  commits: CommitInfo[]
  selectedShas: string[]
  searchQuery: string
  isLoading: boolean
  hasMore: boolean
  onSearchChange: (q: string) => void
  onSelectCommits: (shas: string[]) => void
  onLoadMore: () => void
}

function formatRelativeDate(iso: string): string {
  const ts = Date.parse(iso)
  if (Number.isNaN(ts)) return iso
  const diffSec = Math.floor((Date.now() - ts) / 1000)
  if (diffSec < 60) return 'právě teď'
  const mins = Math.floor(diffSec / 60)
  if (mins < 60) return `před ${mins}m`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `před ${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 30) return `před ${days}d`
  return new Date(ts).toLocaleDateString('cs-CZ')
}

export const HistorySidebar: React.FC<HistorySidebarProps> = ({
  commits,
  selectedShas,
  searchQuery,
  isLoading,
  hasMore,
  onSearchChange,
  onSelectCommits,
  onLoadMore,
}) => {
  const lastClickedIdxRef = useRef<number | null>(null)

  const handleCommitClick = (e: React.MouseEvent, commit: CommitInfo, idx: number) => {
    if (e.shiftKey && lastClickedIdxRef.current !== null) {
      const start = Math.min(lastClickedIdxRef.current, idx)
      const end = Math.max(lastClickedIdxRef.current, idx)
      const rangeShas = commits.slice(start, end + 1).map((c) => c.sha)
      onSelectCommits(rangeShas)
      return
    }

    if (e.ctrlKey || e.metaKey) {
      const exists = selectedShas.includes(commit.sha)
      const next = exists
        ? selectedShas.filter((s) => s !== commit.sha)
        : [...selectedShas, commit.sha]
      lastClickedIdxRef.current = idx
      onSelectCommits(next.length > 0 ? next : [commit.sha])
      return
    }

    lastClickedIdxRef.current = idx
    onSelectCommits([commit.sha])
  }

  const handleListKeyDown = (e: React.KeyboardEvent) => {
    if (commits.length === 0) return
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const currentIdx =
      selectedShas.length > 0
        ? commits.findIndex((c) => c.sha === selectedShas[0])
        : -1
    const nextIdx =
      e.key === 'ArrowDown'
        ? Math.min(commits.length - 1, currentIdx + 1)
        : Math.max(0, currentIdx - 1)
    lastClickedIdxRef.current = nextIdx
    onSelectCommits([commits[nextIdx].sha])
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="filter-input-box">
        <input
          type="text"
          className="filter-input"
          placeholder="Hledat commity (zpráva, autor, SHA)…"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
        />
      </div>

      <div className="sidebar-scroll-list" tabIndex={0} onKeyDown={handleListKeyDown}>
        {commits.length === 0 && !isLoading ? (
          <div style={{ padding: '18px 12px', color: 'var(--text-secondary-color)', textAlign: 'center' }}>
            Nebyly nalezeny žádné commity.
          </div>
        ) : (
          commits.map((commit, idx) => {
            const isSelected = selectedShas.includes(commit.sha)
            return (
              <div
                key={commit.sha}
                className={`commit-list-item ${isSelected ? 'selected' : ''}`}
                onClick={(e) => handleCommitClick(e, commit, idx)}
                title={`${commit.summary}\n${commit.authorName} · ${commit.sha}`}
              >
                <div className="commit-item-summary">{commit.summary || '(bez zprávy)'}</div>
                <div className="commit-item-meta">
                  <span
                    style={{
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {commit.authorName}
                  </span>
                  <span style={{ flexShrink: 0, fontFamily: 'var(--font-family-monospace)' }}>
                    {commit.shortSha} · {formatRelativeDate(commit.authorDateIso)}
                  </span>
                </div>
                {commit.refs.length > 0 && (
                  <div className="commit-refs-row">
                    {commit.refs.slice(0, 3).map((ref) => (
                      <span key={ref} className="commit-ref-tag">
                        {ref}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )
          })
        )}

        {hasMore && (
          <div style={{ padding: '10px', textAlign: 'center' }}>
            <button
              type="button"
              className="btn-secondary"
              style={{ width: '100%' }}
              disabled={isLoading}
              onClick={onLoadMore}
            >
              {isLoading ? 'Načítám…' : 'Načíst starší commity'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
