import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { AppPreferences, RepositoryEntry } from '../src/core/types'

export interface PersistedState {
  repositories: RepositoryEntry[]
  activeRepoId: string | null
  preferredRemoteByRepoId: Record<string, string>
  preferences: AppPreferences
}

const DEFAULT_STATE: PersistedState = {
  repositories: [],
  activeRepoId: null,
  preferredRemoteByRepoId: {},
  preferences: {
    theme: 'dark',
    diffMode: 'unified',
    hideWhitespace: false,
    sidebarWidth: 260,
  },
}

function getStateFilePath(): string {
  const customDir = process.env.GITDIFFER_USER_DATA_DIR
  const dir = customDir || app.getPath('userData')
  return path.join(dir, 'gitdiffer-state.json')
}

export class AppStore {
  private state: PersistedState

  constructor() {
    this.state = this.load()
  }

  private load(): PersistedState {
    try {
      const filePath = getStateFilePath()
      if (!fs.existsSync(filePath)) {
        return structuredClone(DEFAULT_STATE)
      }
      const raw = fs.readFileSync(filePath, 'utf8')
      const parsed = JSON.parse(raw) as Partial<PersistedState>
      return {
        repositories: Array.isArray(parsed.repositories) ? parsed.repositories : [],
        activeRepoId: parsed.activeRepoId ?? null,
        preferredRemoteByRepoId: parsed.preferredRemoteByRepoId ?? {},
        preferences: {
          ...DEFAULT_STATE.preferences,
          ...(parsed.preferences ?? {}),
        },
      }
    } catch {
      return structuredClone(DEFAULT_STATE)
    }
  }

  private save(): void {
    try {
      const filePath = getStateFilePath()
      fs.mkdirSync(path.dirname(filePath), { recursive: true })
      fs.writeFileSync(filePath, JSON.stringify(this.state, null, 2), 'utf8')
    } catch (err) {
      console.error('Failed to persist store:', err)
    }
  }

  getRepositories(): RepositoryEntry[] {
    return this.state.repositories
  }

  getActiveRepoId(): string | null {
    return this.state.activeRepoId
  }

  getActiveRepo(): RepositoryEntry | null {
    return (
      this.state.repositories.find((r) => r.id === this.state.activeRepoId) ??
      this.state.repositories[0] ??
      null
    )
  }

  upsertRepository(entry: RepositoryEntry, makeActive = true): RepositoryEntry[] {
    const normalizedPath = path.resolve(entry.path).toLowerCase()
    const existingIdx = this.state.repositories.findIndex(
      (r) => path.resolve(r.path).toLowerCase() === normalizedPath,
    )
    if (existingIdx >= 0) {
      const existing = this.state.repositories[existingIdx]
      this.state.repositories[existingIdx] = {
        ...existing,
        ...entry,
        id: existing.id,
      }
      if (makeActive) {
        this.state.activeRepoId = existing.id
      }
    } else {
      this.state.repositories.unshift(entry)
      if (makeActive) {
        this.state.activeRepoId = entry.id
      }
    }
    this.save()
    return this.state.repositories
  }

  removeRepository(repoId: string): {
    repositories: RepositoryEntry[]
    activeRepoId: string | null
  } {
    this.state.repositories = this.state.repositories.filter((r) => r.id !== repoId)
    delete this.state.preferredRemoteByRepoId[repoId]
    if (this.state.activeRepoId === repoId) {
      this.state.activeRepoId = this.state.repositories[0]?.id ?? null
    }
    this.save()
    return {
      repositories: this.state.repositories,
      activeRepoId: this.state.activeRepoId,
    }
  }

  setActiveRepo(repoId: string): RepositoryEntry | null {
    const found = this.state.repositories.find((r) => r.id === repoId) ?? null
    if (found) {
      this.state.activeRepoId = found.id
      found.lastOpenedAt = Date.now()
      this.save()
    }
    return found
  }

  getPreferredRemote(repoId: string): string | undefined {
    return this.state.preferredRemoteByRepoId[repoId]
  }

  setPreferredRemote(repoId: string, remoteName: string | null): void {
    if (remoteName) {
      this.state.preferredRemoteByRepoId[repoId] = remoteName
    } else {
      delete this.state.preferredRemoteByRepoId[repoId]
    }
    this.save()
  }

  getPreferences(): AppPreferences {
    return this.state.preferences
  }

  updatePreferences(partial: Partial<AppPreferences>): AppPreferences {
    this.state.preferences = {
      ...this.state.preferences,
      ...partial,
    }
    this.save()
    return this.state.preferences
  }
}
