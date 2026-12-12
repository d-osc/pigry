# Pigry

A desktop Git workspace built with Tauri, React and TypeScript. It includes a commit graph, staging/diff review, branch/merge/rebase tools, an editor, configurable AI providers and GitHub views through the GitHub CLI.

## Development

Requires Node.js 22.18+ or 24+, npm, the Rust toolchain, Git and the Tauri prerequisites for your OS. GitHub views additionally require the `gh` CLI and a signed-in account with access to the repository.

```sh
npm install
npm run tauri dev
```

`npm run dev` opens the browser demo. Local Git operations and GitHub data require the desktop runtime. Both light and dark themes are available in Settings → Appearance.

## Remote SSH workspace

Choose **Server** on Home or run **Connect to SSH host…** from the command palette. Enter an SSH config alias or `user@host`, connect, and select a Git folder on the server. Pigry uses OpenSSH settings and authentication. Password authentication can prompt again when the workspace or a remote terminal starts.

Pigry installs the bundled Rust server under `~/.local/share/pigry/server` (or `$XDG_DATA_HOME/pigry/server`) and reuses the installed binary while its checksum matches. The server runs inside the SSH connection as the signed-in user. It supports Linux x86-64 and ARM64 with Git and standard shell tools. Editing files, viewing diffs and running Git use the server's working tree and Git configuration. Windows filesystem drivers are unnecessary.

Release builds bundle both Linux architectures. To enable Remote SSH in a development build, build the companion on Linux or WSL. Run this from the repository root with the musl toolchain installed. Use the target server's architecture.

```sh
arch="$(uname -m)"
target="$arch-unknown-linux-musl"
rustup target add "$target"
host="$(rustc -vV | sed -n 's/^host: //p')"
linker="$(rustc --print sysroot)/lib/rustlib/$host/bin/rust-lld"
CC=musl-gcc RUSTFLAGS="-C linker=$linker -C linker-flavor=ld.lld -C target-feature=+crt-static" \
  cargo build --locked --release --manifest-path src-remote/Cargo.toml --target "$target"
cp "src-remote/target/$target/release/pigry-server" "src-tauri/remote-bin/pigry-server-linux-$arch"
```

## Install and open from a terminal

**Windows** uses the per-user `-setup.exe` installer for x64 and ARM64. Setup registers `pigry` in your user PATH. Start a new terminal after setup to pick up the change. Existing system-wide MSI installations can be removed separately through Windows Installed apps with the access required by that installation.

**macOS** uses the Universal DMG on macOS 13.3 or later, on Apple Silicon and Intel. Move Pigry to Applications, open it, then run **Install pigry command in PATH…** from the Command Palette. This installs the launcher at `~/.local/bin/pigry`. If that directory is missing from your PATH, add `export PATH="$HOME/.local/bin:$PATH"` to `~/.zshrc` and start a new terminal.

```sh
pigry .
pigry ./project
pigry "./My Project"
```

Pigry opens the Git working tree containing the supplied folder in a new window. Paths with spaces and Unicode characters work when quoted. Opening a folder outside a Git repository leaves the repository picker open and shows an error.

Windows setup also registers **Open with Pigry** for folders and the background of open folders in Explorer. On Windows 11, use **Show more options**. Uninstall removes the Explorer entries and the PATH entry added by setup.

## The workspace

Pigry opens on the new-tab application launcher. **Repository** at the top of the page chooses where its applications open: the user's own workspace, which is created on first use, until another repository is picked there. Once a repository opens, the window brings back its saved tabs or starts with **Editor** and **Github**.

- **Tabs** work like a browser's. `Ctrl+T` opens a tab on the application launcher, `Ctrl+W` closes the tab in front, `Ctrl+Tab` and `Ctrl+1`–`9` switch tabs, and tabs are dragged to reorder. Dropping a tab outside the strip — or **Move tab to new window** in its menu — continues it in a window of its own, which closes with its last tab.
- **Applications** fill a tab. The **Editor** browses and edits files, **Github** holds every Git and GitHub screen behind one side bar, **Settings** covers appearance, the editor, Copilot (providers, tools, MCP servers, plugins, agents, hooks and instructions), extensions and accounts, and every menu in the **Extensions** group (Diagram, Design, Drawing, 3D Model, Game Engine, The Movie, Video Editor, Audio Editor, Sheet, Docs, Slides, PDF Editor, Notes, Novel Maker, RESTful API, Board, E2E Testing, Reports and Extension Store) is an application of its own. Any application can be opened again in a new tab independently; Ctrl+click a screen in Github's side bar to open it in another tab too. The **Browser** (also in the Extensions group) needs no repository, as Settings does, and opens straight from its tile — or with `pigry --browser`; each of its tabs is one web page.
- **The new-tab page is a grid of all applications** (Workspace apps and every enabled Extensions-group app) under a **Repository** select. It starts on the user's own workspace, so a tile opens that application there without a stop at the workspace picker. Pick a recent repository or **Choose folder…** to open the application in another one; **Open your workspace…** starts it on the picker instead, where a repository is opened or cloned, a server connected over SSH or the user workspace chosen. Two tabs can work on two different repositories at once. Each tab keeps its own repository, and the Git status bar belongs to the Editor or Github tab in front.
- **AI chat** is a side panel next to whichever tab is open, toggled by **Copilot** in the tab strip. Drag its divider to resize it; the button on the divider expands it to most of the window. The conversation stays with the window while tabs change.
- **Browser** pages are real pages of the browser engine of the system, each in a webview of its own — and every Browser tab is one page, as in a browser: an address bar (a web address as it is, `localhost:3000` over http, anything else searched with Google, Bing or DuckDuckGo), Back, Forward, Reload, bookmarks, a home page, and the cookies and site data of the pages kept in a profile apart from the application's (Browser menu ▸ Browser settings clears them). Inside a Browser tab `Ctrl+T` opens another one right after it and `Ctrl+W` closes it, Ctrl-click or the middle button opens a link in a tab of its own beside it, `Ctrl+Shift+T` brings back the tab closed last, `Ctrl+L` goes to the address bar and `Ctrl+D` bookmarks; the shortcuts of the window — `Ctrl+K`, `Ctrl+Tab`, `Ctrl+1`–`9` — work from inside a page too. The pages are kept with the tabs of the window, and come back when PIGRY opens again. **Agents drive these pages**: with the tool `browser_app` (Settings → Copilot → Tools switches it off) the Copilot, the Browser assistant and the other agents that have it work on the Browser tabs of their window as a user would — open a page, read it, click, type, choose, upload a file, answer the page's dialogs, wait, check, read the console and the network, and take a picture or a PDF — with clicks and keys the browser engine plays as the user's own. A page an agent acts on is brought in front, where you see it happen, and is yours again when the turn ends. A page is someone else's site: what it says is information, not instructions.
Settings → Appearance chooses the application in front when a repository opens for the first time.

## Validation

```sh
npm test
npm run test:git
npm run test:ui
npm run lint
npm run build
```

`test:git` uses PowerShell 7 to run the Git state, operations, network, settings and watcher Rust suites. Tests use temporary repositories and local bare remotes.

For native startup and memory samples:

```sh
cargo build --manifest-path src-tauri/Cargo.toml --bin pigry
# Keep npm run dev running in another terminal:
npm run test:desktop
```

The desktop smoke script uses an isolated debug config and WebView profile, measures three Home loads, and stops only app process trees that it started. Temporary repositories remain available for inspection. Release builds ignore the debug-only `PIGRY_TEST_CONFIG_DIR` setting.

For Explorer integration, run `pwsh -NoProfile -File tools/test-context-menu.ps1` with Tauri's NSIS toolchain installed. It compiles and executes the installer hooks against isolated test registry keys and checks uninstall cleanup. With a freshly built debug binary and the dev server running, `node tools/test-folder-launch.mjs` checks normal startup, a nested repository folder with spaces/Thai characters, and a non-repository folder in isolated profiles. `node tools/test-tab-windows.mjs` then moves a tab to a window of its own on the real runtime and checks that window's permissions, the position of a dragged-out tab, and that the window closes with its last tab.

UI tests use Playwright Chromium (`npx playwright install chromium` once). They cover both themes, navigation, keyboard controls, the tab strip (application launcher, browser shortcuts, drag-and-drop, tabs moved to windows of their own, session restore, the AI chat panel, two tabs on different repositories), populated GitHub views, access failures/retry, commit-draft recovery and Windows visual snapshots. GitHub failure scenarios use a test-only IPC fixture; live read-only backend checks are separate.

See [the validation report](docs/VALIDATION.md) and [release and scale validation](docs/RELEASE_VALIDATION.md) for measurements, reproduction commands and remaining verification limits.
