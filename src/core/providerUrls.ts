import type { ProviderWebUrls, RemoteInfo } from './types'

function encodeRefForUrl(ref: string): string {
  return ref
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/')
}

export function buildProviderUrls(remote: RemoteInfo | null): ProviderWebUrls | null {
  if (!remote || !remote.webBaseUrl || remote.provider === 'unknown') {
    return null
  }
  const base = remote.webBaseUrl.replace(/\/+$/, '')

  if (remote.provider === 'gitlab') {
    return {
      repoUrl: base,
      branchUrl: (branch: string) => `${base}/-/tree/${encodeRefForUrl(branch)}`,
      commitUrl: (sha: string) => `${base}/-/commit/${encodeURIComponent(sha)}`,
      compareUrl: (baseRef: string, headRef: string) =>
        `${base}/-/compare/${encodeRefForUrl(baseRef)}...${encodeRefForUrl(headRef)}`,
    }
  }

  return {
    repoUrl: base,
    branchUrl: (branch: string) => `${base}/tree/${encodeRefForUrl(branch)}`,
    commitUrl: (sha: string) => `${base}/commit/${encodeURIComponent(sha)}`,
    compareUrl: (baseRef: string, headRef: string) =>
      `${base}/compare/${encodeRefForUrl(baseRef)}...${encodeRefForUrl(headRef)}`,
  }
}
