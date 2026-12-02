import React, { useEffect, useRef, useState } from 'react'
import {
  ChangedFile,
  DiffLine,
  DiffViewMode,
  IntralineSpan,
  ParsedFileDiff,
} from '../../core/types'
import { CheckIcon, CopyIcon } from './Icons'

interface DiffViewerProps {
  selectedFile: ChangedFile | null
  parsedDiff: ParsedFileDiff | null
  diffMode: DiffViewMode
  hideWhitespace: boolean
  isLoading: boolean
  onChangeDiffMode: (mode: DiffViewMode) => void
  onToggleWhitespace: () => void
  onCopyPath: (filePath: string) => void
}

function renderLineWithIntraline(
  content: string,
  spans: IntralineSpan[] | undefined,
  highlightClass: string,
): React.ReactNode {
  if (!spans || spans.length === 0) {
    return content || ' '
  }
  const parts: React.ReactNode[] = []
  let cursor = 0
  for (let i = 0; i < spans.length; i++) {
    const span = spans[i]
    if (span.start > cursor) {
      parts.push(<span key={`p-${i}`}>{content.slice(cursor, span.start)}</span>)
    }
    parts.push(
      <span key={`h-${i}`} className={highlightClass}>
        {content.slice(span.start, span.end)}
      </span>,
    )
    cursor = span.end
  }
  if (cursor < content.length) {
    parts.push(<span key="tail">{content.slice(cursor)}</span>)
  }
  return parts
}

function renderSplitHalf(
  line: DiffLine | null,
  side: 'left' | 'right',
): React.ReactNode {
  if (!line) {
    return (
      <>
        <td className="diff-line-num diff-cell-empty" />
        <td
          className={`diff-line-code diff-cell-empty ${
            side === 'left' ? 'diff-split-divider' : ''
          }`}
        />
      </>
    )
  }

  const lineNumber = side === 'left' ? line.oldLineNumber : line.newLineNumber
  const prefix = line.type === 'add' ? '+' : line.type === 'delete' ? '-' : ' '
  const highlightCls =
    line.type === 'add' ? 'diff-intraline-add' : 'diff-intraline-delete'

  return (
    <>
      <td
        className="diff-line-num"
        style={
          line.type === 'add'
            ? {
                background: 'var(--diff-add-gutter-background-color)',
                borderRightColor: 'var(--diff-add-gutter-color)',
              }
            : line.type === 'delete'
              ? {
                  background: 'var(--diff-delete-gutter-background-color)',
                  borderRightColor: 'var(--diff-delete-gutter-color)',
                }
              : undefined
        }
      >
        {lineNumber ?? ''}
      </td>
      <td
        className={`diff-line-code ${side === 'left' ? 'diff-split-divider' : ''}`}
        style={
          line.type === 'add'
            ? {
                background: 'var(--diff-add-background-color)',
                color: 'var(--diff-add-text-color)',
              }
            : line.type === 'delete'
              ? {
                  background: 'var(--diff-delete-background-color)',
                  color: 'var(--diff-delete-text-color)',
                }
              : undefined
        }
      >
        <span className="diff-line-prefix">{prefix}</span>
        {renderLineWithIntraline(line.content, line.intraline, highlightCls)}
        {line.noNewline && (
          <span
            title="No newline at end of file"
            style={{
              marginLeft: '6px',
              color: 'var(--color-deleted)',
              fontSize: '10px',
            }}
          >
            ⏎ No newline
          </span>
        )}
      </td>
    </>
  )
}

export const DiffViewer: React.FC<DiffViewerProps> = ({
  selectedFile,
  parsedDiff,
  diffMode,
  hideWhitespace,
  isLoading,
  onChangeDiffMode,
  onToggleWhitespace,
  onCopyPath,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null)
  const [copiedPath, setCopiedPath] = useState(false)

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 })
  }, [selectedFile?.path, diffMode])

  const handleCopyPath = () => {
    if (!selectedFile) return
    onCopyPath(selectedFile.path)
    setCopiedPath(true)
    setTimeout(() => setCopiedPath(false), 1400)
  }

  if (!selectedFile) {
    return (
      <div className="diff-container">
        <div className="empty-state-panel">
          <div className="empty-state-title">No file selected</div>
          <div>Vyberte soubor v levém seznamu pro zobrazení jeho diffu.</div>
        </div>
      </div>
    )
  }

  return (
    <div className="diff-container">
      {/* Sticky hlavička souboru */}
      <div className="header">
        <div className="diff-header-path" title={selectedFile.path}>
          <span className={`file-status-icon file-status-${selectedFile.status}`}>
            {selectedFile.status}
          </span>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {selectedFile.oldPath && selectedFile.oldPath !== selectedFile.path
              ? `${selectedFile.oldPath} → ${selectedFile.path}`
              : selectedFile.path}
          </span>
          <button
            type="button"
            className="icon-copy-btn"
            onClick={handleCopyPath}
            title="Zkopírovat cestu souboru"
          >
            {copiedPath ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
          </button>
          {parsedDiff && !parsedDiff.isBinary && !parsedDiff.isTooLarge && (
            <span
              className="mono-nums"
              style={{
                marginLeft: '4px',
                fontSize: '11px',
                fontWeight: 500,
                display: 'inline-flex',
                gap: '5px',
              }}
            >
              <span className="stat-plus">+{parsedDiff.additions}</span>
              <span className="stat-minus">-{parsedDiff.deletions}</span>
            </span>
          )}
        </div>

        <div className="diff-header-controls">
          <button
            type="button"
            className={`diff-toggle-btn ${hideWhitespace ? 'active' : ''}`}
            onClick={onToggleWhitespace}
            title="Skrýt změny bílých znaků (-w)"
          >
            Hide whitespace
          </button>

          <div className="segmented-mini">
            <button
              type="button"
              className={diffMode === 'unified' ? 'active' : ''}
              onClick={() => onChangeDiffMode('unified')}
            >
              Unified
            </button>
            <button
              type="button"
              className={diffMode === 'split' ? 'active' : ''}
              onClick={() => onChangeDiffMode('split')}
            >
              Split
            </button>
          </div>
        </div>
      </div>

      <div className="diff-scroll-body" ref={scrollRef}>
        {isLoading ? (
          <div className="empty-state-panel">Načítám diff…</div>
        ) : !parsedDiff ? (
          <div className="empty-state-panel">Diff není k dispozici.</div>
        ) : parsedDiff.isBinary ? (
          <div className="empty-state-panel">
            <div className="empty-state-title">Binary file not shown</div>
            <div>Soubor je binární ({selectedFile.path}).</div>
          </div>
        ) : parsedDiff.isTooLarge ? (
          <div className="empty-state-panel">
            <div className="empty-state-title">Diff is too large to display</div>
            <div>
              Velikost diffu přesahuje 2 MB (
              {(parsedDiff.rawByteLength / 1024 / 1024).toFixed(2)} MB).
            </div>
          </div>
        ) : parsedDiff.isEmpty ? (
          <div className="empty-state-panel">
            <div className="empty-state-title">No text changes</div>
            <div>
              {hideWhitespace
                ? 'Žádné rozdíly mimo bílé znaky (zkuste vypnout Hide whitespace).'
                : 'Prázdný soubor nebo změna pouze oprávnění / přejmenování bez změny obsahu.'}
            </div>
          </div>
        ) : diffMode === 'unified' ? (
          <table className="diff-table">
            <colgroup>
              <col style={{ width: 'var(--diff-line-number-column-width)' }} />
              <col style={{ width: 'var(--diff-line-number-column-width)' }} />
              <col />
            </colgroup>
            <tbody>
              {parsedDiff.hunks.map((hunk, hunkIdx) => (
                <React.Fragment key={`h-${hunkIdx}`}>
                  <tr className="diff-row-hunk">
                    <td className="diff-gutter-hunk" colSpan={2}>
                      @@
                    </td>
                    <td className="diff-hunk-content">{hunk.header}</td>
                  </tr>
                  {hunk.lines.map((line, lineIdx) => {
                    const rowClass =
                      line.type === 'add'
                        ? 'diff-row-add'
                        : line.type === 'delete'
                          ? 'diff-row-delete'
                          : ''
                    const prefix =
                      line.type === 'add' ? '+' : line.type === 'delete' ? '-' : ' '
                    const highlightCls =
                      line.type === 'add'
                        ? 'diff-intraline-add'
                        : 'diff-intraline-delete'
                    return (
                      <tr key={`l-${hunkIdx}-${lineIdx}`} className={rowClass}>
                        <td className="diff-line-num">
                          {line.oldLineNumber ?? ''}
                        </td>
                        <td className="diff-line-num">
                          {line.newLineNumber ?? ''}
                        </td>
                        <td className="diff-line-code">
                          <span className="diff-line-prefix">{prefix}</span>
                          {renderLineWithIntraline(
                            line.content,
                            line.intraline,
                            highlightCls,
                          )}
                          {line.noNewline && (
                            <span
                              style={{
                                marginLeft: '6px',
                                color: 'var(--color-deleted)',
                                fontSize: '10px',
                              }}
                            >
                              ⏎ No newline at end of file
                            </span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="side-by-side-table">
            <colgroup>
              <col className="side-by-side-col-num" />
              <col className="side-by-side-col-code" />
              <col className="side-by-side-col-num" />
              <col className="side-by-side-col-code" />
            </colgroup>
            <tbody>
              {parsedDiff.splitRows.map((row, rowIdx) =>
                row.kind === 'hunk' ? (
                  <tr key={`sh-${rowIdx}`} className="diff-row-hunk">
                    <td className="diff-gutter-hunk">@@</td>
                    <td className="diff-hunk-content" colSpan={3}>
                      {row.hunkHeader}
                    </td>
                  </tr>
                ) : (
                  <tr key={`sr-${rowIdx}`}>
                    {renderSplitHalf(row.left, 'left')}
                    {renderSplitHalf(row.right, 'right')}
                  </tr>
                ),
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
