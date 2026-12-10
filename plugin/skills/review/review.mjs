#!/usr/bin/env node
// GitDiffer review: AI change on its own branch + before/after screenshots for GitDiffer.
// Usage:
//   node review.mjs start "<title>" [--no-push]
//   node review.mjs finish [<id>] [--shots a,b] [--no-open]
//   node review.mjs wait             (blocks until the user presses "Odeslat AI" in GitDiffer)
//   node review.mjs revise <id>      (rework rejected / commented screenshots on the same branch)
//   node review.mjs merge <id>       (everything accepted: merge into base, push if allowed)
//   node review.mjs drop <id>        (user wants the whole change gone)
// Data lives in <git-common-dir>/gitdiffer/ (never committed): recipes.json + reviews/<id>/.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodePng, diffImages } from './png.mjs'

class UserError extends Error {}

function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true })
  if (r.status !== 0) throw new UserError(`git ${args.join(' ')} selhal: ${(r.stderr || '').trim()}`)
  return r.stdout.trim()
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function sh(command, cwd, logFile) {
  const r = spawnSync(command, { cwd, shell: true, encoding: 'utf8', windowsHide: true, maxBuffer: 256 * 1024 * 1024 })
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}`
  if (logFile) fs.appendFileSync(logFile, `$ ${command}\n${output}\n`)
  if (r.status !== 0) {
    const tail = output.trim().split(/\r?\n/).slice(-15).join('\n')
    throw new UserError(`příkaz selhal (${r.status}): ${command}\n${tail}`)
  }
  return r.stdout ?? ''
}

function paths(cwd) {
  const repo = git(cwd, 'rev-parse', '--show-toplevel')
  const root = path.join(path.resolve(repo, git(repo, 'rev-parse', '--git-common-dir')), 'gitdiffer')
  return { repo, root, recipes: path.join(root, 'recipes.json'), reviews: path.join(root, 'reviews') }
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(value, null, 2))
}

function listReviews(p) {
  if (!fs.existsSync(p.reviews)) return []
  return fs
    .readdirSync(p.reviews)
    .map((id) => path.join(p.reviews, id, 'review.json'))
    .filter((f) => fs.existsSync(f))
    .map((f) => readJson(f))
}

function assertClean(repo) {
  const dirty = git(repo, 'status', '--porcelain')
  if (dirty) {
    throw new UserError(
      `pracovní strom není čistý (${dirty.split('\n').length} souborů). Ať uživatel změny commitne nebo odloží, pak start znovu.`,
    )
  }
}

// ---------- capture ----------

function findBrowser() {
  const candidates = [
    process.env.GITDIFFER_BROWSER,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ]
  const found = candidates.find((c) => c && fs.existsSync(c))
  if (!found) throw new UserError('nenašel jsem Edge ani Chrome; nastav GITDIFFER_BROWSER')
  return found
}

function adbPath() {
  if (process.env.ADB) return process.env.ADB
  const home = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT ||
    (process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk'))
  const exe = home && path.join(home, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb')
  return exe && fs.existsSync(exe) ? exe : 'adb'
}

function adb(recipe, args, opts = {}) {
  const full = [...(recipe.serial ? ['-s', recipe.serial] : []), ...args]
  const r = spawnSync(adbPath(), full, { windowsHide: true, maxBuffer: 128 * 1024 * 1024, ...opts })
  if (r.error) throw new UserError(`adb nejde spustit (${r.error.message}); nastav ADB nebo ANDROID_HOME`)
  if (r.status !== 0 && !opts.ignoreFail) throw new UserError(`adb ${args.join(' ')} selhal: ${String(r.stderr).trim()}`)
  return r.stdout
}

function androidDemoMode(recipe, on) {
  const demo = (...extra) =>
    adb(recipe, ['shell', 'am', 'broadcast', '-a', 'com.android.systemui.demo', ...extra], { ignoreFail: true })
  if (!on) return demo('-e', 'command', 'exit')
  adb(recipe, ['shell', 'settings', 'put', 'global', 'sysui_demo_allowed', '1'], { ignoreFail: true })
  demo('-e', 'command', 'enter')
  demo('-e', 'command', 'clock', '-e', 'hhmm', '1200')
  demo('-e', 'command', 'notifications', '-e', 'visible', 'false')
  demo('-e', 'command', 'battery', '-e', 'level', '100', '-e', 'plugged', 'false')
}

// Finds a UI node whose text, content-desc or resource-id contains `expected` and tells if it is on screen.
export function findVisibleNode(xml, expected, width, height) {
  for (const m of xml.matchAll(/<node\b[^>]*>/g)) {
    const node = m[0]
    const attr = (name) => (node.match(new RegExp(`${name}="([^"]*)"`)) || [])[1] || ''
    if (![attr('text'), attr('content-desc'), attr('resource-id')].some((v) => v.includes(expected))) continue
    const b = attr('bounds').match(/\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/)
    if (!b) continue
    const [x1, y1, x2, y2] = b.slice(1).map(Number)
    if (x2 > Math.max(0, x1) && y2 > Math.max(0, y1) && x1 < width && y1 < height) return { x1, y1, x2, y2 }
  }
  return null
}

const PS_WINDOW = `
Add-Type @"
using System; using System.Runtime.InteropServices;
public class GdWin {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, int flags);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int a, out RECT r, int s);
  public struct RECT { public int L, T, R, B; }
}
"@
Add-Type -AssemblyName System.Drawing
[GdWin]::SetProcessDPIAware() | Out-Null
$p = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like "*$env:GD_TITLE*" -and (-not $env:GD_PROCESS -or $_.ProcessName -eq $env:GD_PROCESS) } | Select-Object -First 1
if (-not $p) { [Console]::Error.WriteLine("okno s titulkem '$env:GD_TITLE' nenalezeno"); exit 3 }
$h = $p.MainWindowHandle
# Restore without activating; PrintWindow renders the window itself, so other windows never end up in the shot.
if ([GdWin]::IsIconic($h)) { [GdWin]::ShowWindow($h, 4) | Out-Null; Start-Sleep -Milliseconds 500 }
$w = New-Object GdWin+RECT
[GdWin]::GetWindowRect($h, [ref]$w) | Out-Null
$f = New-Object GdWin+RECT
if ([GdWin]::DwmGetWindowAttribute($h, 9, [ref]$f, 16) -ne 0) { $f = $w }
$full = New-Object System.Drawing.Bitmap ($w.R - $w.L), ($w.B - $w.T)
$g = [System.Drawing.Graphics]::FromImage($full)
$hdc = $g.GetHdc()
$ok = [GdWin]::PrintWindow($h, $hdc, 2)
$g.ReleaseHdc($hdc)
if (-not $ok) { [Console]::Error.WriteLine("PrintWindow selhal"); exit 4 }
$crop = New-Object System.Drawing.Rectangle ($f.L - $w.L), ($f.T - $w.T), ($f.R - $f.L), ($f.B - $f.T)
$full.Clone($crop, $full.PixelFormat).Save($env:GD_OUT, [System.Drawing.Imaging.ImageFormat]::Png)
`

// Captures one recipe into `out`. Returns an optional note (e.g. expectText result).
function capture(recipe, out, repo, log) {
  if (recipe.launch) {
    fs.appendFileSync(log, `$ (launch) ${recipe.launch}\n`)
    const fd = fs.openSync(log, 'a')
    const child = spawn(recipe.launch, { cwd: repo, shell: true, detached: true, stdio: ['ignore', fd, fd], windowsHide: true })
    fs.closeSync(fd)
    child.unref()
  }
  if (recipe.wait) sleep(recipe.wait)
  let note = null
  if (recipe.type === 'web') {
    const [w, h] = String(recipe.size || '1280,800').split(',').map(Number)
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'gd-browser-'))
    try {
      const r = spawnSync(findBrowser(), [
        '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--mute-audio',
        `--user-data-dir=${profile}`, `--window-size=${w},${h}`,
        `--virtual-time-budget=${recipe.renderWait ?? 3000}`, `--screenshot=${out}`, recipe.url,
      ], { windowsHide: true, timeout: 120000 })
      if (r.error) throw new UserError(`prohlížeč selhal: ${r.error.message}`)
    } finally {
      fs.rmSync(profile, { recursive: true, force: true })
    }
  } else if (recipe.type === 'android') {
    for (const step of recipe.steps || []) {
      const pause = step.match(/^sleep (\d+)$/)
      if (pause) sleep(Number(pause[1]))
      else sh(`"${adbPath()}"${recipe.serial ? ` -s ${recipe.serial}` : ''} ${step}`, repo, log)
    }
    sleep(recipe.settle ?? 800)
    fs.writeFileSync(out, adb(recipe, ['exec-out', 'screencap', '-p']))
    if (recipe.expectText) {
      adb(recipe, ['shell', 'uiautomator', 'dump', '/sdcard/gd-ui.xml'])
      const xml = String(adb(recipe, ['exec-out', 'cat', '/sdcard/gd-ui.xml']))
      const { width, height } = decodePng(fs.readFileSync(out))
      const node = findVisibleNode(xml, recipe.expectText, width, height)
      note = node
        ? `"${recipe.expectText}" je na obrazovce`
        : `CHYBA: "${recipe.expectText}" na obrazovce není`
    }
  } else if (recipe.type === 'window') {
    const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', PS_WINDOW], {
      encoding: 'utf8', windowsHide: true, env: { ...process.env, GD_TITLE: recipe.title ?? '', GD_PROCESS: recipe.process ?? '', GD_OUT: out },
    })
    if (r.status !== 0) {
      throw new UserError(`screenshot okna selhal: ${(r.stderr || '').trim().split('\n')[0]} (výstup spouštění: ${log})`)
    }
  } else if (recipe.type === 'command') {
    sh(recipe.command.replaceAll('{out}', `"${out}"`), repo, log)
  } else {
    throw new UserError(`neznámý typ receptu "${recipe.type}" (web | android | window | command)`)
  }
  if (!fs.existsSync(out)) throw new UserError(`recept nevytvořil obrázek ${out}`)
  return note
}

function captureAll(names, recipes, phase, dir, repo) {
  const log = path.join(dir, `${phase}.log`)
  const prepared = new Set()
  const notes = {}
  const androids = names.map((n) => recipes[n]).filter((r) => r.type === 'android')
  for (const r of androids) androidDemoMode(r, true)
  try {
    for (const name of names) {
      const recipe = recipes[name]
      if (recipe.prepare && !prepared.has(recipe.prepare)) {
        sh(recipe.prepare, repo, log)
        prepared.add(recipe.prepare)
      }
      notes[name] = capture(recipe, path.join(dir, `${name}.${phase}.png`), repo, log)
    }
  } finally {
    for (const r of androids) androidDemoMode(r, false)
  }
  return notes
}

// ---------- launch GitDiffer ----------

function openGitDiffer(repo) {
  let command = process.env.GITDIFFER_EXE ? [process.env.GITDIFFER_EXE] : null
  const launchFile = path.join(os.homedir(), '.gitdiffer', 'launch.json')
  if (!command && fs.existsSync(launchFile)) command = readJson(launchFile).command
  if (!command || !fs.existsSync(command[0])) {
    return 'GitDiffer nenalezen (spusť ho jednou ručně, nebo nastav GITDIFFER_EXE)'
  }
  const child = spawn(command[0], [...command.slice(1), '--repo', repo], { detached: true, stdio: 'ignore' })
  child.unref()
  return 'otevřeno v GitDifferu'
}

// ---------- commands ----------

function parseArgs(argv) {
  const flags = {}
  const rest = []
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--shots' || argv[i] === '--timeout') flags[argv[i].slice(2)] = argv[++i]
    else if (argv[i].startsWith('--')) flags[argv[i].slice(2)] = true
    else rest.push(argv[i])
  }
  return { flags, rest }
}

// Last comments the user actually sent from GitDiffer (delivered feedback batches), newest first.
function pastComments(p) {
  const dir = path.join(p.root, 'feedback')
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.delivered'))
    .sort()
    .reverse()
    .flatMap((f) => readJson(path.join(dir, f)).reviews)
    .flatMap((r) => [
      ...(r.comment ? [`  - ${r.title}: "${r.comment}"`] : []),
      ...r.items.filter((i) => i.comment).map((i) => `  - ${r.title} / ${i.name} (${VERDICT[i.verdict] ?? 'komentář'}): "${i.comment}"`),
    ])
    .slice(0, 8)
}

const VERDICT = { accepted: 'PŘIJATO', rejected: 'ODMÍTNUTO' }

function start(cwd, title, flags) {
  if (!title) throw new UserError('chybí název změny: start "<název>"')
  const p = paths(cwd)
  assertClean(p.repo)
  const base = spawnSync('git', ['symbolic-ref', '--short', 'HEAD'], { cwd: p.repo, encoding: 'utf8' }).stdout.trim()
  if (!base) throw new UserError('HEAD není na větvi (detached); přepni na větev')
  if (base.startsWith('review/')) throw new UserError(`už jsi na review větvi ${base}; nejdřív finish`)
  const open = listReviews(p).find((r) => r.status === 'editing')
  if (open) throw new UserError(`review ${open.id} je rozpracovaná (větev ${open.branch}); dokonči ji finish, nebo ji zahoď: drop ${open.id}`)
  if (!fs.existsSync(p.recipes)) {
    throw new UserError(`chybí recepty: ${p.recipes} (formát viz SKILL.md); vytvoř je a spusť start znovu`)
  }
  const id = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15)
  const review = {
    id,
    title,
    status: 'editing',
    baseBranch: base,
    baseSha: git(p.repo, 'rev-parse', 'HEAD'),
    branch: `review/${id}`,
    push: !flags['no-push'],
    createdAt: new Date().toISOString(),
    shots: [],
  }
  git(p.repo, 'switch', '-c', review.branch)
  writeJson(path.join(p.reviews, id, 'review.json'), review)
  const past = pastComments(p)
  return [
    `review ${id} založena na větvi ${review.branch}. Udělej změnu, pak: finish`,
    ...(past.length ? ['Dřívější komentáře uživatele k AI změnám (ber je v potaz):', ...past] : []),
  ].join('\n')
}

// "Uprav to" from GitDiffer: continue on the same review branch, then finish again.
function revise(cwd, id) {
  const p = paths(cwd)
  const review = listReviews(p).find((r) => r.id === id)
  if (!review || review.status !== 'pending') throw new UserError(`review ${id} nečeká na úpravu`)
  assertClean(p.repo)
  git(p.repo, 'switch', '-q', review.branch)
  writeJson(path.join(p.reviews, id, 'review.json'), { ...review, status: 'editing' })
  return `jsi na ${review.branch}. Přepracuj odmítnuté a okomentované věci, přijaté nech být, pak: finish --shots <přepracované>`
}

function finish(cwd, flags, id) {
  const p = paths(cwd)
  const branch = git(p.repo, 'rev-parse', '--abbrev-ref', 'HEAD')
  const reviews = listReviews(p)
  const review = id
    ? reviews.find((r) => r.id === id)
    : reviews.find((r) => r.branch === branch && (r.status === 'editing' || r.status === 'pending')) ??
      reviews.find((r) => r.status === 'editing')
  if (!review || !['editing', 'pending'].includes(review.status)) {
    throw new UserError('nenašel jsem rozpracovanou review; nejdřív start (nebo finish <id>)')
  }
  const dir = path.join(p.reviews, review.id)
  const recipes = readJson(p.recipes)
  const own = review.shots.map((s) => s.name).filter((n) => recipes[n])
  const names = flags.shots ? flags.shots.split(',') : own.length ? own : Object.keys(recipes)
  const missing = names.filter((n) => !recipes[n])
  if (missing.length || !names.length) throw new UserError(`neznámé recepty: ${missing.join(', ') || '(žádné)'}`)

  if (branch !== review.branch) {
    if (git(p.repo, 'status', '--porcelain')) {
      throw new UserError(`necommitnuté změny jsou na větvi ${branch}, ne na ${review.branch}; přesuň je tam`)
    }
    git(p.repo, 'switch', '-q', review.branch)
  }
  if (git(p.repo, 'status', '--porcelain')) {
    git(p.repo, 'add', '-A')
    git(p.repo, 'commit', '-q', '-m', review.title)
  }
  if (git(p.repo, 'rev-list', '--count', `${review.baseBranch}..${review.branch}`) === '0') {
    throw new UserError('na review větvi není žádná změna')
  }

  // Ends on the base branch, so the next change can start while this one waits for the user.
  git(p.repo, 'switch', '-q', review.baseBranch)
  captureAll(names, recipes, 'before', dir, p.repo)
  git(p.repo, 'switch', '-q', review.branch)
  let notes
  try {
    notes = captureAll(names, recipes, 'after', dir, p.repo)
  } finally {
    git(p.repo, 'switch', '-q', review.baseBranch)
  }

  let problems = 0
  const fresh = names.map((name) => {
    const before = `${name}.before.png`
    const after = `${name}.after.png`
    const diff = diffImages(decodePng(fs.readFileSync(path.join(dir, before))), decodePng(fs.readFileSync(path.join(dir, after))))
    if (!diff.box || notes[name]?.startsWith('CHYBA')) problems++
    return { name, before, after, ...diff, note: notes[name] }
  })
  // Re-shot items lose their old verdict; untouched items (e.g. already accepted) keep theirs.
  // A shot whose recipe was deleted from recipes.json is dropped from the review.
  const shots = [...review.shots.filter((s) => !names.includes(s.name) && recipes[s.name]), ...fresh]
  const feedback = Object.fromEntries(Object.entries(review.feedback ?? {}).filter(([n]) => !names.includes(n)))
  // A shot that misses the change keeps the review "editing" (not judgeable) until the recipe is fixed.
  const { comment, commentAt, decidedAt, ...rest } = review
  writeJson(path.join(dir, 'review.json'), {
    ...rest,
    shots,
    feedback,
    status: problems ? 'editing' : 'pending',
    finishedAt: new Date().toISOString(),
  })

  const lines = fresh.map((s) => {
    const where = s.box ? `změněno ${s.changedPercent} % (x=${s.box.x} y=${s.box.y} w=${s.box.w} h=${s.box.h})` : 'ZMĚNA NENÍ VIDĚT'
    return `  ${s.name}: ${where}${s.note ? `; ${s.note}` : ''}`
  })
  const opened = problems ? 'GitDiffer neotvírám, dokud není změna vidět' : flags['no-open'] ? 'neotvírám' : openGitDiffer(p.repo)
  return { text: [`review ${review.id}: ${shots.length} screenshotů, ${opened}`, ...lines].join('\n'), problems }
}

// Blocks until the user presses "Odeslat AI" in GitDiffer, then prints that batch. Run it in the background.
function waitForFeedback(cwd, flags) {
  const p = paths(cwd)
  const dir = path.join(p.root, 'feedback')
  const deadline = Date.now() + Number(flags.timeout || 24 * 3600) * 1000
  for (;;) {
    const batches = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort() : []
    if (batches.length) {
      const lines = ['Zpětná vazba z GitDifferu:']
      for (const f of batches) {
        for (const r of readJson(path.join(dir, f)).reviews) {
          lines.push(`review ${r.id} "${r.title}":`)
          if (r.comment) lines.push(`  komentář k celku: "${r.comment}"`)
          for (const i of r.items) {
            lines.push(`  ${i.name}: ${VERDICT[i.verdict] ?? 'BEZ VERDIKTU'}${i.comment ? ` — "${i.comment}"` : ''}`)
          }
          if (r.unjudged.length) lines.push(`  zatím neohodnoceno: ${r.unjudged.join(', ')}`)
        }
        fs.renameSync(path.join(dir, f), path.join(dir, f.replace(/\.json$/, '.delivered')))
      }
      return lines.join('\n')
    }
    if (Date.now() > deadline) return 'uživatel nic neodeslal (timeout)'
    sleep(2000)
  }
}

// All screenshots accepted: merge into the base branch (+ push when allowed), delete the review branch.
function merge(cwd, id) {
  const p = paths(cwd)
  const review = listReviews(p).find((r) => r.id === id)
  if (!review || review.status !== 'pending') throw new UserError(`review ${id} nečeká na sloučení`)
  assertClean(p.repo)
  git(p.repo, 'switch', '-q', review.baseBranch)
  const ff = spawnSync('git', ['merge', '--ff-only', review.branch], { cwd: p.repo, encoding: 'utf8' })
  if (ff.status !== 0) {
    const m = spawnSync('git', ['merge', '--no-edit', review.branch], { cwd: p.repo, encoding: 'utf8' })
    if (m.status !== 0) {
      spawnSync('git', ['merge', '--abort'], { cwd: p.repo })
      throw new UserError(`sloučení do ${review.baseBranch} má konflikt, nic jsem nezměnil`)
    }
  }
  git(p.repo, 'branch', '-q', '-d', review.branch)
  let pushed = 'bez pushe (--no-push)'
  if (review.push) {
    const upstream = spawnSync('git', ['rev-parse', '--abbrev-ref', '@{u}'], { cwd: p.repo, encoding: 'utf8' })
    if (upstream.status !== 0) pushed = 'větev nemá upstream, nepushnuto'
    else {
      const r = spawnSync('git', ['push'], { cwd: p.repo, encoding: 'utf8' })
      pushed = r.status === 0 ? 'pushnuto' : `push selhal: ${r.stderr.trim()}`
    }
  }
  writeJson(path.join(p.reviews, id, 'review.json'), { ...review, status: 'accepted' })
  return `review ${id} sloučena do ${review.baseBranch}, ${pushed}`
}

// The user wants the whole change gone: delete the review branch, nothing reaches the base branch.
function drop(cwd, id) {
  const p = paths(cwd)
  const review = listReviews(p).find((r) => r.id === id)
  if (!review || !['pending', 'editing'].includes(review.status)) throw new UserError(`review ${id} už je vyřízená`)
  if (git(p.repo, 'rev-parse', '--abbrev-ref', 'HEAD') === review.branch) {
    assertClean(p.repo)
    git(p.repo, 'switch', '-q', review.baseBranch)
  }
  spawnSync('git', ['branch', '-D', review.branch], { cwd: p.repo })
  writeJson(path.join(p.reviews, id, 'review.json'), { ...review, status: 'rejected' })
  return `review ${id} zahozena`
}

function main() {
  const [cmd, ...argv] = process.argv.slice(2)
  const { flags, rest } = parseArgs(argv)
  try {
    if (cmd === 'start') console.log(start(process.cwd(), rest.join(' '), flags))
    else if (cmd === 'revise') console.log(revise(process.cwd(), rest[0]))
    else if (cmd === 'merge') console.log(merge(process.cwd(), rest[0]))
    else if (cmd === 'drop') console.log(drop(process.cwd(), rest[0]))
    else if (cmd === 'wait') console.log(waitForFeedback(process.cwd(), flags))
    else if (cmd === 'finish') {
      const { text, problems } = finish(process.cwd(), flags, rest[0])
      console.log(text)
      if (problems) {
        console.log('Uprav recept (jiná obrazovka, scroll, expectText) a spusť finish znovu.')
        process.exitCode = 2
      }
    } else {
      console.log('použití: review.mjs start "<název>" [--no-push] | finish [<id>] [--shots a,b] [--no-open] | wait [--timeout s] | revise <id> | merge <id> | drop <id>')
      process.exitCode = 1
    }
  } catch (err) {
    console.error(err instanceof UserError ? `chyba: ${err.message}` : err)
    process.exitCode = 1
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
}
