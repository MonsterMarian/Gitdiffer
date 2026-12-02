import {
  DiffHunk,
  DiffLine,
  FileChangeStatus,
  IntralineSpan,
  ParsedFileDiff,
  SplitDiffRow,
} from './types'

const MAX_RENDERED_DIFF_BYTES = 2 * 1024 * 1024

function tokenizeForIntraline(text: string): string[] {
  return text.match(/[A-Za-z0-9_]+|\s+|[^\sA-Za-z0-9_]/g) ?? []
}

export function computeIntralineDiff(
  oldText: string,
  newText: string,
): { oldSpans: IntralineSpan[]; newSpans: IntralineSpan[] } {
  if (oldText === newText || (!oldText && !newText)) {
    return { oldSpans: [], newSpans: [] }
  }
  if (oldText.length > 600 || newText.length > 600) {
    return { oldSpans: [], newSpans: [] }
  }

  const oldTokens = tokenizeForIntraline(oldText)
  const newTokens = tokenizeForIntraline(newText)

  let prefix = 0
  while (
    prefix < oldTokens.length &&
    prefix < newTokens.length &&
    oldTokens[prefix] === newTokens[prefix]
  ) {
    prefix++
  }

  let oldEnd = oldTokens.length
  let newEnd = newTokens.length
  while (
    oldEnd > prefix &&
    newEnd > prefix &&
    oldTokens[oldEnd - 1] === newTokens[newEnd - 1]
  ) {
    oldEnd--
    newEnd--
  }

  // If almost the whole line changed, intraline highlighting is noisy
  const unchangedLen =
    oldTokens.slice(0, prefix).join('').length +
    oldTokens.slice(oldEnd).join('').length
  if (unchangedLen < 3 && Math.max(oldText.length, newText.length) > 12) {
    return { oldSpans: [], newSpans: [] }
  }

  const oldStartOffset = oldTokens.slice(0, prefix).join('').length
  const oldMidLen = oldTokens.slice(prefix, oldEnd).join('').length
  const newStartOffset = newTokens.slice(0, prefix).join('').length
  const newMidLen = newTokens.slice(prefix, newEnd).join('').length

  return {
    oldSpans:
      oldMidLen > 0 ? [{ start: oldStartOffset, end: oldStartOffset + oldMidLen }] : [],
    newSpans:
      newMidLen > 0 ? [{ start: newStartOffset, end: newStartOffset + newMidLen }] : [],
  }
}

function applyIntralineToHunk(lines: DiffLine[]): void {
  let i = 0
  while (i < lines.length) {
    if (lines[i].type !== 'delete') {
      i++
      continue
    }
    const delStart = i
    while (i < lines.length && lines[i].type === 'delete') i++
    const addStart = i
    while (i < lines.length && lines[i].type === 'add') i++
    const delCount = addStart - delStart
    const addCount = i - addStart

    const pairCount = Math.min(delCount, addCount)
    for (let k = 0; k < pairCount; k++) {
      const delLine = lines[delStart + k]
      const addLine = lines[addStart + k]
      const { oldSpans, newSpans } = computeIntralineDiff(delLine.content, addLine.content)
      if (oldSpans.length > 0) delLine.intraline = oldSpans
      if (newSpans.length > 0) addLine.intraline = newSpans
    }
  }
}

export function buildSplitRows(hunks: DiffHunk[]): SplitDiffRow[] {
  const rows: SplitDiffRow[] = []

  for (const hunk of hunks) {
    rows.push({
      kind: 'hunk',
      hunkHeader: hunk.header,
      left: null,
      right: null,
    })

    const lines = hunk.lines
    let i = 0
    while (i < lines.length) {
      const line = lines[i]
      if (line.type === 'context') {
        rows.push({ kind: 'pair', left: line, right: line })
        i++
        continue
      }

      const deletes: DiffLine[] = []
      const adds: DiffLine[] = []
      while (i < lines.length && lines[i].type === 'delete') {
        deletes.push(lines[i])
        i++
      }
      while (i < lines.length && lines[i].type === 'add') {
        adds.push(lines[i])
        i++
      }

      const maxLen = Math.max(deletes.length, adds.length)
      for (let k = 0; k < maxLen; k++) {
        rows.push({
          kind: 'pair',
          left: deletes[k] ?? null,
          right: adds[k] ?? null,
        })
      }
    }
  }

  return rows
}

export function parseUnifiedDiff(
  rawDiff: string,
  filePath: string,
  status: FileChangeStatus,
  oldPath?: string,
): ParsedFileDiff {
  const rawByteLength = Buffer.byteLength(rawDiff, 'utf8')

  if (
    /^Binary files .* differ$/m.test(rawDiff) ||
    /^GIT binary patch$/m.test(rawDiff)
  ) {
    return {
      filePath,
      oldPath,
      status,
      isBinary: true,
      isTooLarge: false,
      isEmpty: false,
      additions: 0,
      deletions: 0,
      hunks: [],
      splitRows: [],
      rawByteLength,
    }
  }

  if (rawByteLength > MAX_RENDERED_DIFF_BYTES) {
    return {
      filePath,
      oldPath,
      status,
      isBinary: false,
      isTooLarge: true,
      isEmpty: false,
      additions: 0,
      deletions: 0,
      hunks: [],
      splitRows: [],
      rawByteLength,
    }
  }

  const hunks: DiffHunk[] = []
  let currentHunk: DiffHunk | null = null
  let oldLine = 0
  let newLine = 0
  let additions = 0
  let deletions = 0

  const rawLines = rawDiff.split(/\r?\n/)
  for (let idx = 0; idx < rawLines.length; idx++) {
    const line = rawLines[idx]

    if (line.startsWith('@@ ')) {
      const match = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/)
      if (match) {
        if (currentHunk) {
          applyIntralineToHunk(currentHunk.lines)
          hunks.push(currentHunk)
        }
        const oldStart = Number.parseInt(match[1], 10)
        const oldCount = match[2] !== undefined ? Number.parseInt(match[2], 10) : 1
        const newStart = Number.parseInt(match[3], 10)
        const newCount = match[4] !== undefined ? Number.parseInt(match[4], 10) : 1
        const sectionHeading = match[5]?.trim() || undefined

        oldLine = oldStart
        newLine = newStart
        currentHunk = {
          header: line,
          oldStart,
          oldCount,
          newStart,
          newCount,
          sectionHeading,
          lines: [],
        }
        continue
      }
    }

    if (!currentHunk) {
      continue
    }

    if (line === '\\ No newline at end of file') {
      const prev = currentHunk.lines[currentHunk.lines.length - 1]
      if (prev) prev.noNewline = true
      continue
    }

    if (line.startsWith('+')) {
      additions++
      currentHunk.lines.push({
        type: 'add',
        content: line.slice(1),
        oldLineNumber: null,
        newLineNumber: newLine++,
      })
    } else if (line.startsWith('-')) {
      deletions++
      currentHunk.lines.push({
        type: 'delete',
        content: line.slice(1),
        oldLineNumber: oldLine++,
        newLineNumber: null,
      })
    } else if (line.startsWith(' ')) {
      currentHunk.lines.push({
        type: 'context',
        content: line.slice(1),
        oldLineNumber: oldLine++,
        newLineNumber: newLine++,
      })
    }
  }

  if (currentHunk) {
    applyIntralineToHunk(currentHunk.lines)
    hunks.push(currentHunk)
  }

  return {
    filePath,
    oldPath,
    status,
    isBinary: false,
    isTooLarge: false,
    isEmpty: hunks.length === 0,
    additions,
    deletions,
    hunks,
    splitRows: buildSplitRows(hunks),
    rawByteLength,
  }
}
