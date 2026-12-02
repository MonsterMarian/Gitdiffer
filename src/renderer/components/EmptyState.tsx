import React, { useState } from 'react'
import { PlusIcon, RepoIcon } from './Icons'

interface EmptyStateProps {
  onAddRepo: () => void
  onDropRepoPath: (dirPath: string) => void
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  onAddRepo,
  onDropRepoPath,
}) => {
  const [isDragOver, setIsDragOver] = useState(false)

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragOver(false)
    const files = e.dataTransfer?.files
    if (files && files.length > 0) {
      const first = files[0] as File & { path?: string }
      const resolvedPath =
        window.gitDiffer.getPathForDroppedFile(first) || first.path || ''
      if (resolvedPath) {
        onDropRepoPath(resolvedPath)
      }
    }
  }

  return (
    <div
      className="empty-state-panel"
      onDragOver={(e) => {
        e.preventDefault()
        setIsDragOver(true)
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={handleDrop}
    >
      <div className={`empty-drop-card ${isDragOver ? 'drag-over' : ''}`}>
        <RepoIcon size={36} />
        <div className="empty-state-title">Žádný aktivní Git repozitář</div>
        <div style={{ lineHeight: 1.5 }}>
          Přidejte lokální Git repozitář nebo sem přetáhněte složku. GitDiffer
          automaticky rozpozná GitHub / GitLab podle `.git` konfigurace a historie
          pushů.
        </div>
        <button type="button" className="btn-primary" onClick={onAddRepo}>
          <PlusIcon size={14} />
          Add local repository…
        </button>
      </div>
    </div>
  )
}
