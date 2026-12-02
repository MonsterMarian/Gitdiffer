import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  BranchInfo,
  GitProvider,
  RemoteInfo,
  RepoState,
  RepositoryEntry,
  ThemeMode,
} from '../../core/types'
import {
  BranchIcon,
  CheckIcon,
  ChevronDownIcon,
  ExternalLinkIcon,
  PlusIcon,
  ProviderIcon,
  RepoIcon,
  SyncIcon,
  TrashIcon,
} from './Icons'

type OpenDropdown = 'repo' | 'branch' | 'remote' | null

interface ToolbarProps {
  sidebarWidth: number
  repositories: RepositoryEntry[]
  activeRepo: RepositoryEntry | null
  repoState: RepoState | null
  theme: ThemeMode
  isFetching: boolean
  onSelectRepo: (repoId: string) => void
  onRemoveRepo: (repoId: string) => void
  onAddRepo: () => void
  onSwitchBranch: (branch: BranchInfo) => void
  onFetchRemote: (remoteName?: string) => void
  onSelectRemote: (remoteName: string | null) => void
  onOpenExternalUrl: (url: string) => void
  onToggleTheme: () => void
  onRefresh: () => void
}

function providerDisplayName(provider: GitProvider): string {
  if (provider === 'github') return 'GitHub'
  if (provider === 'gitlab') return 'GitLab'
  return 'Local Git'
}

function buildRemoteRepoUrl(remote: RemoteInfo | null): string | null {
  if (!remote || !remote.webBaseUrl || remote.provider === 'unknown') return null
  return remote.webBaseUrl
}

export const Toolbar: React.FC<ToolbarProps> = ({
  sidebarWidth,
  repositories,
  activeRepo,
  repoState,
  theme,
  isFetching,
  onSelectRepo,
  onRemoveRepo,
  onAddRepo,
  onSwitchBranch,
  onFetchRemote,
  onSelectRemote,
  onOpenExternalUrl,
  onToggleTheme,
  onRefresh,
}) => {
  const [openDropdown, setOpenDropdown] = useState<OpenDropdown>(null)
  const [repoFilter, setRepoFilter] = useState('')
  const [branchFilter, setBranchFilter] = useState('')
  const toolbarRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const handleMouseDown = (e: MouseEvent) => {
      if (toolbarRef.current && !toolbarRef.current.contains(e.target as Node)) {
        setOpenDropdown(null)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenDropdown(null)
      }
    }
    document.addEventListener('mousedown', handleMouseDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleMouseDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [])

  const activeRemote: RemoteInfo | null = useMemo(() => {
    if (!repoState) return null
    if (repoState.activeRemoteName) {
      const found = repoState.remotes.find((r) => r.name === repoState.activeRemoteName)
      if (found) return found
    }
    return repoState.pushTarget?.remote ?? repoState.remotes[0] ?? null
  }, [repoState])

  const currentBranchInfo = useMemo(
    () => repoState?.branches.find((b) => b.isCurrent) ?? null,
    [repoState],
  )

  const filteredRepos = useMemo(() => {
    const q = repoFilter.trim().toLowerCase()
    if (!q) return repositories
    return repositories.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        (r.slug && r.slug.toLowerCase().includes(q)) ||
        r.path.toLowerCase().includes(q),
    )
  }, [repositories, repoFilter])

  const { localBranches, remoteBranches } = useMemo(() => {
    const branches = repoState?.branches ?? []
    const q = branchFilter.trim().toLowerCase()
    const filtered = q
      ? branches.filter(
          (b) =>
            b.name.toLowerCase().includes(q) ||
            b.shortName.toLowerCase().includes(q),
        )
      : branches
    return {
      localBranches: filtered.filter((b) => !b.isRemote),
      remoteBranches: filtered.filter((b) => b.isRemote),
    }
  }, [repoState, branchFilter])

  const activeProvider: GitProvider =
    activeRemote?.provider ?? activeRepo?.provider ?? 'unknown'
  const activeSlug = activeRemote?.slug ?? activeRepo?.slug ?? null
  const webRepoUrl = buildRemoteRepoUrl(activeRemote)

  return (
    <div id="desktop-app-toolbar" ref={toolbarRef}>
      {/* Slot 1: Current Repository (šířka srovnaná se sidebarem) */}
      <div
        className="toolbar-slot repo-slot"
        style={{ width: `${sidebarWidth}px` }}
      >
        <div
          className={`toolbar-dropdown ${openDropdown === 'repo' ? 'open' : ''}`}
        >
          <div className="toolbar-button">
            <button
              type="button"
              data-testid="toolbar-repo-btn"
              onClick={() => {
                setRepoFilter('')
                setOpenDropdown((prev) => (prev === 'repo' ? null : 'repo'))
              }}
              title={activeRepo ? activeRepo.path : 'Vyberte repozitář'}
            >
              <span className="toolbar-icon">
                {activeRepo ? (
                  <ProviderIcon provider={activeProvider} size={16} />
                ) : (
                  <RepoIcon size={16} />
                )}
              </span>
              <span className="toolbar-text">
                <span className="toolbar-title">Current repository</span>
                <span className="toolbar-description">
                  {activeRepo ? activeRepo.name : 'No repository'}
                </span>
              </span>
              <ChevronDownIcon className="toolbar-chevron" size={12} />
            </button>
          </div>

          {openDropdown === 'repo' && (
            <div className="foldout" style={{ minWidth: '330px' }}>
              <div className="foldout-header">
                <input
                  type="text"
                  className="foldout-filter-input"
                  placeholder="Filtrovat repozitáře…"
                  value={repoFilter}
                  onChange={(e) => setRepoFilter(e.target.value)}
                  autoFocus
                />
              </div>
              <div className="foldout-list">
                {filteredRepos.length === 0 ? (
                  <div style={{ padding: '14px 12px', color: 'var(--text-secondary-color)' }}>
                    Žádné uložené repozitáře.
                  </div>
                ) : (
                  filteredRepos.map((repo) => {
                    const isSelected = repo.id === activeRepo?.id
                    return (
                      <div
                        key={repo.id}
                        className={`foldout-item ${isSelected ? 'selected' : ''}`}
                        onClick={() => {
                          setOpenDropdown(null)
                          onSelectRepo(repo.id)
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            setOpenDropdown(null)
                            onSelectRepo(repo.id)
                          }
                        }}
                        role="button"
                        tabIndex={0}
                      >
                        <ProviderIcon provider={repo.provider} size={15} />
                        <div className="foldout-item-main">
                          <span className="foldout-item-title">{repo.name}</span>
                          <span className="foldout-item-sub">
                            {repo.slug
                              ? `${providerDisplayName(repo.provider)} · ${repo.slug}`
                              : repo.path}
                          </span>
                        </div>
                        <button
                          type="button"
                          title="Odebrat ze seznamu"
                          onClick={(e) => {
                            e.stopPropagation()
                            onRemoveRepo(repo.id)
                          }}
                          style={{
                            background: 'transparent',
                            border: 0,
                            cursor: 'pointer',
                            opacity: 0.7,
                            padding: '3px',
                          }}
                        >
                          <TrashIcon size={12} />
                        </button>
                      </div>
                    )
                  })
                )}
              </div>
              <div className="foldout-footer">
                <button
                  type="button"
                  className="btn-primary"
                  style={{ width: '100%' }}
                  onClick={() => {
                    setOpenDropdown(null)
                    onAddRepo()
                  }}
                >
                  <PlusIcon size={13} />
                  Add local repository…
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Slot 2: Current Branch (přepínání mezi větvemi) */}
      <div className="toolbar-slot branch-slot">
        <div
          className={`toolbar-dropdown ${openDropdown === 'branch' ? 'open' : ''}`}
        >
          <div className="toolbar-button">
            <button
              type="button"
              data-testid="toolbar-branch-btn"
              disabled={!repoState}
              onClick={() => {
                setBranchFilter('')
                setOpenDropdown((prev) => (prev === 'branch' ? null : 'branch'))
              }}
              title={
                repoState?.currentBranch
                  ? `Aktuální větev: ${repoState.currentBranch}`
                  : 'Vyberte větev'
              }
            >
              <span className="toolbar-icon">
                <BranchIcon size={16} />
              </span>
              <span className="toolbar-text">
                <span className="toolbar-title">Current branch</span>
                <span className="toolbar-description">
                  {repoState
                    ? repoState.currentBranch ??
                      `detached @ ${repoState.headSha?.slice(0, 7) ?? 'HEAD'}`
                    : '—'}
                  {currentBranchInfo &&
                    ((currentBranchInfo.ahead ?? 0) > 0 ||
                      (currentBranchInfo.behind ?? 0) > 0) && (
                      <span
                        style={{
                          fontSize: '10px',
                          fontWeight: 500,
                          opacity: 0.8,
                        }}
                      >
                        {currentBranchInfo.ahead ? `↑${currentBranchInfo.ahead}` : ''}
                        {currentBranchInfo.behind ? `↓${currentBranchInfo.behind}` : ''}
                      </span>
                    )}
                </span>
              </span>
              <ChevronDownIcon className="toolbar-chevron" size={12} />
            </button>
          </div>

          {openDropdown === 'branch' && repoState && (
            <div className="foldout" style={{ minWidth: '320px' }}>
              <div className="foldout-header">
                <input
                  type="text"
                  className="foldout-filter-input"
                  placeholder="Najít větev pro přepnutí…"
                  value={branchFilter}
                  onChange={(e) => setBranchFilter(e.target.value)}
                  autoFocus
                />
              </div>
              {repoState.dirtyFileCount > 0 && (
                <div className="status-banner warning">
                  <span>
                    V pracovním adresáři je {repoState.dirtyFileCount} necommitnutých změn.
                  </span>
                </div>
              )}
              <div className="foldout-list">
                {localBranches.length > 0 && (
                  <>
                    <div className="foldout-section-title">
                      Local branches ({localBranches.length})
                    </div>
                    {localBranches.map((branch) => (
                      <button
                        key={branch.name}
                        type="button"
                        className={`foldout-item ${branch.isCurrent ? 'selected' : ''}`}
                        onClick={() => {
                          setOpenDropdown(null)
                          if (!branch.isCurrent) {
                            onSwitchBranch(branch)
                          }
                        }}
                      >
                        <BranchIcon size={14} />
                        <span className="foldout-item-main">
                          <span className="foldout-item-title">{branch.name}</span>
                          <span className="foldout-item-sub">
                            {branch.upstream ? `tracks ${branch.upstream}` : branch.commitSha.slice(0, 7)}
                            {branch.ahead ? ` · ↑${branch.ahead}` : ''}
                            {branch.behind ? ` · ↓${branch.behind}` : ''}
                          </span>
                        </span>
                        {branch.isCurrent && <CheckIcon size={14} />}
                      </button>
                    ))}
                  </>
                )}

                {remoteBranches.length > 0 && (
                  <>
                    <div className="foldout-section-title">
                      Remote branches ({remoteBranches.length})
                    </div>
                    {remoteBranches.map((branch) => (
                      <button
                        key={branch.name}
                        type="button"
                        className="foldout-item"
                        onClick={() => {
                          setOpenDropdown(null)
                          onSwitchBranch(branch)
                        }}
                      >
                        <BranchIcon size={14} />
                        <span className="foldout-item-main">
                          <span className="foldout-item-title">{branch.name}</span>
                          <span className="foldout-item-sub">
                            Přepnout & sledovat ({branch.commitSha.slice(0, 7)})
                          </span>
                        </span>
                      </button>
                    ))}
                  </>
                )}

                {localBranches.length === 0 && remoteBranches.length === 0 && (
                  <div style={{ padding: '14px 12px', color: 'var(--text-secondary-color)' }}>
                    Žádná větev neodpovídá filtru.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Slot 3: Auto-detekovaný Remote & Provider GH/GL (na místě Fetch/Push origin) */}
      <div className="toolbar-slot remote-slot">
        <div
          className={`toolbar-dropdown multi-option-style ${
            openDropdown === 'remote' ? 'open' : ''
          }`}
        >
          <div className="toolbar-button-split">
            <button
              type="button"
              className="toolbar-main-btn"
              data-testid="toolbar-fetch-btn"
              disabled={!repoState || !activeRemote || isFetching}
              onClick={() => onFetchRemote(activeRemote?.name)}
              title={
                activeRemote
                  ? `Fetch ${activeRemote.name} (${activeRemote.pushUrl})`
                  : 'Žádný remote není nakonfigurován'
              }
            >
              <span className="toolbar-icon">
                {isFetching ? (
                  <SyncIcon size={16} spin />
                ) : (
                  <ProviderIcon provider={activeProvider} size={16} />
                )}
              </span>
              <span className="toolbar-text">
                <span className="toolbar-title">
                  {activeRemote
                    ? isFetching
                      ? `Fetching ${activeRemote.name}…`
                      : `Fetch ${activeRemote.name}`
                    : 'No remote'}
                </span>
                <span className="toolbar-description">
                  {activeRemote ? (
                    <>
                      <span
                        className={`live-dot ${
                          activeProvider === 'gitlab'
                            ? 'live-dot--gitlab'
                            : activeProvider === 'github'
                              ? 'live-dot--github'
                              : ''
                        }`}
                      />
                      <span>
                        {providerDisplayName(activeProvider)}
                        {activeSlug ? ` · ${activeSlug}` : ''}
                      </span>
                    </>
                  ) : (
                    'Local repository only'
                  )}
                </span>
              </span>
            </button>

            <button
              type="button"
              className="toolbar-arrow-btn"
              data-testid="toolbar-remote-details-btn"
              disabled={!repoState}
              onClick={() =>
                setOpenDropdown((prev) => (prev === 'remote' ? null : 'remote'))
              }
              title="Zobrazit auto-detekci GitHub / GitLab a přepnout remote"
            >
              <ChevronDownIcon size={12} />
            </button>
          </div>

          {openDropdown === 'remote' && repoState && (
            <div className="foldout" style={{ minWidth: '370px' }}>
              <div className="foldout-info-box">
                {repoState.pushTarget ? (
                  <>
                    <div className="foldout-info-row">
                      <span className="foldout-info-label">
                        Auto-detekovaný cíl pushe ({providerDisplayName(repoState.pushTarget.remote.provider)})
                      </span>
                      <span className="foldout-info-code">
                        {repoState.pushTarget.remoteName} →{' '}
                        {repoState.pushTarget.remote.slug ?? repoState.pushTarget.remote.pushUrl}
                      </span>
                    </div>
                    <div className="foldout-info-row">
                      <span className="foldout-info-label">Způsob rozpoznání</span>
                      <span>{repoState.pushTarget.reasonLabel}</span>
                    </div>
                    <div className="foldout-info-row">
                      <span className="foldout-info-label">Zdroj v git souborech</span>
                      <span className="foldout-info-code">
                        {repoState.pushTarget.detectionSource}
                      </span>
                    </div>
                  </>
                ) : (
                  <div>Tento repozitář nemá nakonfigurovaný žádný git remote.</div>
                )}
              </div>

              {repoState.remotes.length > 0 && (
                <div className="foldout-list">
                  <div className="foldout-section-title">
                    Detekované remotes ({repoState.remotes.length})
                  </div>
                  {repoState.remotes.map((rem) => {
                    const isSelected = activeRemote?.name === rem.name
                    const isAuto = repoState.pushTarget?.remoteName === rem.name
                    return (
                      <button
                        key={rem.name}
                        type="button"
                        className={`foldout-item ${isSelected ? 'selected' : ''}`}
                        onClick={() => {
                          setOpenDropdown(null)
                          onSelectRemote(isAuto ? null : rem.name)
                        }}
                      >
                        <ProviderIcon provider={rem.provider} size={15} />
                        <span className="foldout-item-main">
                          <span className="foldout-item-title">
                            {rem.name} ({providerDisplayName(rem.provider)})
                            {isAuto ? ' · Auto' : ''}
                          </span>
                          <span className="foldout-item-sub">
                            {rem.slug ?? rem.pushUrl}
                          </span>
                        </span>
                        {isSelected && <CheckIcon size={14} />}
                      </button>
                    )
                  })}
                </div>
              )}

              {webRepoUrl && (
                <div className="foldout-footer">
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ width: '100%' }}
                    onClick={() => {
                      setOpenDropdown(null)
                      onOpenExternalUrl(webRepoUrl)
                    }}
                  >
                    <ExternalLinkIcon size={12} />
                    Open on {providerDisplayName(activeProvider)}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="toolbar-spacer" />

      {/* Minimalistické utility vpravo */}
      <div className="toolbar-utility-actions">
        {repoState && (
          <button
            type="button"
            className="toolbar-icon-btn"
            onClick={onRefresh}
            title="Obnovit stav repozitáře (F5)"
          >
            <SyncIcon size={13} />
            Refresh
          </button>
        )}
        <button
          type="button"
          className="toolbar-icon-btn"
          onClick={onToggleTheme}
          title="Přepnout tmavý / světlý motiv"
        >
          {theme === 'dark' ? 'Light' : 'Dark'}
        </button>
      </div>
    </div>
  )
}
