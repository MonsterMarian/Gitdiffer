import { afterEach, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { encodePng } from './fixtures/encodePng.mjs'
import { decodePng, diffImages } from '../plugin/skills/review/png.mjs'
import { findVisibleNode } from '../plugin/skills/review/review.mjs'
import { saveReviewFeedback, sendFeedback } from '../src/core/reviewService'

const SCRIPT = path.resolve('plugin/skills/review/review.mjs')

const tempDirs = []
afterEach(() => {
  while (tempDirs.length) fs.rmSync(tempDirs.pop(), { recursive: true, force: true })
})

describe('png decode + diff', () => {
  it('round-trips RGB and RGBA through all filters', () => {
    const pixel = (x, y) => [(x * 37) & 255, (y * 91) & 255, (x * y) & 255, 200]
    for (const channels of [3, 4]) {
      const img = decodePng(encodePng(13, 11, pixel, channels))
      expect(img.width).toBe(13)
      for (const [x, y] of [[0, 0], [12, 10], [5, 7]]) {
        const i = (y * 13 + x) * 4
        const want = pixel(x, y)
        expect([...img.data.subarray(i, i + 4)]).toEqual([want[0], want[1], want[2], channels === 4 ? 200 : 255])
      }
    }
  })

  it('finds the bounding box of the change, null when identical', () => {
    const a = decodePng(encodePng(20, 20, () => [255, 255, 255]))
    const b = decodePng(encodePng(20, 20, (x, y) => (x >= 4 && x < 8 && y >= 10 && y < 12 ? [0, 0, 0] : [255, 255, 255])))
    expect(diffImages(a, a).box).toBeNull()
    const d = diffImages(a, b)
    expect(d.box).toEqual({ x: 4, y: 10, w: 4, h: 2 })
    expect(d.changedPercent).toBe(2)
  })
})

describe('findVisibleNode', () => {
  const xml = '<hierarchy><node text="Uložit" bounds="[10,2000][200,2100]" /><node text="Tmavý režim" bounds="[0,500][1080,600]" /></hierarchy>'
  it('reports nodes inside the screen only', () => {
    expect(findVisibleNode(xml, 'Tmavý', 1080, 1920)).toEqual({ x1: 0, y1: 500, x2: 1080, y2: 600 })
    expect(findVisibleNode(xml, 'Uložit', 1080, 1920)).toBeNull()
  })
})

describe('review.mjs start/finish', () => {
  const run = (cwd, ...args) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8' })
  const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' }).stdout.trim()

  it('creates a review branch, commits the change and captures before/after', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gd-review-'))
    tempDirs.push(dir)
    const repo = path.join(dir, 'repo')
    fs.mkdirSync(repo)
    git(repo, 'init', '-b', 'main')
    git(repo, 'config', 'user.email', 'dev@example.com')
    git(repo, 'config', 'user.name', 'Dev')
    fs.writeFileSync(path.join(repo, 'color.txt'), '255')
    git(repo, 'add', '.')
    git(repo, 'commit', '-m', 'init')

    // "app" = color.txt; the recipe renders it as a 10x10 image with a 3x3 square of that color.
    const maker = path.join(dir, 'make.mjs')
    fs.writeFileSync(maker, `
      import fs from 'node:fs'
      import { encodePng } from ${JSON.stringify(pathToFileURL(path.resolve('tests/fixtures/encodePng.mjs')).href)}
      const v = Number(fs.readFileSync('color.txt', 'utf8'))
      fs.writeFileSync(process.argv[2], encodePng(10, 10, (x, y) => x > 2 && x < 6 && y > 2 && y < 6 ? [v, v, v] : [255, 255, 255]))
    `)

    expect(run(repo, 'start', 'Tmavší čtverec').stderr).toMatch(/chybí recepty/)
    const recipes = path.join(repo, '.git', 'gitdiffer', 'recipes.json')
    fs.mkdirSync(path.dirname(recipes))
    fs.writeFileSync(recipes, JSON.stringify({ square: { type: 'command', command: `node "${maker}" {out}` } }))

    fs.writeFileSync(path.join(repo, 'dirty.txt'), 'x')
    expect(run(repo, 'start', 'Tmavší čtverec').stderr).toMatch(/není čistý/)
    fs.rmSync(path.join(repo, 'dirty.txt'))

    const started = run(repo, 'start', 'Tmavší čtverec')
    expect(started.status).toBe(0)
    const branch = git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')
    expect(branch).toMatch(/^review\//)

    expect(run(repo, 'finish', '--no-open').stderr).toMatch(/žádná změna/)

    fs.writeFileSync(path.join(repo, 'color.txt'), '0')
    const finished = run(repo, 'finish', '--no-open')
    expect(finished.stderr).toBe('')
    expect(finished.status).toBe(0)
    expect(finished.stdout).toMatch(/square: změněno 9 % \(x=3 y=3 w=3 h=3\)/)

    expect(git(repo, 'status', '--porcelain')).toBe('')
    expect(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main')
    expect(git(repo, 'log', '-1', '--format=%s', branch)).toBe('Tmavší čtverec')
    const id = branch.slice('review/'.length)
    const review = JSON.parse(fs.readFileSync(path.join(repo, '.git', 'gitdiffer', 'reviews', id, 'review.json'), 'utf8'))
    expect(review).toMatchObject({ status: 'pending', baseBranch: 'main', branch, push: true })
    expect(review.shots[0]).toMatchObject({ name: 'square', box: { x: 3, y: 3, w: 3, h: 3 } })

    // Unchanged screen → exit code 2, review stays "editing" (not judgeable).
    const still = path.join(dir, 'still.mjs')
    fs.writeFileSync(still, `import fs from 'node:fs'; fs.writeFileSync(process.argv[2], fs.readFileSync(${JSON.stringify(path.join(dir, 'static.png'))}))`)
    fs.writeFileSync(path.join(dir, 'static.png'), encodePng(4, 4, () => [1, 2, 3]))
    const square = { type: 'command', command: `node "${maker}" {out}` }
    fs.writeFileSync(recipes, JSON.stringify({ square, blank: { type: 'command', command: `node "${still}" {out}` } }))
    const invisible = run(repo, 'finish', id, '--shots', 'blank', '--no-open')
    expect(invisible.status).toBe(2)
    expect(invisible.stdout).toMatch(/blank: ZMĚNA NENÍ VIDĚT/)
    expect(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main')
    const reviewFile = path.join(repo, '.git', 'gitdiffer', 'reviews', id, 'review.json')
    const readReview = () => JSON.parse(fs.readFileSync(reviewFile, 'utf8'))
    expect(readReview().status).toBe('editing')

    // Recipe removed → its shot leaves the review; plain finish picks the editing review again.
    fs.writeFileSync(recipes, JSON.stringify({ square }))
    expect(run(repo, 'finish', '--no-open').status).toBe(0)
    expect(readReview()).toMatchObject({ status: 'pending', shots: [{ name: 'square' }] })

    // User judges in GitDiffer, presses Odeslat AI → wait delivers the batch once; git untouched.
    await saveReviewFeedback(repo, id, 'okraj taky', { square: { verdict: 'rejected', comment: 'ještě tmavší' } })
    expect((await sendFeedback(repo)).ok).toBe(true)
    const waited = run(repo, 'wait', '--timeout', '5')
    expect(waited.stdout).toMatch(/komentář k celku: "okraj taky"/)
    expect(waited.stdout).toMatch(/square: ODMÍTNUTO — "ještě tmavší"/)
    expect(run(repo, 'wait', '--timeout', '1').stdout).toMatch(/timeout/)
    expect(git(repo, 'rev-list', '--count', 'main')).toBe('1')

    // Rework on the same branch, re-shoot: old verdict cleared, back on main.
    expect(run(repo, 'revise', id).status).toBe(0)
    expect(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(branch)
    fs.writeFileSync(path.join(repo, 'color.txt'), '20')
    expect(run(repo, 'finish', '--shots', 'square', '--no-open').status).toBe(0)
    const revised = readReview()
    expect(revised).toMatchObject({ status: 'pending', feedback: {} })
    expect(revised.comment).toBeUndefined()
    expect(git(repo, 'rev-list', '--count', `main..${branch}`)).toBe('2')

    // Everything accepted → the AI merges (no upstream here, so no push).
    expect(run(repo, 'merge', id).stdout).toMatch(/sloučena do main, větev nemá upstream/)
    expect(fs.readFileSync(path.join(repo, 'color.txt'), 'utf8')).toBe('20')
    expect(git(repo, 'branch', '--list', 'review/*')).toBe('')
    expect(readReview().status).toBe('accepted')

    // Next task sees the past comments; drop throws the whole change away.
    const second = run(repo, 'start', 'Druhá změna')
    expect(second.stdout).toMatch(/ještě tmavší/)
    fs.writeFileSync(path.join(repo, 'color.txt'), '99')
    expect(run(repo, 'finish', '--shots', 'square', '--no-open').status).toBe(0)
    const secondId = second.stdout.match(/review (\S+) založena/)[1]
    expect(run(repo, 'drop', secondId).status).toBe(0)
    expect(fs.readFileSync(path.join(repo, 'color.txt'), 'utf8')).toBe('20')
    expect(git(repo, 'branch', '--list', 'review/*')).toBe('')
  }, 60000)
})
