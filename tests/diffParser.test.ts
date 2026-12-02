import { describe, expect, it } from 'vitest'
import {
  buildSplitRows,
  computeIntralineDiff,
  parseUnifiedDiff,
} from '../src/core/diffParser'

describe('diffParser', () => {
  it('parses unified diff hunks, line numbers, intraline highlights, and split rows', () => {
    const raw = `diff --git a/src/app.ts b/src/app.ts
index 1111111..2222222 100644
--- a/src/app.ts
+++ b/src/app.ts
@@ -1,4 +1,4 @@
 const title = 'Hello'
-const mode = 'oldValue'
+const mode = 'newValue'
 const end = true
\\ No newline at end of file`

    const parsed = parseUnifiedDiff(raw, 'src/app.ts', 'M')
    expect(parsed.isBinary).toBe(false)
    expect(parsed.isEmpty).toBe(false)
    expect(parsed.additions).toBe(1)
    expect(parsed.deletions).toBe(1)
    expect(parsed.hunks).toHaveLength(1)

    const lines = parsed.hunks[0].lines
    expect(lines).toHaveLength(4)
    expect(lines[0]).toMatchObject({ type: 'context', oldLineNumber: 1, newLineNumber: 1 })
    expect(lines[1]).toMatchObject({ type: 'delete', oldLineNumber: 2, newLineNumber: null })
    expect(lines[2]).toMatchObject({ type: 'add', oldLineNumber: null, newLineNumber: 2 })
    expect(lines[3].noNewline).toBe(true)

    // Intraline spans should highlight oldValue vs newValue
    expect(lines[1].intraline?.length).toBeGreaterThan(0)
    expect(lines[2].intraline?.length).toBeGreaterThan(0)

    const split = buildSplitRows(parsed.hunks)
    expect(split[0].kind).toBe('hunk')
    expect(split[1]).toMatchObject({ kind: 'pair' })
    expect(split[2].left?.type).toBe('delete')
    expect(split[2].right?.type).toBe('add')
  })

  it('detects binary diffs and empty diffs', () => {
    const binDiff = `diff --git a/logo.png b/logo.png
Binary files a/logo.png and b/logo.png differ`
    const parsedBin = parseUnifiedDiff(binDiff, 'logo.png', 'M')
    expect(parsedBin.isBinary).toBe(true)
    expect(parsedBin.hunks).toHaveLength(0)

    const emptyDiff = parseUnifiedDiff('', 'empty.txt', 'A')
    expect(emptyDiff.isEmpty).toBe(true)
  })

  it('computes intraline spans precisely', () => {
    const { oldSpans, newSpans } = computeIntralineDiff(
      'return fetchOrigin(repo)',
      'return fetchRemote(repo)',
    )
    expect(oldSpans).toEqual([{ start: 7, end: 18 }])
    expect(newSpans).toEqual([{ start: 7, end: 18 }])
  })
})
