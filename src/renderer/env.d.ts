import type { GitDifferApi } from '../../electron/preload'

declare global {
  interface Window {
    gitDiffer: GitDifferApi
  }
}

export {}
