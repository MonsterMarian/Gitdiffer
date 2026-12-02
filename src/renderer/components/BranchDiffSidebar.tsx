import React, { useMemo, useState } from 'react'
import {
  BranchDiffMode,
  BranchDiffSummary,
  BranchInfo,
  ChangedFile,
  RemoteInfo,
} from '../../core/types'
import { buildProviderUrls } from '../../core/providerUrls'
import {
  BranchIcon,
  ExternalLinkIcon,
  ProviderIcon,
  SwapIcon,
} from './Icons'

interface BranchDiffSidebarProps {
  branches: BranchInfo[]
  currentBranch: string | null
  defaultBaseBranch: string | null
  baseRef: string
  compareRef: string
  diffMode: BranchDiffMode
  summary: BranchDiffSummary | null
  selectedFile: ChangedFile | null
  activeRemote: RemoteInfo | null
  isLoading: boolean
  onChangeBaseRef: (ref: string) => void
  onChangeCompareRef: (ref: string) => void
  onSwapRefs: () => void
  onChangeDiffMode: (mode: BranchDiffMode) => void
  onSelectFile: (file: ChangedFile) => void
  onSwitchToCompareBranch: (branchName: string) => void
  onOpenExternalUrl: (url: string) => void
}

function splitFilePath(filePath: string): { name: string; dir: string } {
  const idx = filePath.lastIndexOf('/')
  if (idx === -1) return { name: filePath, dir: '' }
  return { name: filePath.slice(idx + 1), dir: filePath.slice(0, idx) }
}

export const BranchDiffSidebar: React.FC<BranchDiffSidebarProps> = ({
  branches,
  currentBranch,
  defaultBaseBranch,
  baseRef,
  compareRef,
  diffMode,
  summary,
  selectedFile,
  activeRemote,
  isLoading,
  onChangeBaseRef,
  onChangeCompareRef,
  onSwapRefs,
  onChangeDiffMode,
  onSelectFile,
  onSwitchToCompareBranch,
  onOpenExternalUrl,
}) => {
  const [fileFilter, setFileFilter] = useState('')

  const branchOptions = useMemo(() => {
    const locals = branches.filter((b) => !b.isRemote)
    const remotes = branches.filter((b) => b.isRemote)
    return { locals, remotes }
  }, [branches])

  const filteredFiles = useMemo(() => {
    const files = summary?.files ?? []
    const q = fileFilter.trim().toLowerCase()
    if (!q) return files
    return files.filter(
      (f) =>
        f.path.toLowerCase().includes(q) ||
        (f.oldPath && f.oldPath.toLowerCase().includes(q)),
    )
  }, [summary, fileFilter])

  const providerUrls = useMemo(() => buildProviderUrls(activeRemote), [activeRemote])

  const canSwitchToCompare = useMemo(() => {
    if (!compareRef || compareRef === currentBranch) return false
    return branches.some((b) => b.name === compareRef)
  }, [compareRef, currentBranch, branches])

  const currentBranchInfo = useMemo(
    () => branches.find((b) => b.name === currentBranch) ?? null,
    [branches, currentBranch],
  )

  const stripRemotePrefix = (ref: string): string => {
    if (!activeRemote) return ref
    const prefix = `${activeRemote.name}/`
    return ref.startsWith(prefix) ? ref.slice(prefix.length) : ref
  }

  const compareWebUrl = useMemo(() => {
    if (!providerUrls || !baseRef || !compareRef) return null
    return providerUrls.compareUrl(
      stripRemotePrefix(baseRef),
      stripRemotePrefix(compareRef),
    )
  }, [providerUrls, activeRemote, baseRef, compareRef])

  const handleListKeyDown = (e: React.KeyboardEvent) => {
    if (filteredFiles.length === 0) return
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const idx = selectedFile
      ? filteredFiles.findIndex((f) => f.path === selectedFile.path)
      : -1
    const nextIdx =
      e.key === 'ArrowDown'
        ? Math.min(filteredFiles.length - 1, idx + 1)
        : Math.max(0, idx - 1)
    onSelectFile(filteredFiles[nextIdx])
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {/* Horní část na místě původního Changes filtru: Base vs Compare */}
      <div className="branch-diff-controls">
        <div className="branch-compare-row">
          <div className="branch-select-wrap">
            <span className="branch-select-label">Base</span>
            <select
              className="gh-select"
              aria-label="Base branch"
              title={baseRef}
              value={baseRef}
              onChange={(e) => onChangeBaseRef(e.target.value)}
            >
              {branchOptions.locals.length > 0 && (
                <optgroup label="Local">
                  {branchOptions.locals.map((b) => (
                    <option key={b.name} value={b.name}>
                      {b.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {branchOptions.remotes.length > 0 && (
                <optgroup label="Remote">
                  {branchOptions.remotes.map((b) => (
                    <option key={b.name} value={b.name}>
                      {b.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>

          <button
            type="button"
            className="swap-btn"
            onClick={onSwapRefs}
            title="Prohodit Base a Compare větev"
          >
            <SwapIcon size={13} />
          </button>

          <div className="branch-select-wrap">
            <span className="branch-select-label">Compare</span>
            <select
              className="gh-select"
              aria-label="Compare branch"
              title={compareRef}
              value={compareRef}
              onChange={(e) => onChangeCompareRef(e.target.value)}
            >
              {branchOptions.locals.length > 0 && (
                <optgroup label="Local">
                  {branchOptions.locals.map((b) => (
                    <option key={b.name} value={b.name}>
                      {b.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {branchOptions.remotes.length > 0 && (
                <optgroup label="Remote">
                  {branchOptions.remotes.map((b) => (
                    <option key={b.name} value={b.name}>
                      {b.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>
        </div>

        <div className="branch-diff-mode-row">
          <div className="segmented-mini" title="Three-dot (...) porovnává od společného předka (merge-base), Two-dot (..) přímo stavy větví">
            <button
              type="button"
              className={diffMode === 'three-dot' ? 'active' : ''}
              onClick={() => onChangeDiffMode('three-dot')}
            >
              ... merge-base
            </button>
            <button
              type="button"
              className={diffMode === 'two-dot' ? 'active' : ''}
              onClick={() => onChangeDiffMode('two-dot')}
            >
              .. direct
            </button>
          </div>
          <span
            className="mono-nums"
            style={{
              fontSize: '10px',
              color: 'var(--text-secondary-color)',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {summary?.mergeBaseSha ? `base ${summary.mergeBaseSha.slice(0, 7)}` : ''}
          </span>
        </div>

        {(defaultBaseBranch || currentBranchInfo?.upstream) && (
          <div className="preset-chips-row">
            {defaultBaseBranch && currentBranch && defaultBaseBranch !== currentBranch && (
              <button
                type="button"
                className={`preset-chip ${
                  baseRef === defaultBaseBranch && compareRef === currentBranch
                    ? 'active'
                    : ''
                }`}
                onClick={() => {
                  onChangeBaseRef(defaultBaseBranch)
                  onChangeCompareRef(currentBranch)
                }}
              >
                vs {defaultBaseBranch}
              </button>
            )}
            {currentBranchInfo?.upstream && currentBranch && (
              <button
                type="button"
                className={`preset-chip ${
                  baseRef === currentBranchInfo.upstream && compareRef === currentBranch
                    ? 'active'
                    : ''
                }`}
                onClick={() => {
                  onChangeBaseRef(currentBranchInfo.upstream!)
                  onChangeCompareRef(currentBranch)
                }}
              >
                vs {currentBranchInfo.upstream}
              </button>
            )}
          </div>
        )}
      </div>

      <div className="filter-input-box">
        <input
          type="text"
          className="filter-input"
          placeholder={`Filtrovat soubory (${summary?.files.length ?? 0})…`}
          value={fileFilter}
          onChange={(e) => setFileFilter(e.target.value)}
        />
      </div>

      {/* Prostřední seznam změněných souborů mezi větvemi */}
      <div
        className="sidebar-scroll-list"
        tabIndex={0}
        onKeyDown={handleListKeyDown}
      >
        {isLoading ? (
          <div style={{ padding: '16px', color: 'var(--text-secondary-color)' }}>
            Načítám diff mezi větvemi…
          </div>
        ) : filteredFiles.length === 0 ? (
          <div style={{ padding: '18px 12px', color: 'var(--text-secondary-color)', textAlign: 'center' }}>
            {baseRef === compareRef
              ? 'Vyberte dvě různé větve pro zobrazení diffu.'
              : 'Mezi vybranými větvemi nejsou žádné rozdíly.'}
          </div>
        ) : (
          filteredFiles.map((file) => {
            const { name, dir } = splitFilePath(file.path)
            const isSelected = selectedFile?.path === file.path
            return (
              <div
                key={`${file.status}:${file.path}`}
                className={`file-list-row ${isSelected ? 'selected' : ''}`}
                onClick={() => onSelectFile(file)}
                title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
              >
                <span className={`file-status-icon file-status-${file.status}`}>
                  {file.status}
                </span>
                <span className="file-path-wrap">
                  <span className="file-name">{name}</span>
                  {dir && <span className="file-dir">{dir}</span>}
                </span>
                <span className="file-stat-mini">
                  {file.isBinary ? (
                    <span>bin</span>
                  ) : (
                    <>
                      {(file.additions ?? 0) > 0 && (
                        <span className="stat-plus">+{file.additions}</span>
                      )}
                      {(file.deletions ?? 0) > 0 && (
                        <span className="stat-minus">-{file.deletions}</span>
                      )}
                    </>
                  )}
                </span>
              </div>
            )
          })
        )}
      </div>

      {/* Dolní panel na místě původního Commit boxu */}
      <div className="branch-diff-summary-box">
        <div className="summary-stats-row">
          <span>
            <strong>{summary?.commits.length ?? 0}</strong>{' '}
            {summary?.commits.length === 1 ? 'commit' : 'commits'} ·{' '}
            <strong>{summary?.files.length ?? 0}</strong>{' '}
            {summary?.files.length === 1 ? 'file' : 'files'}
          </span>
          <span style={{ fontFamily: 'var(--font-family-monospace)' }}>
            <span className="stat-plus">+{summary?.totalAdditions ?? 0}</span>{' '}
            <span className="stat-minus">-{summary?.totalDeletions ?? 0}</span>
          </span>
        </div>

        <div className="summary-actions-row">
          {canSwitchToCompare && (
            <button
              type="button"
              className="btn-primary"
              onClick={() => onSwitchToCompareBranch(compareRef)}
            >
              <BranchIcon size={13} />
              Switch to {compareRef}
            </button>
          )}
          {compareWebUrl && activeRemote && (
            <button
              type="button"
              className="btn-secondary"
              onClick={() => onOpenExternalUrl(compareWebUrl)}
            >
              <ProviderIcon provider={activeRemote.provider} size={13} />
              Open Compare on{' '}
              {activeRemote.provider === 'gitlab' ? 'GitLab' : 'GitHub'}
              <ExternalLinkIcon size={11} />
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
