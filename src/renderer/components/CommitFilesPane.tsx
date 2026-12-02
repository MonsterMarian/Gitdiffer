import React, { useMemo, useState } from 'react'
import { ChangedFile, CommitInfo, RemoteInfo } from '../../core/types'
import { buildProviderUrls } from '../../core/providerUrls'
import {
  CheckIcon,
  CommitIcon,
  CopyIcon,
  ExternalLinkIcon,
  ProviderIcon,
} from './Icons'

interface CommitFilesPaneProps {
  selectedCommits: CommitInfo[]
  files: ChangedFile[]
  selectedFile: ChangedFile | null
  activeRemote: RemoteInfo | null
  isLoadingFiles: boolean
  onSelectFile: (file: ChangedFile) => void
  onCopySha: (sha: string) => void
  onOpenExternalUrl: (url: string) => void
}

function splitFilePath(filePath: string): { name: string; dir: string } {
  const idx = filePath.lastIndexOf('/')
  if (idx === -1) return { name: filePath, dir: '' }
  return { name: filePath.slice(idx + 1), dir: filePath.slice(0, idx) }
}

export const CommitFilesPane: React.FC<CommitFilesPaneProps> = ({
  selectedCommits,
  files,
  selectedFile,
  activeRemote,
  isLoadingFiles,
  onSelectFile,
  onCopySha,
  onOpenExternalUrl,
}) => {
  const [filter, setFilter] = useState('')
  const [copiedSha, setCopiedSha] = useState<string | null>(null)

  const filteredFiles = useMemo(() => {
    const q = filter.trim().toLowerCase()
    if (!q) return files
    return files.filter(
      (f) =>
        f.path.toLowerCase().includes(q) ||
        (f.oldPath && f.oldPath.toLowerCase().includes(q)),
    )
  }, [files, filter])

  const providerUrls = useMemo(() => buildProviderUrls(activeRemote), [activeRemote])

  const singleCommit = selectedCommits.length === 1 ? selectedCommits[0] : null
  const commitUrl =
    singleCommit && providerUrls ? providerUrls.commitUrl(singleCommit.sha) : null

  const handleCopy = (sha: string) => {
    onCopySha(sha)
    setCopiedSha(sha)
    setTimeout(() => setCopiedSha(null), 1500)
  }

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
    <div className="commit-files-pane">
      {selectedCommits.length === 0 ? (
        <div style={{ padding: '20px 12px', color: 'var(--text-secondary-color)' }}>
          Vyberte commit v historii vlevo.
        </div>
      ) : singleCommit ? (
        <div className="commit-summary-panel">
          <div className="commit-summary-title">
            {singleCommit.summary || '(bez zprávy)'}
          </div>
          {singleCommit.body && (
            <div className="commit-summary-body">{singleCommit.body}</div>
          )}
          <div className="commit-summary-meta">
            <span>{singleCommit.authorName}</span>
            <span>
              {new Date(singleCommit.authorDateIso).toLocaleString('cs-CZ')}
            </span>
          </div>
          <div className="commit-summary-meta">
            <button
              type="button"
              className="sha-pill"
              onClick={() => handleCopy(singleCommit.sha)}
              title="Zkopírovat celé SHA"
            >
              <CommitIcon size={12} />
              {singleCommit.shortSha}
              {copiedSha === singleCommit.sha ? (
                <CheckIcon size={11} />
              ) : (
                <CopyIcon size={11} />
              )}
            </button>
            {commitUrl && activeRemote && (
              <button
                type="button"
                className="sha-pill"
                onClick={() => onOpenExternalUrl(commitUrl)}
                title={`Otevřít commit na ${
                  activeRemote.provider === 'gitlab' ? 'GitLabu' : 'GitHubu'
                }`}
              >
                <ProviderIcon provider={activeRemote.provider} size={11} />
                View on {activeRemote.provider === 'gitlab' ? 'GitLab' : 'GitHub'}
                <ExternalLinkIcon size={10} />
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="commit-summary-panel">
          <div className="commit-summary-title">
            Comparing {selectedCommits.length} commits
          </div>
          <div className="commit-summary-meta">
            <span>
              {selectedCommits[selectedCommits.length - 1]?.shortSha} ..{' '}
              {selectedCommits[0]?.shortSha}
            </span>
            <span>{files.length} changed files</span>
          </div>
        </div>
      )}

      <div className="filter-input-box">
        <input
          type="text"
          className="filter-input"
          placeholder={`Filtrovat soubory (${files.length})…`}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>

      <div className="sidebar-scroll-list" tabIndex={0} onKeyDown={handleListKeyDown}>
        {isLoadingFiles ? (
          <div style={{ padding: '14px', color: 'var(--text-secondary-color)' }}>
            Načítám změněné soubory…
          </div>
        ) : filteredFiles.length === 0 ? (
          <div style={{ padding: '14px', color: 'var(--text-secondary-color)' }}>
            Žádné změněné soubory.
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
    </div>
  )
}
