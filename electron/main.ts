import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  shell,
} from 'electron'
import crypto from 'node:crypto'
import fs, { FSWatcher } from 'node:fs'
import fsPromises from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { getRepoTopLevel, isGitRepository, resolveGitDirs } from '../src/core/gitRunner'
import {
  fetchRemote,
  getBranchDiffSummary,
  getBranchFileDiff,
  getCommits,
  getCommitFileDiff,
  getCommitFiles,
  getRepoState,
  switchBranch,
} from '../src/core/gitService'
import {
  acceptReview,
  commentReview,
  listReviews,
  readReviewImage,
  rejectReview,
  sendFeedback,
} from '../src/core/reviewService'
import {
  AppPreferences,
  BranchDiffMode,
  FileChangeStatus,
  RepositoryEntry,
} from '../src/core/types'
import { AppStore } from './store'
import type { MenuCommand } from './preload'

let mainWindow: BrowserWindow | null = null
let store: AppStore
let activeWatchers: FSWatcher[] = []
let watchDebounceTimer: NodeJS.Timeout | null = null
let screenshotFailsafeTimer: NodeJS.Timeout | null = null
let screenshotTaken = false
// Repo passed by the review plugin (`GitDiffer --repo <path>`); bootstrap opens it on the Review tab.
let launchRepo: string | null = repoFromArgv(process.argv)

function repoFromArgv(argv: string[]): string | null {
  const i = argv.indexOf('--repo')
  return i >= 0 && argv[i + 1] ? argv[i + 1] : null
}

// Lets the review plugin find and start this app (portable exe runs from a temp copy, so use its real path).
function writeLaunchFile(): void {
  const command = app.isPackaged
    ? [process.env.PORTABLE_EXECUTABLE_FILE || process.execPath]
    : [process.execPath, app.getAppPath()]
  const dir = path.join(os.homedir(), '.gitdiffer')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'launch.json'), JSON.stringify({ command }, null, 2))
}

function makeRepoId(repoPath: string): string {
  return crypto
    .createHash('sha1')
    .update(path.resolve(repoPath).toLowerCase())
    .digest('hex')
    .slice(0, 12)
}

function sendMenuCommand(cmd: MenuCommand): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('app:menu-command', cmd)
  }
}

function buildAppMenu(): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: 'File',
      submenu: [
        {
          label: 'Add Local Repository…',
          accelerator: 'CmdOrCtrl+O',
          click: () => sendMenuCommand({ type: 'add-repo' }),
        },
        { type: 'separator' },
        { role: 'quit', label: 'Exit' },
      ],
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Branch Diff',
          accelerator: 'CmdOrCtrl+1',
          click: () => sendMenuCommand({ type: 'switch-tab', tab: 'branch-diff' }),
        },
        {
          label: 'History (Commits)',
          accelerator: 'CmdOrCtrl+2',
          click: () => sendMenuCommand({ type: 'switch-tab', tab: 'history' }),
        },
        {
          label: 'Review (AI změny)',
          accelerator: 'CmdOrCtrl+3',
          click: () => sendMenuCommand({ type: 'switch-tab', tab: 'review' }),
        },
        { type: 'separator' },
        {
          label: 'Toggle Unified / Split Diff',
          accelerator: 'CmdOrCtrl+Shift+S',
          click: () => sendMenuCommand({ type: 'toggle-diff-mode' }),
        },
        {
          label: 'Toggle Hide Whitespace',
          accelerator: 'CmdOrCtrl+Shift+W',
          click: () => sendMenuCommand({ type: 'toggle-whitespace' }),
        },
        {
          label: 'Toggle Dark / Light Theme',
          accelerator: 'CmdOrCtrl+Shift+T',
          click: () => sendMenuCommand({ type: 'toggle-theme' }),
        },
        { type: 'separator' },
        { role: 'reload' },
        { role: 'toggleDevTools' },
      ],
    },
    {
      label: 'Repository',
      submenu: [
        {
          label: 'Fetch Remote',
          accelerator: 'CmdOrCtrl+Shift+F',
          click: () => sendMenuCommand({ type: 'fetch-remote' }),
        },
        {
          label: 'Refresh',
          accelerator: 'F5',
          click: () => sendMenuCommand({ type: 'refresh-repo' }),
        },
        { type: 'separator' },
        {
          label: 'Open on GitHub / GitLab',
          accelerator: 'CmdOrCtrl+Shift+G',
          click: () => sendMenuCommand({ type: 'open-on-provider' }),
        },
      ],
    },
  ]

  const menu = Menu.buildFromTemplate(template)
  Menu.setApplicationMenu(menu)
}

function stopRepoWatchers(): void {
  if (watchDebounceTimer) {
    clearTimeout(watchDebounceTimer)
    watchDebounceTimer = null
  }
  for (const watcher of activeWatchers) {
    try {
      watcher.close()
    } catch {
      // ignore
    }
  }
  activeWatchers = []
}

async function watchRepository(repoPath: string): Promise<void> {
  stopRepoWatchers()
  try {
    const dirs = await resolveGitDirs(repoPath)
    const watchTargets = [
      dirs.gitDir,
      path.join(dirs.gitCommonDir, 'refs'),
      path.join(dirs.gitCommonDir, 'logs', 'refs', 'remotes'),
      path.join(dirs.gitCommonDir, 'gitdiffer'),
    ]

    const triggerRefresh = (_eventType: string, filename: string | null) => {
      if (filename && filename.endsWith('.lock')) return
      if (watchDebounceTimer) clearTimeout(watchDebounceTimer)
      watchDebounceTimer = setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('repo:external-change')
        }
      }, 350)
    }

    for (const target of watchTargets) {
      try {
        await fsPromises.access(target)
        const recursive = target !== dirs.gitDir
        const watcher = fs.watch(target, { recursive }, triggerRefresh)
        watcher.on('error', () => {
          // ignore watcher errors on transient git lock operations
        })
        activeWatchers.push(watcher)
      } catch {
        // target might not exist yet (e.g. fresh repo without logs/refs/remotes)
      }
    }
  } catch {
    // ignore if repo is unreachable
  }
}

async function buildRepositoryEntry(dirPath: string): Promise<RepositoryEntry | null> {
  const isRepo = await isGitRepository(dirPath)
  if (!isRepo) return null
  const top = (await getRepoTopLevel(dirPath)) ?? path.resolve(dirPath)
  const state = await getRepoState(top)
  const target = state.pushTarget
  return {
    id: makeRepoId(top),
    path: top,
    name: path.basename(top) || top,
    provider: target?.remote.provider ?? state.remotes[0]?.provider ?? 'unknown',
    slug: target?.remote.slug ?? state.remotes[0]?.slug ?? null,
    remoteName: target?.remoteName ?? state.remotes[0]?.name ?? null,
    lastOpenedAt: Date.now(),
  }
}

async function addRepoFromPath(dirPath: string): Promise<{
  repositories: RepositoryEntry[]
  activeRepoId: string | null
  error?: string
}> {
  const entry = await buildRepositoryEntry(dirPath)
  if (!entry) {
    return {
      repositories: store.getRepositories(),
      activeRepoId: store.getActiveRepoId(),
      error: `Vybraná složka není platný git repozitář: ${dirPath}`,
    }
  }
  const repositories = store.upsertRepository(entry, true)
  await watchRepository(entry.path)
  return {
    repositories,
    activeRepoId: store.getActiveRepoId(),
  }
}

async function captureVerificationScreenshot(): Promise<void> {
  const screenshotPath = process.env.GITDIFFER_SCREENSHOT_PATH
  if (!screenshotPath || screenshotTaken || !mainWindow || mainWindow.isDestroyed()) {
    return
  }
  screenshotTaken = true
  if (screenshotFailsafeTimer) {
    clearTimeout(screenshotFailsafeTimer)
    screenshotFailsafeTimer = null
  }
  await new Promise((r) => setTimeout(r, 350))
  try {
    const image = await mainWindow.webContents.capturePage()
    await fsPromises.mkdir(path.dirname(screenshotPath), { recursive: true })
    await fsPromises.writeFile(screenshotPath, image.toPNG())
    console.log(`Captured verification screenshot to ${screenshotPath}`)
  } catch (err) {
    console.error('Failed to capture verification screenshot:', err)
  } finally {
    setTimeout(() => {
      app.quit()
    }, 100)
  }
}

function registerIpcHandlers(): void {
  ipcMain.handle('app:bootstrap', async () => {
    const initialRepo = launchRepo ?? process.env.GITDIFFER_INITIAL_REPO
    if (initialRepo) {
      await addRepoFromPath(initialRepo)
    }

    const activeRepo = store.getActiveRepo()
    if (activeRepo) {
      await watchRepository(activeRepo.path)
    }

    const initialTabEnv = process.env.GITDIFFER_INITIAL_TAB
    const initialTab: 'branch-diff' | 'history' | 'review' = launchRepo
      ? 'review'
      : initialTabEnv === 'history'
        ? 'history'
        : 'branch-diff'
    launchRepo = null

    return {
      repositories: store.getRepositories(),
      activeRepoId: store.getActiveRepoId(),
      preferences: store.getPreferences(),
      initialTab,
      screenshotMode: Boolean(process.env.GITDIFFER_SCREENSHOT_PATH),
    }
  })

  ipcMain.handle('repo:addDialog', async () => {
    if (!mainWindow) {
      return {
        repositories: store.getRepositories(),
        activeRepoId: store.getActiveRepoId(),
      }
    }
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Vyberte lokální Git repozitář',
      properties: ['openDirectory'],
    })
    if (result.canceled || result.filePaths.length === 0) {
      return {
        repositories: store.getRepositories(),
        activeRepoId: store.getActiveRepoId(),
      }
    }
    return addRepoFromPath(result.filePaths[0])
  })

  ipcMain.handle('repo:addPath', async (_event, dirPath: string) => {
    return addRepoFromPath(dirPath)
  })

  ipcMain.handle('repo:remove', async (_event, repoId: string) => {
    const res = store.removeRepository(repoId)
    const nextActive = store.getActiveRepo()
    if (nextActive) {
      await watchRepository(nextActive.path)
    } else {
      stopRepoWatchers()
    }
    return res
  })

  ipcMain.handle('repo:setActive', async (_event, repoId: string) => {
    const entry = store.setActiveRepo(repoId)
    if (!entry) return null
    if (!(await isGitRepository(entry.path))) {
      stopRepoWatchers()
      return null
    }
    await watchRepository(entry.path)
    const preferred = store.getPreferredRemote(entry.id)
    const state = await getRepoState(entry.path, preferred)
    // Refresh cached provider/slug in store
    const activeRemote =
      state.remotes.find((r) => r.name === state.activeRemoteName) ?? state.pushTarget?.remote
    store.upsertRepository(
      {
        ...entry,
        provider: activeRemote?.provider ?? 'unknown',
        slug: activeRemote?.slug ?? null,
        remoteName: state.activeRemoteName,
        lastOpenedAt: Date.now(),
      },
      true,
    )
    return state
  })

  ipcMain.handle(
    'repo:setPreferredRemote',
    async (_event, repoId: string, remoteName: string | null) => {
      store.setPreferredRemote(repoId, remoteName)
      const entry = store.getRepositories().find((r) => r.id === repoId)
      if (!entry || !(await isGitRepository(entry.path))) return null
      const state = await getRepoState(entry.path, remoteName ?? undefined)
      const activeRemote =
        state.remotes.find((r) => r.name === state.activeRemoteName) ?? state.pushTarget?.remote
      store.upsertRepository(
        {
          ...entry,
          provider: activeRemote?.provider ?? 'unknown',
          slug: activeRemote?.slug ?? null,
          remoteName: state.activeRemoteName,
        },
        false,
      )
      return state
    },
  )

  ipcMain.handle('repo:getState', async (_event, repoPath: string, repoId?: string) => {
    if (!(await isGitRepository(repoPath))) {
      stopRepoWatchers()
      return null
    }
    const preferred = repoId ? store.getPreferredRemote(repoId) : undefined
    const state = await getRepoState(repoPath, preferred)
    if (repoId) {
      const entry = store.getRepositories().find((r) => r.id === repoId)
      if (entry) {
        const activeRemote =
          state.remotes.find((r) => r.name === state.activeRemoteName) ??
          state.pushTarget?.remote
        store.upsertRepository(
          {
            ...entry,
            provider: activeRemote?.provider ?? 'unknown',
            slug: activeRemote?.slug ?? null,
            remoteName: state.activeRemoteName,
          },
          false,
        )
      }
    }
    return state
  })

  ipcMain.handle(
    'repo:switchBranch',
    async (
      _event,
      repoPath: string,
      branch: { name: string; isRemote: boolean; remoteName?: string; shortName: string },
    ) => {
      return switchBranch(repoPath, branch)
    },
  )

  ipcMain.handle('repo:fetch', async (_event, repoPath: string, remoteName?: string) => {
    return fetchRemote(repoPath, remoteName)
  })

  ipcMain.handle(
    'git:getCommits',
    async (
      _event,
      repoPath: string,
      opts?: { ref?: string; limit?: number; skip?: number; search?: string },
    ) => {
      return getCommits(repoPath, opts)
    },
  )

  ipcMain.handle('git:getCommitFiles', async (_event, repoPath: string, shas: string[]) => {
    return getCommitFiles(repoPath, shas)
  })

  ipcMain.handle(
    'git:getCommitFileDiff',
    async (
      _event,
      repoPath: string,
      shas: string[],
      filePath: string,
      status: FileChangeStatus,
      oldPath?: string,
      ignoreWhitespace?: boolean,
    ) => {
      return getCommitFileDiff(repoPath, shas, filePath, status, oldPath, ignoreWhitespace)
    },
  )

  ipcMain.handle(
    'git:getBranchDiffSummary',
    async (
      _event,
      repoPath: string,
      baseRef: string,
      compareRef: string,
      mode: BranchDiffMode,
    ) => {
      return getBranchDiffSummary(repoPath, baseRef, compareRef, mode)
    },
  )

  ipcMain.handle(
    'git:getBranchFileDiff',
    async (
      _event,
      repoPath: string,
      baseRef: string,
      compareRef: string,
      mode: BranchDiffMode,
      filePath: string,
      status: FileChangeStatus,
      oldPath?: string,
      ignoreWhitespace?: boolean,
    ) => {
      return getBranchFileDiff(
        repoPath,
        baseRef,
        compareRef,
        mode,
        filePath,
        status,
        oldPath,
        ignoreWhitespace,
      )
    },
  )

  ipcMain.handle('prefs:update', async (_event, partial: Partial<AppPreferences>) => {
    const next = store.updatePreferences(partial)
    if (mainWindow && !mainWindow.isDestroyed() && partial.theme) {
      mainWindow.setBackgroundColor(next.theme === 'dark' ? '#09090b' : '#faf9f5')
    }
    return next
  })

  ipcMain.handle('shell:openExternal', async (_event, rawUrl: string) => {
    try {
      const parsed = new URL(rawUrl)
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return false
      }
      await shell.openExternal(parsed.toString())
      return true
    } catch {
      return false
    }
  })

  ipcMain.handle('clipboard:writeText', async (_event, text: string) => {
    clipboard.writeText(text)
  })

  ipcMain.handle('review:list', async (_event, repoPath: string) => listReviews(repoPath))
  ipcMain.handle('review:image', async (_event, repoPath: string, id: string, file: string) =>
    readReviewImage(repoPath, id, file),
  )
  ipcMain.handle('review:accept', async (_event, repoPath: string, id: string, comment: string) =>
    acceptReview(repoPath, id, comment),
  )
  ipcMain.handle('review:reject', async (_event, repoPath: string, id: string, comment: string) =>
    rejectReview(repoPath, id, comment),
  )
  ipcMain.handle('review:comment', async (_event, repoPath: string, id: string, comment: string) =>
    commentReview(repoPath, id, comment),
  )
  ipcMain.handle('review:send', async (_event, repoPath: string) => sendFeedback(repoPath))

  ipcMain.handle('app:readyForScreenshot', async () => {
    await captureVerificationScreenshot()
  })
}

function createMainWindow(): void {
  const prefs = store.getPreferences()
  const isScreenshotMode = Boolean(process.env.GITDIFFER_SCREENSHOT_PATH)

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 660,
    show: false,
    title: 'GitDiffer',
    backgroundColor: prefs.theme === 'dark' ? '#09090b' : '#faf9f5',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  })

  // Verification screenshots render off-screen so they never pop up over the user's work.
  mainWindow.once('ready-to-show', () => {
    if (!isScreenshotMode) mainWindow?.show()
  })

  mainWindow.on('closed', () => {
    stopRepoWatchers()
    mainWindow = null
  })

  const devUrl = process.env.VITE_DEV_SERVER_URL
  if (devUrl) {
    void mainWindow.loadURL(devUrl)
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../dist/index.html'))
  }

  if (isScreenshotMode) {
    // Failsafe timeout in case renderer never emits readyForScreenshot
    screenshotFailsafeTimer = setTimeout(() => {
      void captureVerificationScreenshot()
    }, 6000)
  }
}

// Screenshot-verification runs must not hand over to an already open window.
const isPrimaryInstance =
  Boolean(process.env.GITDIFFER_SCREENSHOT_PATH) || app.requestSingleInstanceLock()
if (!isPrimaryInstance) {
  app.quit()
} else {
  app.on('second-instance', (_event, argv) => {
    launchRepo = repoFromArgv(argv)
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (launchRepo) mainWindow.webContents.reload()
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })
}

app.whenReady().then(() => {
  if (!isPrimaryInstance) return
  store = new AppStore()
  try {
    writeLaunchFile()
  } catch (err) {
    console.error('Failed to write launch file:', err)
  }
  buildAppMenu()
  registerIpcHandlers()
  createMainWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow()
    }
  })
})

app.on('window-all-closed', () => {
  stopRepoWatchers()
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
