export type GitProvider = 'github' | 'gitlab' | 'unknown'

export type PushDetectionReason =
  | 'branch-push-remote'
  | 'remote-push-default'
  | 'branch-tracking-remote'
  | 'push-reflog-branch'
  | 'push-reflog-repo'
  | 'fetch-head'
  | 'origin-fallback'
  | 'first-remote-fallback'

export interface RemoteInfo {
  name: string
  fetchUrl: string
  pushUrl: string
  provider: GitProvider
  host: string
  resolvedHost: string
  pathSegments: string[]
  slug: string | null
  webBaseUrl: string | null
  lastPushedAt?: number
  lastPushedBranch?: string
}

export interface DetectedPushTarget {
  remoteName: string
  remote: RemoteInfo
  reason: PushDetectionReason
  reasonLabel: string
  detectionSource: string
  targetBranch: string | null
}

export interface RepositoryEntry {
  id: string
  path: string
  name: string
  provider: GitProvider
  slug: string | null
  remoteName: string | null
  lastOpenedAt: number
}

export interface BranchInfo {
  name: string
  shortName: string
  isRemote: boolean
  remoteName?: string
  isCurrent: boolean
  upstream?: string
  ahead?: number
  behind?: number
  commitSha: string
  commitDateIso?: string
  commitSubject?: string
}

export interface RepoState {
  repoPath: string
  repoName: string
  gitDir: string
  gitCommonDir: string
  currentBranch: string | null
  headSha: string | null
  isDetached: boolean
  dirtyFileCount: number
  branches: BranchInfo[]
  remotes: RemoteInfo[]
  pushTarget: DetectedPushTarget | null
  defaultBaseBranch: string | null
  activeRemoteName: string | null
}

export interface SwitchBranchResult {
  ok: boolean
  newBranch?: string
  error?: string
  hasConflicts?: boolean
}

export interface FetchResult {
  ok: boolean
  remoteName: string
  output: string
  error?: string
}

export interface CommitInfo {
  sha: string
  shortSha: string
  summary: string
  body: string
  authorName: string
  authorEmail: string
  authorDateIso: string
  parents: string[]
  refs: string[]
}

export type FileChangeStatus = 'A' | 'M' | 'D' | 'R' | 'C' | 'T' | 'U'

export interface ChangedFile {
  path: string
  oldPath?: string
  status: FileChangeStatus
  additions: number | null
  deletions: number | null
  isBinary: boolean
}

export type DiffLineType = 'context' | 'add' | 'delete'

export interface IntralineSpan {
  start: number
  end: number
}

export interface DiffLine {
  type: DiffLineType
  content: string
  oldLineNumber: number | null
  newLineNumber: number | null
  noNewline?: boolean
  intraline?: IntralineSpan[]
}

export interface DiffHunk {
  header: string
  oldStart: number
  oldCount: number
  newStart: number
  newCount: number
  sectionHeading?: string
  lines: DiffLine[]
}

export interface SplitDiffRow {
  kind: 'hunk' | 'pair'
  hunkHeader?: string
  left: DiffLine | null
  right: DiffLine | null
}

export interface ParsedFileDiff {
  filePath: string
  oldPath?: string
  status: FileChangeStatus
  isBinary: boolean
  isTooLarge: boolean
  isEmpty: boolean
  additions: number
  deletions: number
  hunks: DiffHunk[]
  splitRows: SplitDiffRow[]
  rawByteLength: number
}

export type BranchDiffMode = 'three-dot' | 'two-dot'

export interface BranchDiffSummary {
  baseRef: string
  compareRef: string
  mode: BranchDiffMode
  files: ChangedFile[]
  commits: CommitInfo[]
  totalAdditions: number
  totalDeletions: number
  mergeBaseSha: string | null
}

export type ThemeMode = 'dark' | 'light'
export type DiffViewMode = 'unified' | 'split'

export interface AppPreferences {
  theme: ThemeMode
  diffMode: DiffViewMode
  hideWhitespace: boolean
  sidebarWidth: number
}

export interface ProviderWebUrls {
  repoUrl: string
  branchUrl: (branch: string) => string
  commitUrl: (sha: string) => string
  compareUrl: (base: string, head: string) => string
}

export interface ReviewShot {
  name: string
  before: string
  after: string
  changedPercent: number
  box: { x: number; y: number; w: number; h: number } | null
  width: number
  height: number
  note?: string | null
}

export interface ShotFeedback {
  verdict: 'accepted' | 'rejected' | null
  comment: string
  at?: string
}

// status: editing = AI works on it, pending = waits for the user, accepted = AI merged it, rejected = AI dropped it.
export interface ReviewInfo {
  id: string
  title: string
  status: 'editing' | 'pending' | 'accepted' | 'rejected'
  baseBranch: string
  baseSha: string
  branch: string
  push: boolean
  createdAt: string
  finishedAt?: string
  shots: ReviewShot[]
  feedback?: Record<string, ShotFeedback>
  comment?: string
  commentAt?: string
  decidedAt?: string
  sentAt?: string
}

// Judged or commented since the last "Odeslat AI".
export function needsSending(review: ReviewInfo): boolean {
  return Boolean(review.decidedAt) && (review.decidedAt ?? '') > (review.sentAt ?? '')
}

export interface ReviewActionResult {
  ok: boolean
  message?: string
  error?: string
}
