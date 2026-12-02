# Zpráva o reverzním inženýrství GitHub Desktopu (`3.7.1`) pomocí REA

Tento dokument shrnuje výsledky statického reverzního inženýrství oficiální zkompilované distribuce **GitHub Desktop 3.7.1** pomocí nástroje **`morluto/rea`** (`rea-agents@6.7.0`) a definuje přesnou architekturu ořezané aplikace **GitDiffer**.

---

## 1. Zdroj a parametry analýzy REA

- **Analyzovaný balík:** `GitHubDesktop-3.7.1-x64-full.nupkg` (`288 657 954` B), rozbaleno `976` souborů z `lib/net45/resources/app/`.
- **Nástroj:** `rea-agents@6.7.0` (`analyze-javascript-application` + `inspect-analysis-view`), spuštěno na Node `v24.18.0` (pozn.: `rea-agents@7.0.0` vyžaduje Node `^24.22.1`, proto byla použita kompatibilní verze `6.7.0`).
- **SHA-256 kořenového artefaktu (`app/`):** `8e54923b03fc84e0895bfe2fcf528658788585b398bb5f70974ca10fada136fc`
- **Hlavní Evidence ID (main proces a pomocné JS moduly):** `ev_ea8e839be8677251ce4574be9807027eeb5b97dc9c9a6c7305c04d8fec57571b`
- **Souhrnná Evidence ID (`inspect_analysis_view`):** `ev_a976ca05046aadf529de99cccf3c31032893a3db7be9a27cb9732282c78304a5` (uloženo v [rea-main-summary.json](file:///c:/Users/mvystavel/Grav-Projekty/GitDiffer/docs/rea-main-summary.json) a konsolidováno v [rea-summary.json](file:///c:/Users/mvystavel/Grav-Projekty/GitDiffer/docs/rea-summary.json))
- **Analyzované soubory v main běhu:** `package.json`, `index.html`, `main.js`, `cli.js`, `highlighter.js`, `140.js`, `174.js`, `429.js`, `578.js` (`7` parsovaných JS souborů, `90 367` AST uzlů, `133` modulů, `407` nálezů, `295` `javascript-module` uzlů, `0` parse chyb).
- **Analýza `renderer.js` (`4 067 559` B):** Plný webpack bundle UI překročil nastavený limit `120 000` ms (`provider_timeout`) po projití `905 765` AST uzlů a `730` modulů, nicméně vrátil `partial_observation` (`ev_9f32f5024c8c6e96351de80600803fd8c639bca05794f97f9006a46ae078fb4e`). Doplňkové UI rozměry, layoutové třídy a design tokeny byly extrahovány přímo z rozbalených artefaktů `renderer.css`, `index.html`, `package.json` a `main.js`.

---

## 2. Zjištěná Electron architektura GitHub Desktopu

1. **Vstupní body (`package.json` a `index.html`):**
   - `name`: `"desktop"`, `productName`: `"GitHub Desktop"`, `version`: `"3.7.1"`
   - `electron-main`: `"./main.js"` (`mechanism: "package.json:main"`)
   - `electron-renderer`: `"index.html"` (`mechanism: "html-script-entrypoint"`, načítá `renderer.js` a `renderer.css` do `<div id="desktop-app-container"></div>`)
2. **Konfigurace hlavního okna (`BrowserWindow` v `main.js`):**
   - Minimální rozměry: `minWidth: 960`, `minHeight: 660` (při prvním spuštění používá výchozí rozměr přes window-state správce, v GitDifferu `1280x800` s `minWidth: 960`, `minHeight: 660`).
   - Původní GitHub Desktop používá `nodeIntegration: true`, `contextIsolation: false`, `frame: false` a crash okno `600x500`.
   - **Vylepšení v GitDifferu:** Bezpečnější konfigurace `contextIsolation: true`, `nodeIntegration: false`, komunikace výhradně přes `contextBridge` (`electron/preload.ts`), se standardním rámem okna a nativním aplikačním menu.
3. **Nativní binární addony a podsystémy v původním balíku (odstraněno v GitDifferu):**
   - `keytar.node` (systémová klíčenka pro OAuth tokeny), `koffi.node`, `registry.node`, `fs_admin.node`, `windows-argv-parser.node`, `desktop-notifications.node`, `printenvz.exe`, `process-proxy.exe`, `copilot/` (`msal-node-runtime.node`, `dpapi.node`, `runtime.node`), `crash.html` / `crash.js`.
   - GitDiffer je nepotřebuje — veškerá git práce běží přes systémové `git.exe` (`execFile`) a existující uživatelskou SSH/credential konfiguraci.
4. **Identifikované IPC kanály / události v `main.js`:**
   - `renderer-ready`, `menu-event`, `show-changes`, `show-history`, `show-branches-list`, `show-repository-list`, `open-external`, `open-repository`, `show-stashed-changes`, `open-pull-request`, `show-preferences`, `show-repository-settings`, `open-in-copilot-app`, `show-worktrees`.

---

## 3. Extrahované designové tokeny a rozměry UI (`renderer.css`, `renderer.js`)

Z `renderer.css` (`382 548` B) byly extrahovány přesné CSS custom properties pro **Light theme (`:root`)** a **Dark theme (`body.theme-dark`)**:

### Klíčové rozměry a layoutové kontejnery
- `#desktop-app-container`: `width: 100%; height: 100%; overflow: hidden`
- `#desktop-app-contents`: `display: flex; flex-direction: column; flex: 1 1 auto; height: 100%; min-height: 0`
- `#desktop-app-toolbar`: `height: var(--toolbar-height)` (`50px`), `display: flex; flex-direction: row`
- `#repository-sidebar`: výchozí šířka z `renderer.js` `sidebarWidth = 250px` (minimum `220px`), `display: flex; flex-direction: column; border-right: 1px solid var(--box-border-color)`
- `.tab-bar`: výška položky `--tab-bar-height: 29px`, dva taby vedle sebe
- `#history`: 3-sloupcové rozložení (seznam commitů v sidebaru → seznam souborů v commitu `.file-list` + `.commit-summary` → `.diff-container`)
- `.diff-container .header`: sticky hlavička souboru s barvou `--box-alt-background-color` a spodním okrajem `1px solid var(--diff-border-color)`
- `.side-by-side-diff-container`: `--width-line-number: 55px`, standardní diff gutter `--diff-line-number-column-width: 50px`
- Typografie: `--font-family-sans-serif: system-ui, sans-serif, Apple Color Emoji, Segoe UI...`, `--font-family-monospace: SFMono-Regular, Consolas, Liberation Mono, Menlo, monospace...`, `--font-size: 12px`, `--font-size-sm: 11px`, `--font-size-md: 14px`

### Paleta barev (`body.theme-dark` vs `:root` Light)
| Token | Dark (`body.theme-dark`) | Light (`:root`) |
|---|---|---|
| `--background-color` | `#24292e` | `#fff` |
| `--box-background-color` | `#1d2125` | `#fff` |
| `--box-alt-background-color` | `#2b3137` | `#f6f8fa` |
| `--box-border-color` | `#141414` | `#e1e4e8` |
| `--toolbar-background-color` | `#1d2125` | `#24292e` |
| `--text-color` | `#f6f8fa` | `#24292e` |
| `--text-secondary-color` | `#959da5` | `#6a737d` |
| `--box-selected-active-background-color` | `#0366d6` | `#0366d6` |
| `--color-new` / `--color-deleted` / `--color-modified` / `--color-renamed` | `#28a745` / `#d73a49` / `#dbab09` / `#0366d6` | `#22863a` / `#cb2431` / `#aa8507` / `#0366d6` |
| `--diff-add-background-color` / `inner` / `gutter` | `#113a1b` / `#22863a` / `#0b2611` | `#e6ffed` / `#acf2bd` / `#cdffd8` |
| `--diff-delete-background-color` / `inner` / `gutter` | `#450c0f` / `#b31d28` / `#2f090a` | `#ffeef0` / `#fdb8c0` / `#ffdce0` |
| `--diff-hunk-background-color` / `gutter` | `#1d2125` / `#171a1d` | `#f1f8ff` / `#dbedff` |

---

## 4. Mapování původního UI GitHub Desktopu na GitDiffer

| Pozice v původním UI | Odstraněné funkce | Nová / ponechaná funkce v GitDifferu |
|---|---|---|
| **Toolbar Slot 1** (`Current repository`) | GitHub OAuth, klonování přes GH API, zakládání repo, tutorial repo, Copilot | **Current repository** dropdown: správa lokálních repozitářů (`+ Add local repository`), vyhledávání, odebrání; u každého repa ikona automaticky detekovaného provideru (**GitHub** / **GitLab** / **Local**) a slug (`owner/repo` nebo `group/subgroup/repo`). |
| **Toolbar Slot 2** (`Current branch`) | Záložka `Pull Requests`, vytváření/mazání/merge/rebase větví, stash | **Current branch** dropdown: filtrování a přepínání lokálních i remote větví (`git switch` / `git switch --track`), indikátor aktuální větve a `↑ahead ↓behind`, varování při blokujících necommitnutých změnách. |
| **Toolbar Slot 3** (`Fetch / Push / Pull origin`) | GitHub OAuth, Push/Pull akce, Publish, PR/CI statusy | **Auto-detekovaný Remote & Provider (GH/GL)**: ukazuje ikonu **GitHub** nebo **GitLab**, název detekovaného push remote a `slug`. Hlavní klik provede `git fetch <remote> --prune`. Šipka otevře foldout s přesným vysvětlením *z jakých git souborů/reflogů byl remote rozpoznán*, přepínačem mezi všemi remotes repa a odkazem **Open on GitHub / GitLab**. |
| **Sidebar Tab 1** (místo `Changes`) | Staging checkboxy, commit formulář, undo, discard, co-authors, stash | **Branch Diff** (diff na úrovni větví): nahoře výběr `Base` a `Compare` větve, prohození `⇄`, rychlé presety (proti výchozí větvi / proti tracking větvi), přepínač `...` vs `..` a filtr souborů; uprostřed seznam změněných souborů; dole místo commit boxu **Branch Diff Summary** (počet commitů, souborů, `+N -M`, přepnutí na Compare větev, Compare odkaz na GH/GL). |
| **Sidebar Tab 2** (`History` — ponecháno) | Revert, cherry-pick, squash, reorder, amend, GH avatary | **History** (diff na úrovni commitů): vyhledávání commitů, `HEAD`/remote ref štítky, single-select i multi-select rozsahu (Shift/Ctrl+klik), Load more; vedle hlavička commitu/rozsahu s odkazem na GH/GL a seznam změněných souborů. |
| **Pravý hlavní panel** (`Diff`) | Staging jednotlivých řádků/hunků, Discard hunk | **Identický Diff Viewer**: sticky hlavička souboru (`+N -M`, přejmenování), přepínač **Unified / Split**, **Hide whitespace**, intraline zvýraznění slov, čísla řádků v gutteru, hunk hlavičky, ochrana pro binární/prázdné/velké soubory. |
