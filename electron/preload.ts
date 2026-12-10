import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type {
  AppPreferences,
  BranchDiffMode,
  BranchDiffSummary,
  ChangedFile,
  CommitInfo,
  FetchResult,
  FileChangeStatus,
  ParsedFileDiff,
  RepoState,
  RepositoryEntry,
  ReviewActionResult,
  ReviewInfo,
  SwitchBranchResult,
} from '../src/core/types'

export type MenuCommand =
  | { type: 'add-repo' }
  | { type: 'switch-tab'; tab: 'branch-diff' | 'history' | 'review' }
  | { type: 'toggle-diff-mode' }
  | { type: 'toggle-whitespace' }
  | { type: 'toggle-theme' }
  | { type: 'fetch-remote' }
  | { type: 'refresh-repo' }
  | { type: 'open-on-provider' }

export interface InitialAppBootstrap {
  repositories: RepositoryEntry[]
  activeRepoId: string | null
  preferences: AppPreferences
  initialTab: 'branch-diff' | 'history' | 'review'
  screenshotMode: boolean
}

export interface GitDifferApi {
  bootstrap: () => Promise<InitialAppBootstrap>
  addRepositoryViaDialog: () => Promise<{
    repositories: RepositoryEntry[]
    activeRepoId: string | null
    error?: string
  }>
  addRepositoryByPath: (dirPath: string) => Promise<{
    repositories: RepositoryEntry[]
    activeRepoId: string | null
    error?: string
  }>
  removeRepository: (repoId: string) => Promise<{
    repositories: RepositoryEntry[]
    activeRepoId: string | null
  }>
  setActiveRepository: (repoId: string) => Promise<RepoState | null>
  setPreferredRemote: (repoId: string, remoteName: string | null) => Promise<RepoState | null>
  getRepoState: (repoPath: string, repoId?: string) => Promise<RepoState | null>
  getPathForDroppedFile: (file: File) => string
  switchBranch: (
    repoPath: string,
    branch: { name: string; isRemote: boolean; remoteName?: string; shortName: string },
  ) => Promise<SwitchBranchResult>
  fetchRemote: (repoPath: string, remoteName?: string) => Promise<FetchResult>
  getCommits: (
    repoPath: string,
    opts?: { ref?: string; limit?: number; skip?: number; search?: string },
  ) => Promise<CommitInfo[]>
  getCommitFiles: (repoPath: string, shas: string[]) => Promise<ChangedFile[]>
  getCommitFileDiff: (
    repoPath: string,
    shas: string[],
    filePath: string,
    status: FileChangeStatus,
    oldPath?: string,
    ignoreWhitespace?: boolean,
  ) => Promise<ParsedFileDiff>
  getBranchDiffSummary: (
    repoPath: string,
    baseRef: string,
    compareRef: string,
    mode: BranchDiffMode,
  ) => Promise<BranchDiffSummary>
  getBranchFileDiff: (
    repoPath: string,
    baseRef: string,
    compareRef: string,
    mode: BranchDiffMode,
    filePath: string,
    status: FileChangeStatus,
    oldPath?: string,
    ignoreWhitespace?: boolean,
  ) => Promise<ParsedFileDiff>
  updatePreferences: (partial: Partial<AppPreferences>) => Promise<AppPreferences>
  openExternalUrl: (url: string) => Promise<boolean>
  copyText: (text: string) => Promise<void>
  notifyReadyForScreenshot: () => Promise<void>
  listReviews: (repoPath: string) => Promise<ReviewInfo[]>
  getReviewImage: (repoPath: string, id: string, file: string) => Promise<string | null>
  acceptReview: (repoPath: string, id: string, comment: string) => Promise<ReviewActionResult>
  rejectReview: (repoPath: string, id: string, comment: string) => Promise<ReviewActionResult>
  commentReview: (repoPath: string, id: string, comment: string) => Promise<ReviewActionResult>
  sendReviewFeedback: (repoPath: string) => Promise<ReviewActionResult>
  onExternalRepoChange: (cb: () => void) => () => void
  onMenuCommand: (cb: (cmd: MenuCommand) => void) => () => void
}

const api: GitDifferApi = {
  bootstrap: () => ipcRenderer.invoke('app:bootstrap'),
  addRepositoryViaDialog: () => ipcRenderer.invoke('repo:addDialog'),
  addRepositoryByPath: (dirPath) => ipcRenderer.invoke('repo:addPath', dirPath),
  removeRepository: (repoId) => ipcRenderer.invoke('repo:remove', repoId),
  setActiveRepository: (repoId) => ipcRenderer.invoke('repo:setActive', repoId),
  setPreferredRemote: (repoId, remoteName) =>
    ipcRenderer.invoke('repo:setPreferredRemote', repoId, remoteName),
  getRepoState: (repoPath, repoId) => ipcRenderer.invoke('repo:getState', repoPath, repoId),
  getPathForDroppedFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || ''
    } catch {
      return ''
    }
  },
  switchBranch: (repoPath, branch) => ipcRenderer.invoke('repo:switchBranch', repoPath, branch),
  fetchRemote: (repoPath, remoteName) => ipcRenderer.invoke('repo:fetch', repoPath, remoteName),
  getCommits: (repoPath, opts) => ipcRenderer.invoke('git:getCommits', repoPath, opts),
  getCommitFiles: (repoPath, shas) => ipcRenderer.invoke('git:getCommitFiles', repoPath, shas),
  getCommitFileDiff: (repoPath, shas, filePath, status, oldPath, ignoreWhitespace) =>
    ipcRenderer.invoke(
      'git:getCommitFileDiff',
      repoPath,
      shas,
      filePath,
      status,
      oldPath,
      ignoreWhitespace,
    ),
  getBranchDiffSummary: (repoPath, baseRef, compareRef, mode) =>
    ipcRenderer.invoke('git:getBranchDiffSummary', repoPath, baseRef, compareRef, mode),
  getBranchFileDiff: (
    repoPath,
    baseRef,
    compareRef,
    mode,
    filePath,
    status,
    oldPath,
    ignoreWhitespace,
  ) =>
    ipcRenderer.invoke(
      'git:getBranchFileDiff',
      repoPath,
      baseRef,
      compareRef,
      mode,
      filePath,
      status,
      oldPath,
      ignoreWhitespace,
    ),
  updatePreferences: (partial) => ipcRenderer.invoke('prefs:update', partial),
  openExternalUrl: (url) => ipcRenderer.invoke('shell:openExternal', url),
  copyText: (text) => ipcRenderer.invoke('clipboard:writeText', text),
  notifyReadyForScreenshot: () => ipcRenderer.invoke('app:readyForScreenshot'),
  listReviews: (repoPath) => ipcRenderer.invoke('review:list', repoPath),
  getReviewImage: (repoPath, id, file) => ipcRenderer.invoke('review:image', repoPath, id, file),
  acceptReview: (repoPath, id, comment) => ipcRenderer.invoke('review:accept', repoPath, id, comment),
  rejectReview: (repoPath, id, comment) => ipcRenderer.invoke('review:reject', repoPath, id, comment),
  commentReview: (repoPath, id, comment) => ipcRenderer.invoke('review:comment', repoPath, id, comment),
  sendReviewFeedback: (repoPath) => ipcRenderer.invoke('review:send', repoPath),
  onExternalRepoChange: (cb) => {
    const handler = () => cb()
    ipcRenderer.on('repo:external-change', handler)
    return () => ipcRenderer.removeListener('repo:external-change', handler)
  },
  onMenuCommand: (cb) => {
    const handler = (_event: Electron.IpcRendererEvent, cmd: MenuCommand) => cb(cmd)
    ipcRenderer.on('app:menu-command', handler)
    return () => ipcRenderer.removeListener('app:menu-command', handler)
  },
}

contextBridge.exposeInMainWorld('gitDiffer', api)
