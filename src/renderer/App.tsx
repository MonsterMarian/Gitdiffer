import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AppPreferences,
  BranchDiffMode,
  BranchDiffSummary,
  BranchInfo,
  ChangedFile,
  CommitInfo,
  ParsedFileDiff,
  RepoState,
  RepositoryEntry,
  ReviewInfo,
  ShotFeedback,
} from '../core/types'
import { buildProviderUrls } from '../core/providerUrls'
import { Toolbar } from './components/Toolbar'
import { BranchDiffSidebar } from './components/BranchDiffSidebar'
import { HistorySidebar } from './components/HistorySidebar'
import { CommitFilesPane } from './components/CommitFilesPane'
import { DiffViewer } from './components/DiffViewer'
import { EmptyState } from './components/EmptyState'
import { ReviewPane, ReviewSidebar } from './components/ReviewPanel'

type ActiveTab = 'branch-diff' | 'history' | 'review'

export const App: React.FC = () => {
  const [repositories, setRepositories] = useState<RepositoryEntry[]>([])
  const [activeRepoId, setActiveRepoId] = useState<string | null>(null)
  const [repoState, setRepoState] = useState<RepoState | null>(null)
  const [preferences, setPreferences] = useState<AppPreferences>({
    theme: 'dark',
    diffMode: 'unified',
    hideWhitespace: false,
    sidebarWidth: 260,
  })
  const [activeTab, setActiveTab] = useState<ActiveTab>('branch-diff')
  const [banner, setBanner] = useState<{
    kind: 'error' | 'warning' | 'info'
    text: string
  } | null>(null)
  const [isFetching, setIsFetching] = useState(false)

  // Branch Diff state
  const [baseRef, setBaseRef] = useState('')
  const [compareRef, setCompareRef] = useState('')
  const [branchDiffMode, setBranchDiffMode] = useState<BranchDiffMode>('three-dot')
  const [branchSummary, setBranchSummary] = useState<BranchDiffSummary | null>(null)
  const [isLoadingBranchDiff, setIsLoadingBranchDiff] = useState(false)
  const [selectedBranchFile, setSelectedBranchFile] = useState<ChangedFile | null>(null)

  // History state
  const [commits, setCommits] = useState<CommitInfo[]>([])
  const [commitSearch, setCommitSearch] = useState('')
  const [hasMoreCommits, setHasMoreCommits] = useState(false)
  const [isLoadingCommits, setIsLoadingCommits] = useState(false)
  const [selectedShas, setSelectedShas] = useState<string[]>([])
  const [commitFiles, setCommitFiles] = useState<ChangedFile[]>([])
  const [isLoadingCommitFiles, setIsLoadingCommitFiles] = useState(false)
  const [selectedCommitFile, setSelectedCommitFile] = useState<ChangedFile | null>(null)

  // Review state (AI changes with before/after screenshots)
  const [reviews, setReviews] = useState<ReviewInfo[]>([])
  const [selectedReviewId, setSelectedReviewId] = useState<string | null>(null)
  const [isReviewBusy, setIsReviewBusy] = useState(false)

  // Active diff state
  const [parsedDiff, setParsedDiff] = useState<ParsedFileDiff | null>(null)
  const [isLoadingDiff, setIsLoadingDiff] = useState(false)

  const screenshotNotifiedRef = useRef(false)
  const screenshotModeRef = useRef(false)

  const activeRepo = useMemo(
    () =>
      repositories.find((r) => r.id === activeRepoId) ?? repositories[0] ?? null,
    [repositories, activeRepoId],
  )

  const activeRemote = useMemo(() => {
    if (!repoState) return null
    if (repoState.activeRemoteName) {
      const found = repoState.remotes.find((r) => r.name === repoState.activeRemoteName)
      if (found) return found
    }
    return repoState.pushTarget?.remote ?? repoState.remotes[0] ?? null
  }, [repoState])

  // Apply theme class to body
  useEffect(() => {
    document.body.classList.toggle('theme-dark', preferences.theme === 'dark')
  }, [preferences.theme])

  const loadRepoData = useCallback(
    async (repo: RepositoryEntry, opts?: { preserveRefs?: boolean }) => {
      const state = await window.gitDiffer.getRepoState(repo.path, repo.id)
      if (!state) {
        setRepoState(null)
        setBanner({
          kind: 'error',
          text: `Repozitář na cestě "${repo.path}" již není dostupný nebo není platným git repozitářem.`,
        })
        if (screenshotModeRef.current && !screenshotNotifiedRef.current) {
          screenshotNotifiedRef.current = true
          void window.gitDiffer.notifyReadyForScreenshot()
        }
        return
      }

      setRepoState(state)

      // Update repository cache in state list
      const updatedRemote =
        state.remotes.find((r) => r.name === state.activeRemoteName) ??
        state.pushTarget?.remote
      setRepositories((prev) =>
        prev.map((r) =>
          r.id === repo.id
            ? {
                ...r,
                provider: updatedRemote?.provider ?? 'unknown',
                slug: updatedRemote?.slug ?? null,
                remoteName: state.activeRemoteName,
              }
            : r,
        ),
      )

      const current = state.currentBranch ?? state.branches[0]?.name ?? ''
      const defaultBase =
        state.defaultBaseBranch && state.defaultBaseBranch !== current
          ? state.defaultBaseBranch
          : state.branches.find((b) => b.name !== current)?.name ?? current

      const branchSet = new Set(state.branches.map((b) => b.name))
      setBaseRef((prev) =>
        opts?.preserveRefs && prev && branchSet.has(prev) ? prev : defaultBase,
      )
      setCompareRef((prev) =>
        opts?.preserveRefs && prev && branchSet.has(prev) ? prev : current,
      )
    },
    [],
  )

  // Bootstrap on mount
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const boot = await window.gitDiffer.bootstrap()
      if (cancelled) return
      screenshotModeRef.current = boot.screenshotMode
      setRepositories(boot.repositories)
      setActiveRepoId(boot.activeRepoId)
      setPreferences(boot.preferences)
      setActiveTab(boot.initialTab)

      const firstRepo =
        boot.repositories.find((r) => r.id === boot.activeRepoId) ??
        boot.repositories[0]
      if (firstRepo) {
        await loadRepoData(firstRepo)
      } else if (boot.screenshotMode && !screenshotNotifiedRef.current) {
        screenshotNotifiedRef.current = true
        void window.gitDiffer.notifyReadyForScreenshot()
      }
    })()
    return () => {
      cancelled = true
    }
  }, [loadRepoData])

  // Load Branch Diff Summary whenever refs or mode change
  useEffect(() => {
    if (!repoState || !baseRef || !compareRef) {
      setBranchSummary(null)
      setSelectedBranchFile(null)
      return
    }
    let cancelled = false
    setIsLoadingBranchDiff(true)
    ;(async () => {
      try {
        const summary = await window.gitDiffer.getBranchDiffSummary(
          repoState.repoPath,
          baseRef,
          compareRef,
          branchDiffMode,
        )
        if (cancelled) return
        setBranchSummary(summary)
        setSelectedBranchFile((prev) => {
          if (prev) {
            const match = summary.files.find((f) => f.path === prev.path)
            if (match) {
              if (
                match.status === prev.status &&
                match.oldPath === prev.oldPath &&
                match.additions === prev.additions &&
                match.deletions === prev.deletions
              ) {
                return prev
              }
              return match
            }
          }
          return summary.files[0] ?? null
        })
        if (
          summary.files.length === 0 &&
          activeTab === 'branch-diff' &&
          screenshotModeRef.current &&
          !screenshotNotifiedRef.current
        ) {
          screenshotNotifiedRef.current = true
          void window.gitDiffer.notifyReadyForScreenshot()
        }
      } finally {
        if (!cancelled) setIsLoadingBranchDiff(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [repoState, baseRef, compareRef, branchDiffMode])

  // Reload History commits when repo or search changes
  useEffect(() => {
    if (!repoState) return
    let cancelled = false
    const run = async () => {
      setIsLoadingCommits(true)
      try {
        const list = await window.gitDiffer.getCommits(repoState.repoPath, {
          ref: 'HEAD',
          limit: 60,
          skip: 0,
          search: commitSearch,
        })
        if (cancelled) return
        setCommits(list)
        setHasMoreCommits(list.length === 60)
        setSelectedShas((prev) => {
          const valid = prev.filter((s) => list.some((c) => c.sha === s))
          const next = valid.length > 0 ? valid : list.length > 0 ? [list[0].sha] : []
          if (prev.length === next.length && prev.every((s, i) => s === next[i])) {
            return prev
          }
          return next
        })
      } finally {
        if (!cancelled) setIsLoadingCommits(false)
      }
    }
    const delay = commitSearch ? 180 : 0
    const timer = setTimeout(() => {
      void run()
    }, delay)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [repoState, commitSearch])

  // Reload reviews on every repo refresh (the .git watcher also covers .git/gitdiffer)
  useEffect(() => {
    if (!repoState) {
      setReviews([])
      return
    }
    let cancelled = false
    ;(async () => {
      const list = await window.gitDiffer.listReviews(repoState.repoPath)
      if (cancelled) return
      setReviews(list)
      setSelectedReviewId((prev) =>
        prev && list.some((r) => r.id === prev)
          ? prev
          : (list.find((r) => r.status === 'pending' || r.status === 'editing') ?? list[0])?.id ?? null,
      )
    })()
    return () => {
      cancelled = true
    }
  }, [repoState])

  // Load Commit Files when selectedShas change
  useEffect(() => {
    if (!repoState || selectedShas.length === 0) {
      setCommitFiles([])
      setSelectedCommitFile(null)
      return
    }
    let cancelled = false
    setIsLoadingCommitFiles(true)
    ;(async () => {
      try {
        const files = await window.gitDiffer.getCommitFiles(
          repoState.repoPath,
          selectedShas,
        )
        if (cancelled) return
        setCommitFiles(files)
        setSelectedCommitFile((prev) => {
          if (prev) {
            const match = files.find((f) => f.path === prev.path)
            if (match) {
              if (
                match.status === prev.status &&
                match.oldPath === prev.oldPath &&
                match.additions === prev.additions &&
                match.deletions === prev.deletions
              ) {
                return prev
              }
              return match
            }
          }
          return files[0] ?? null
        })
      } finally {
        if (!cancelled) setIsLoadingCommitFiles(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [repoState, selectedShas])

  // Load File Diff for Branch Diff tab
  useEffect(() => {
    if (activeTab !== 'branch-diff') return
    if (!repoState || !selectedBranchFile || !baseRef || !compareRef) {
      setParsedDiff(null)
      return
    }

    let cancelled = false
    setIsLoadingDiff(true)
    ;(async () => {
      try {
        const diff = await window.gitDiffer.getBranchFileDiff(
          repoState.repoPath,
          baseRef,
          compareRef,
          branchDiffMode,
          selectedBranchFile.path,
          selectedBranchFile.status,
          selectedBranchFile.oldPath,
          preferences.hideWhitespace,
        )
        if (!cancelled) {
          setParsedDiff(diff)
          setIsLoadingDiff(false)
          if (screenshotModeRef.current && !screenshotNotifiedRef.current) {
            screenshotNotifiedRef.current = true
            void window.gitDiffer.notifyReadyForScreenshot()
          }
        }
      } catch {
        if (!cancelled) setIsLoadingDiff(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [
    activeTab,
    repoState,
    baseRef,
    compareRef,
    branchDiffMode,
    selectedBranchFile,
    preferences.hideWhitespace,
  ])

  // Load File Diff for History tab
  useEffect(() => {
    if (activeTab !== 'history') return
    if (!repoState || !selectedCommitFile || selectedShas.length === 0) {
      setParsedDiff(null)
      return
    }

    let cancelled = false
    setIsLoadingDiff(true)
    ;(async () => {
      try {
        const diff = await window.gitDiffer.getCommitFileDiff(
          repoState.repoPath,
          selectedShas,
          selectedCommitFile.path,
          selectedCommitFile.status,
          selectedCommitFile.oldPath,
          preferences.hideWhitespace,
        )
        if (!cancelled) {
          setParsedDiff(diff)
          setIsLoadingDiff(false)
          if (screenshotModeRef.current && !screenshotNotifiedRef.current) {
            screenshotNotifiedRef.current = true
            void window.gitDiffer.notifyReadyForScreenshot()
          }
        }
      } catch {
        if (!cancelled) setIsLoadingDiff(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [
    activeTab,
    repoState,
    selectedShas,
    selectedCommitFile,
    preferences.hideWhitespace,
  ])

  // Handlers
  const handleAddRepo = useCallback(async () => {
    const res = await window.gitDiffer.addRepositoryViaDialog()
    if (res.error) {
      setBanner({ kind: 'error', text: res.error })
      return
    }
    setBanner(null)
    setRepositories(res.repositories)
    setActiveRepoId(res.activeRepoId)
    const next = res.repositories.find((r) => r.id === res.activeRepoId)
    if (next) await loadRepoData(next)
  }, [loadRepoData])

  const handleAddRepoByPath = useCallback(
    async (dirPath: string) => {
      const res = await window.gitDiffer.addRepositoryByPath(dirPath)
      if (res.error) {
        setBanner({ kind: 'error', text: res.error })
        return
      }
      setBanner(null)
      setRepositories(res.repositories)
      setActiveRepoId(res.activeRepoId)
      const next = res.repositories.find((r) => r.id === res.activeRepoId)
      if (next) await loadRepoData(next)
    },
    [loadRepoData],
  )

  const handleSelectRepo = useCallback(
    async (repoId: string) => {
      setActiveRepoId(repoId)
      const repo = repositories.find((r) => r.id === repoId)
      if (repo) {
        await window.gitDiffer.setActiveRepository(repoId)
        await loadRepoData(repo)
      }
    },
    [repositories, loadRepoData],
  )

  const handleRemoveRepo = useCallback(
    async (repoId: string) => {
      const res = await window.gitDiffer.removeRepository(repoId)
      setRepositories(res.repositories)
      setActiveRepoId(res.activeRepoId)
      const next = res.repositories.find((r) => r.id === res.activeRepoId)
      if (next) {
        await loadRepoData(next)
      } else {
        setRepoState(null)
      }
    },
    [loadRepoData],
  )

  const handleSwitchBranch = useCallback(
    async (branch: BranchInfo) => {
      if (!activeRepo) return
      const res = await window.gitDiffer.switchBranch(activeRepo.path, {
        name: branch.name,
        isRemote: branch.isRemote,
        remoteName: branch.remoteName,
        shortName: branch.shortName,
      })
      if (!res.ok) {
        setBanner({
          kind: 'error',
          text: res.hasConflicts
            ? `Nelze přepnout na větev ${branch.shortName}: necommitnuté změny v pracovním adresáři by byly přepsány.`
            : res.error ?? 'Přepnutí větve selhalo.',
        })
        return
      }
      setBanner({
        kind: 'info',
        text: `Přepnuto na větev ${res.newBranch}.`,
      })
      await loadRepoData(activeRepo, { preserveRefs: false })
    },
    [activeRepo, loadRepoData],
  )

  const handleFetchRemote = useCallback(
    async (remoteName?: string) => {
      if (!activeRepo) return
      setIsFetching(true)
      try {
        const res = await window.gitDiffer.fetchRemote(activeRepo.path, remoteName)
        if (!res.ok) {
          setBanner({
            kind: 'error',
            text: res.error ?? `Fetch ${res.remoteName} selhal.`,
          })
          return
        }
        setBanner({
          kind: 'info',
          text: `Fetch z ${res.remoteName} dokončen.`,
        })
        await loadRepoData(activeRepo, { preserveRefs: true })
      } finally {
        setIsFetching(false)
      }
    },
    [activeRepo, loadRepoData],
  )

  const handleSelectRemote = useCallback(
    async (remoteName: string | null) => {
      if (!activeRepo) return
      const state = await window.gitDiffer.setPreferredRemote(
        activeRepo.id,
        remoteName,
      )
      if (state) setRepoState(state)
    },
    [activeRepo],
  )

  // Verdicts are only stored; nothing reaches the AI until the user presses "Odeslat AI".
  const handleSaveReview = useCallback(
    async (review: ReviewInfo, comment: string, feedback: Record<string, ShotFeedback>) => {
      if (!activeRepo) return
      const res = await window.gitDiffer.saveReviewFeedback(activeRepo.path, review.id, comment, feedback)
      if (!res.ok) setBanner({ kind: 'error', text: res.error ?? 'Uložení hodnocení selhalo.' })
      setReviews(await window.gitDiffer.listReviews(activeRepo.path))
    },
    [activeRepo],
  )

  const handleSendReview = useCallback(
    async (review: ReviewInfo, comment: string, feedback: Record<string, ShotFeedback>) => {
      if (!activeRepo) return
      setIsReviewBusy(true)
      try {
        await handleSaveReview(review, comment, feedback)
        const res = await window.gitDiffer.sendReviewFeedback(activeRepo.path)
        setBanner(
          res.ok
            ? { kind: 'info', text: res.message ?? '' }
            : { kind: 'error', text: res.error ?? 'Odeslání selhalo.' },
        )
        setReviews(await window.gitDiffer.listReviews(activeRepo.path))
      } finally {
        setIsReviewBusy(false)
      }
    },
    [activeRepo, handleSaveReview],
  )

  const handleRefresh = useCallback(async () => {
    if (!activeRepo) return
    await loadRepoData(activeRepo, { preserveRefs: true })
  }, [activeRepo, loadRepoData])

  const updatePref = useCallback(async (partial: Partial<AppPreferences>) => {
    const next = await window.gitDiffer.updatePreferences(partial)
    setPreferences(next)
  }, [])

  const menuHandlersRef = useRef({
    activeRepo,
    activeRemote,
    preferences,
    loadRepoData,
    handleAddRepo,
    handleFetchRemote,
    handleRefresh,
    updatePref,
  })
  menuHandlersRef.current = {
    activeRepo,
    activeRemote,
    preferences,
    loadRepoData,
    handleAddRepo,
    handleFetchRemote,
    handleRefresh,
    updatePref,
  }

  // Subscribe once to external .git file changes & native menu commands
  useEffect(() => {
    const unsubWatch = window.gitDiffer.onExternalRepoChange(() => {
      const cur = menuHandlersRef.current
      if (cur.activeRepo) {
        void cur.loadRepoData(cur.activeRepo, { preserveRefs: true })
      }
    })
    const unsubMenu = window.gitDiffer.onMenuCommand((cmd) => {
      const cur = menuHandlersRef.current
      if (cmd.type === 'add-repo') void cur.handleAddRepo()
      else if (cmd.type === 'switch-tab') setActiveTab(cmd.tab)
      else if (cmd.type === 'toggle-diff-mode') {
        void cur.updatePref({
          diffMode: cur.preferences.diffMode === 'unified' ? 'split' : 'unified',
        })
      } else if (cmd.type === 'toggle-whitespace') {
        void cur.updatePref({ hideWhitespace: !cur.preferences.hideWhitespace })
      } else if (cmd.type === 'toggle-theme') {
        void cur.updatePref({
          theme: cur.preferences.theme === 'dark' ? 'light' : 'dark',
        })
      } else if (cmd.type === 'fetch-remote') {
        void cur.handleFetchRemote(cur.activeRemote?.name)
      } else if (cmd.type === 'refresh-repo') {
        void cur.handleRefresh()
      } else if (cmd.type === 'open-on-provider') {
        const urls = buildProviderUrls(cur.activeRemote)
        if (urls) void window.gitDiffer.openExternalUrl(urls.repoUrl)
      }
    })
    return () => {
      unsubWatch()
      unsubMenu()
    }
  }, [])

  // Sidebar resize drag
  const handleResizeMouseDown = (e: React.MouseEvent) => {
    e.preventDefault()
    const startX = e.clientX
    const startWidth = preferences.sidebarWidth
    const onMove = (moveEvent: MouseEvent) => {
      const nextWidth = Math.max(220, Math.min(460, startWidth + (moveEvent.clientX - startX)))
      setPreferences((prev) => ({ ...prev, sidebarWidth: nextWidth }))
    }
    const onUp = (upEvent: MouseEvent) => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
      const finalWidth = Math.max(220, Math.min(460, startWidth + (upEvent.clientX - startX)))
      void updatePref({ sidebarWidth: finalWidth })
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }

  const selectedCommits = useMemo(
    () => commits.filter((c) => selectedShas.includes(c.sha)),
    [commits, selectedShas],
  )

  const handleLoadMoreCommits = useCallback(async () => {
    if (!repoState || isLoadingCommits) return
    setIsLoadingCommits(true)
    try {
      const more = await window.gitDiffer.getCommits(repoState.repoPath, {
        ref: 'HEAD',
        limit: 60,
        skip: commits.length,
        search: commitSearch,
      })
      setCommits((prev) => {
        const seen = new Set(prev.map((c) => c.sha))
        const unique = more.filter((c) => !seen.has(c.sha))
        return [...prev, ...unique]
      })
      setHasMoreCommits(more.length === 60)
    } finally {
      setIsLoadingCommits(false)
    }
  }, [repoState, isLoadingCommits, commits.length, commitSearch])

  return (
    <div id="desktop-app-contents">
      <Toolbar
        sidebarWidth={preferences.sidebarWidth}
        repositories={repositories}
        activeRepo={activeRepo}
        repoState={repoState}
        theme={preferences.theme}
        isFetching={isFetching}
        onSelectRepo={handleSelectRepo}
        onRemoveRepo={handleRemoveRepo}
        onAddRepo={handleAddRepo}
        onSwitchBranch={handleSwitchBranch}
        onFetchRemote={handleFetchRemote}
        onSelectRemote={handleSelectRemote}
        onOpenExternalUrl={(url) => void window.gitDiffer.openExternalUrl(url)}
        onToggleTheme={() =>
          void updatePref({
            theme: preferences.theme === 'dark' ? 'light' : 'dark',
          })
        }
        onRefresh={() => void handleRefresh()}
      />

      {banner && (
        <div className={`status-banner ${banner.kind}`}>
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            style={{
              background: 'transparent',
              border: 0,
              cursor: 'pointer',
              fontWeight: 700,
            }}
          >
            ✕
          </button>
        </div>
      )}

      {!activeRepo || !repoState ? (
        <EmptyState
          onAddRepo={() => void handleAddRepo()}
          onDropRepoPath={(dirPath) => void handleAddRepoByPath(dirPath)}
        />
      ) : (
        <div className="app-workspace">
          {/* Levý Sidebar - rozložení GitHub Desktopu */}
          <div
            id="repository-sidebar"
            style={{ width: `${preferences.sidebarWidth}px` }}
          >
            <div className="sidebar-tabs">
              <button
                type="button"
                className={`sidebar-tab-btn ${
                  activeTab === 'branch-diff' ? 'active' : ''
                }`}
                onClick={() => setActiveTab('branch-diff')}
              >
                Branch Diff
                <span className="tab-count-badge">
                  {branchSummary?.files.length ?? 0}
                </span>
              </button>
              <button
                type="button"
                className={`sidebar-tab-btn ${
                  activeTab === 'history' ? 'active' : ''
                }`}
                onClick={() => setActiveTab('history')}
              >
                History
              </button>
              <button
                type="button"
                className={`sidebar-tab-btn ${activeTab === 'review' ? 'active' : ''}`}
                onClick={() => setActiveTab('review')}
              >
                Review
                <span className="tab-count-badge">
                  {reviews.filter((r) => r.status === 'pending').length}
                </span>
              </button>
            </div>

            {activeTab === 'branch-diff' ? (
              <BranchDiffSidebar
                branches={repoState.branches}
                currentBranch={repoState.currentBranch}
                defaultBaseBranch={repoState.defaultBaseBranch}
                baseRef={baseRef}
                compareRef={compareRef}
                diffMode={branchDiffMode}
                summary={branchSummary}
                selectedFile={selectedBranchFile}
                activeRemote={activeRemote}
                isLoading={isLoadingBranchDiff}
                onChangeBaseRef={setBaseRef}
                onChangeCompareRef={setCompareRef}
                onSwapRefs={() => {
                  const prevBase = baseRef
                  setBaseRef(compareRef)
                  setCompareRef(prevBase)
                }}
                onChangeDiffMode={setBranchDiffMode}
                onSelectFile={setSelectedBranchFile}
                onSwitchToCompareBranch={(branchName) => {
                  const found = repoState.branches.find((b) => b.name === branchName)
                  if (found) void handleSwitchBranch(found)
                }}
                onOpenExternalUrl={(url) =>
                  void window.gitDiffer.openExternalUrl(url)
                }
              />
            ) : activeTab === 'review' ? (
              <ReviewSidebar
                reviews={reviews}
                selectedId={selectedReviewId}
                onSelect={setSelectedReviewId}
              />
            ) : (
              <HistorySidebar
                commits={commits}
                selectedShas={selectedShas}
                searchQuery={commitSearch}
                isLoading={isLoadingCommits}
                hasMore={hasMoreCommits}
                onSearchChange={setCommitSearch}
                onSelectCommits={setSelectedShas}
                onLoadMore={() => void handleLoadMoreCommits()}
              />
            )}

            <div className="resize-handle" onMouseDown={handleResizeMouseDown} />
          </div>

          {/* Střední sloupec v History (hlavička commitu + soubory) */}
          {activeTab === 'history' && (
            <CommitFilesPane
              selectedCommits={selectedCommits}
              files={commitFiles}
              selectedFile={selectedCommitFile}
              activeRemote={activeRemote}
              isLoadingFiles={isLoadingCommitFiles}
              onSelectFile={setSelectedCommitFile}
              onCopySha={(sha) => void window.gitDiffer.copyText(sha)}
              onOpenExternalUrl={(url) =>
                void window.gitDiffer.openExternalUrl(url)
              }
            />
          )}

          {/* Pravý panel: review screenshoty, jinak Diff Viewer */}
          {activeTab === 'review' ? (
            <ReviewPane
              repoPath={repoState.repoPath}
              review={reviews.find((r) => r.id === selectedReviewId) ?? null}
              busy={isReviewBusy}
              onSave={(r, c, f) => void handleSaveReview(r, c, f)}
              onSend={(r, c, f) => void handleSendReview(r, c, f)}
              onShowCode={(r) => {
                setBaseRef(r.baseBranch)
                setCompareRef(r.branch)
                setActiveTab('branch-diff')
              }}
            />
          ) : (
          <DiffViewer
            selectedFile={
              activeTab === 'branch-diff' ? selectedBranchFile : selectedCommitFile
            }
            parsedDiff={parsedDiff}
            diffMode={preferences.diffMode}
            hideWhitespace={preferences.hideWhitespace}
            isLoading={isLoadingDiff}
            onChangeDiffMode={(mode) => void updatePref({ diffMode: mode })}
            onToggleWhitespace={() =>
              void updatePref({ hideWhitespace: !preferences.hideWhitespace })
            }
            onCopyPath={(filePath) => void window.gitDiffer.copyText(filePath)}
          />
          )}
        </div>
      )}
    </div>
  )
}
