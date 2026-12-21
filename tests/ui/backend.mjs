import { demoAppState, demoHistory, demoTree, demoFileContent, demoStats, demoCommitDetail } from '../../src/lib/demoWorkspace.ts';

/** Test-only IPC boundary. No test hook or fake backend is shipped in the app.
 *  `launch` is what the command line asked for (`pigry [<folder>] [--<application>]`, as the backend
 *  reads it); `failures` makes commands fail from the very first call, before a test can reach them;
 *  `tabDrag` is a backend that follows a dragged tab from window to window — the test then plays
 *  it, emitting its events. */
export async function installBackend(page, { entries, extraRepos = [], incoming = [], branchComparison, branchHistory = demoHistory, duplicateMatches = {}, duplicateConflicts = {}, clean = false, outgoing = null, behind = 0, files = null, launch = null, failures = {}, tabDrag = false } = {}) {
  const state = structuredClone(demoAppState);
  state.activePath = '/fixtures/workspace';
  state.recent = [state.activePath, ...extraRepos.map((repo) => repo.path)];
  state.repository.localPath = state.activePath;
  for (const branch of state.repository.branches) {
    branch.oid = demoHistory.commits.find(commit => commit.refs.includes(branch.name))?.oid ?? null;
  }
  const changedFile = { id: 'fixture.txt:unstaged', path: 'fixture.txt', name: 'fixture.txt', directory: '', status: 'M', additions: 1, deletions: 1, staged: false, untracked: false };
  // The files with uncommitted changes: one by default, none when clean, or those given.
  state.repository.files = files ?? (clean ? [] : [changedFile]);
  // Unpushed commits (oldest first) for Push Commits; HEAD is the newest.
  if (outgoing) {
    state.repository.headOid = outgoing.at(-1)?.oid ?? state.repository.headOid;
    state.repository.upstream = { name: 'origin/main', ahead: outgoing.length, behind };
  }
  const detail = demoCommitDetail(demoHistory.commits[0].oid);
  // Context-wide: a detached tab opens a window of its own, which the
  // browser preview stands in with a popup that must see the same backend.
  await page.context().addInitScript(({ state, history, tree, extraRepos, content, stats, detail, incoming, branchComparison, branchHistory, duplicateMatches, duplicateConflicts, changedFile, outgoing, launch, failures, tabDrag }) => {
    // The open repository is backend state, shared by every window.
    const isOpen = () => localStorage.getItem('test:repository-open') === '1';
    let activeRepoPath = state.activePath;
    const repoMap = new Map(extraRepos.map((repo) => [repo.path, repo]));
    const payloadFor = (path) => {
      const target = path || state.activePath;
      activeRepoPath = target;
      const extra = repoMap.get(target);
      if (!extra) return structuredClone(state);
      return {
        ...structuredClone(state),
        activePath: extra.path,
        repository: {
          ...structuredClone(state.repository),
          name: extra.name,
          localPath: extra.path,
          organization: extra.organization ?? '',
        },
      };
    };
    // The Pigry user's folders are named by the gh login (test:gh-login in localStorage); the
    // computer account of the test machine is `tester`, with a workspace of its own.
    const userProfile = () => {
      const login = localStorage.getItem('test:gh-login');
      const username = login ? login.toLowerCase() : 'tester';
      const storagePath = `/home/tester/.pigry/users/${username}`;
      const computerStoragePath = '/home/tester/.pigry/users/tester';
      return {
        login, username, storagePath, workspacePath: `${storagePath}/workspace`,
        computerUsername: 'tester', computerStoragePath, computerWorkspacePath: `${computerStoragePath}/workspace`,
      };
    };
    // Each of the two is a repository of its own, like one on disk from its first use on.
    for (const path of [userProfile().workspacePath, userProfile().computerWorkspacePath]) {
      if (!repoMap.has(path)) repoMap.set(path, { path, name: 'workspace', entries: ['README.md'] });
    }
    let sshConnection = null;
    let sshPath = null;
    let workspace = null;
    let setupId = 271;
    let incomingCommits = [];
    let outgoingCommits = outgoing ? [...outgoing] : null;
    // Undo/drop snapshots keyed by the HEAD they produced, for Redo.
    const undoSnapshots = new Map();
    let rewriteSeq = 0;
    const moveHead = (newHead, commits, staged) => {
      const repo = state.repository;
      if (repo.rebaseInProgress) throw 'Finish or abort the merge, rebase, cherry-pick or revert in progress before you undo commits.';
      undoSnapshots.set(newHead, { oldHead: repo.headOid, commits: outgoingCommits, files: repo.files });
      const oldHead = repo.headOid;
      const count = outgoingCommits.length - commits.length;
      outgoingCommits = commits;
      repo.headOid = newHead;
      repo.upstream.ahead = commits.length;
      repo.files = [...repo.files, ...staged];
      return { change: { oldHead, newHead, count }, state: structuredClone(state) };
    };
    // Staging and unstaging: the files of the given paths change group; a file staged twice is one file.
    const setStaged = (paths, staged) => {
      const wanted = new Set(paths ?? state.repository.files.map((file) => file.path));
      const next = state.repository.files.map((file) => wanted.has(file.path)
        ? { ...file, id: `${file.path}:${staged ? 'staged' : 'unstaged'}`, staged }
        : file);
      state.repository.files = [...new Map(next.map((file) => [file.id, file])).values()];
      return structuredClone(state);
    };
    const callbacks = new Map();
    const eventHandlers = new Map();
    let callbackId = 0;
    // App-owned files (.pigry/…) written during the test are read back as written,
    // so an application can reopen what it just saved.
    const written = new Map();
    // Other files of the repository a test puts there or an application writes as binary — a PDF, in
    // particular: `window.testBackend.file(path)` reads one, `.file(path, base64)` puts one there. They
    // are part of the working tree from then on.
    const disk = new Map();
    const control = {
      failures: { ...failures }, calls: [], settled: [], delay: {}, commitFails: false, mcpClis: ['claude', 'codex'], mcpAnswers: {},
      // The pages of the Browser application, by id: the address their webview is at and whether it is shown.
      pages: new Map(),
      file: (path, data) => { if (data === undefined) return disk.get(path); disk.set(path, data); },
      // A text file of the working tree, with what it holds: the Search view searches these.
      text: (path, content) => { written.set(path, content); },
      // How many matches one search lists at the most — the backend's own limit, which no test
      // reaches: a test sets a number to see what the Search view says when the list is a subset.
      searchLimit: null,
    };
    // As the runtime delivers an event: to every listener when no window is named, otherwise to
    // the listeners of that window — and to those listening for everything, in whichever window
    // they are (which is why a window listens for its own events only).
    control.emit = (event, payload, target = null) => {
      for (const [id, own] of eventHandlers.get(event) ?? []) {
        if (target === null || own === null || own === target) callbacks.get(id)?.({ event, id, payload });
      }
    };
    // What an agent does with a page of the Browser (browser_agent_*): the page a tool works with is
    // an iframe of this page, standing where the engine's webview would be — the site the test gave
    // (agentSite), served for every address. What the engine would be asked is done there as it
    // would be: a script is run in the document, input is made the page's events with what the page
    // does by itself, and the dialogs of the page are answered for the agent while it works with it.
    const agent = { site: null, calls: [], console: [], network: [], dialogs: [], cookies: [], files: [], emulation: {}, nodes: 0 };
    control.agent = agent;
    const agentFrame = () => document.querySelector('iframe[data-agent-site]');
    const agentLoad = (url) => new Promise((done) => {
      let frame = agentFrame();
      if (!frame) {
        frame = document.createElement('iframe');
        frame.setAttribute('data-agent-site', '');
        frame.style.cssText = 'position:fixed;left:-4000px;top:0;width:800px;height:600px;border:0';
        document.body.appendChild(frame);
      }
      frame.onload = () => {
        const there = frame.contentWindow;
        // What the page prints is kept for the agent's console — once per console: a page loaded
        // again gets a new one, and what the hook put on its window does not carry over.
        for (const name of ['log', 'info', 'warn', 'error']) {
          if (there.console[name].__agent) continue;
          const own = there.console[name].bind(there.console);
          const kept = (...parts) => { own(...parts); agent.console.push(`[${name === 'info' ? 'log' : name}] ${parts.map(String).join(' ')}`); };
          kept.__agent = true;
          there.console[name] = kept;
        }
        // The agent works with the page: the document that came is answered for it too.
        if (agent.calls.some((call) => call.method === 'attach' && !agent.calls.some((other) => other.method === 'release' && other.params.id === call.params.id))) agentDialogs(agentFrame(), true);
        done(null);
      };
      frame.src = `/__agent_site__/?${encodeURIComponent(url)}`;
    });
    // As the engine answers a dialog while the agent works with the page (answer_dialog, in browser_agent.rs).
    const agentAnswer = (name, message) => {
      const armed = agent.dialogs.length ? agent.dialogs[0] : null;
      if (armed && !armed.all) agent.dialogs.shift();
      const accept = armed ? armed.accept : name === 'alert';
      const text = armed ? armed.text : '';
      agent.console.push(`[dialog] ${name}: ${message}`);
      agent.console.push(`[dialog] →${name === 'prompt' && accept ? ` answered ${JSON.stringify(text)}` : accept ? ' OK' : ' dismissed'}`);
      return name === 'confirm' ? accept : name === 'prompt' ? (accept ? text : null) : undefined;
    };
    const agentDialogs = (frame, on) => {
      const there = frame.contentWindow;
      if (on) {
        there.__dialogs = { alert: there.alert, confirm: there.confirm, prompt: there.prompt };
        there.alert = (message) => agentAnswer('alert', String(message));
        there.confirm = (message) => agentAnswer('confirm', String(message));
        there.prompt = (message) => agentAnswer('prompt', String(message));
      } else if (there.__dialogs) {
        Object.assign(there, there.__dialogs);
        delete there.__dialogs;
      }
    };
    // Plays input on the page as the engine would, with what the page then does by itself: a press
    // gives the focus, a click on a submit button sends its form (the click's own doing), Enter in
    // a field the same, Tab moves the focus, and text goes in where the caret is.
    const agentPlay = (events) => {
      const frame = agentFrame();
      if (!frame) throw 'the page could not be reached';
      const there = frame.contentWindow;
      const doc = there.document;
      const mouse = (type, event, extra = {}) => new MouseEvent(type, {
        bubbles: true, cancelable: true, view: there, clientX: event.x, clientY: event.y,
        button: event.button === 'right' ? 2 : event.button === 'middle' ? 1 : 0, ...extra,
      });
      const submit = (form) => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      const focusables = () => [...doc.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')];
      for (const event of events) {
        if (['move', 'down', 'up', 'wheel'].includes(event.t)) {
          const under = doc.elementFromPoint(event.x, event.y);
          if (!under) continue;
          if (event.t === 'wheel') doc.scrollingElement.scrollBy(event.dx ?? 0, event.dy ?? 600);
          else if (event.t === 'down') {
            under.dispatchEvent(mouse('mousedown', event));
            if (under.focus) under.focus({ preventScroll: true });
          } else if (event.t === 'up') {
            under.dispatchEvent(mouse('mouseup', event));
            if (event.button !== 'right' && event.button !== 'middle' && event.clicks !== 2) under.dispatchEvent(mouse('click', event, { detail: 1 }));
          } else under.dispatchEvent(mouse('mousemove', event));
        } else if (event.t === 'keydown' || event.t === 'keyup') {
          const target = doc.activeElement ?? doc.body;
          target.dispatchEvent(new KeyboardEvent(event.t, {
            key: event.key, code: event.code, bubbles: true, cancelable: true,
            ctrlKey: Boolean(event.mods & 2), altKey: Boolean(event.mods & 1), shiftKey: Boolean(event.mods & 8), metaKey: Boolean(event.mods & 4),
          }));
          if (event.t === 'keyup') continue;
          if (event.key === 'Enter' && target.form) submit(target.form);
          if (event.key === 'Tab') {
            const all = focusables();
            const at = all.indexOf(doc.activeElement);
            (all[at + (event.mods & 8 ? -1 : 1)] ?? all[0])?.focus();
          }
        } else if (event.t === 'text') {
          const target = doc.activeElement;
          if (target && typeof target.setRangeText === 'function') {
            target.setRangeText(event.text, target.selectionStart ?? target.value.length, target.selectionEnd ?? target.value.length, 'end');
            target.dispatchEvent(new Event('input', { bubbles: true }));
          }
        }
      }
      return events.length;
    };
    // Asks the engine's protocol of the page, and answers as the engine does (as JSON).
    const agentCall = async (method, call) => {
      const frame = agentFrame();
      if (!frame) throw 'the page could not be reached';
      const there = frame.contentWindow;
      if (method === 'Runtime.evaluate') {
        try {
          const value = await there.eval(call.expression);
          // What the engine holds for the tool is an element: it is known by an id, not by value.
          if (value instanceof there.Element) return JSON.stringify({ result: { type: 'object', subtype: 'node', objectId: `node-${agent.nodes += 1}` } });
          return JSON.stringify({ result: { type: value === null ? 'object' : typeof value, value } });
        } catch (error) {
          return JSON.stringify({ exceptionDetails: { text: 'Uncaught', exception: { description: String(error?.stack ?? error) } } });
        }
      }
      // A picture of one pixel, and the least there is of a PDF.
      if (method === 'Page.captureScreenshot') return JSON.stringify({ data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==' });
      if (method === 'Page.printToPDF') return JSON.stringify({ data: 'JVBERi0xLjQ=' });
      if (method === 'Page.getLayoutMetrics') return JSON.stringify({ contentSize: { width: 800, height: 600 } });
      if (method === 'Network.getCookies') return JSON.stringify({ cookies: agent.cookies });
      if (method === 'Network.setCookie') agent.cookies.push({ name: call.name, value: call.value ?? '', domain: 'site.test', path: '/' });
      if (method === 'Network.deleteCookies') agent.cookies = agent.cookies.filter((cookie) => cookie.name !== call.name);
      if (method === 'Network.clearBrowserCookies') agent.cookies = [];
      if (method === 'DOM.setFileInputFiles') agent.files = call.files;
      if (method.startsWith('Emulation.')) agent.emulation[method] = call;
      return '{}';
    };
    window.testBackend = control;
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      unregisterListener: (event, id) => eventHandlers.get(event)?.delete(id),
    };
    // A detached tab has a window of its own, `index.html?tab=…`, which the runtime labels `tab-N`.
    // Read when asked for: a popup's first document is made before its address is.
    const detached = () => new URLSearchParams(location.search).has('tab');
    window.__TAURI_INTERNALS__ = {
      get metadata() {
        const label = detached() ? 'tab-1' : 'main';
        return { currentWindow: { label }, currentWebview: { label, windowLabel: label } };
      },
      transformCallback: (fn) => { callbacks.set(++callbackId, fn); return callbackId; },
      unregisterCallback: id => callbacks.delete(id),
      convertFileSrc: path => path,
      invoke: async (cmd, args = {}) => {
        control.calls.push({ cmd, args });
        const delay = control.delay[`${cmd}:${args.number}`] ?? control.delay[cmd];
        if (delay) await new Promise(resolve => setTimeout(resolve, delay));
        control.settled.push({ cmd, args });
        if (control.failures[cmd]) throw control.failures[cmd];
        if (cmd === 'plugin:event|listen') {
          // What window the listener is for; a listener for everything has none.
          const handlers = eventHandlers.get(args.event) ?? new Map();
          const own = !args.target || args.target.kind === 'Any' ? null : args.target.label;
          handlers.set(args.handler, own);
          eventHandlers.set(args.event, handlers);
          return args.handler;
        }
        if (cmd.startsWith('plugin:')) return 1;
        switch (cmd) {
          case 'ai_chat': return {
            ok: true,
            status: 200,
            body: JSON.stringify({ choices: [{ message: { content: 'Test model reply' } }] }),
            error: '',
          };
          case 'pty_create_ssh':
            sshConnection = args;
            return { id: 271, label: 'SSH · ' + args.host, shellName: 'ssh' };
          case 'pty_create':
            return { id: ++setupId, label: 'Fixture shell', shellName: 'Fixture shell' };
          case 'pty_start_ssh_workspace':
            sshPath = args.path;
            return { id: ++setupId, label: 'PIGRY Server · ' + sshConnection.host, shellName: 'pigry-server' };
          case 'open_ssh_workspace': {
            const authority = `${sshConnection.username ? sshConnection.username + '@' : ''}${sshConnection.host}${sshConnection.port ? ':' + sshConnection.port : ''}`;
            workspace = {
              ...state,
              activePath: `ssh://${authority}${sshPath}`,
              repository: { ...state.repository, localPath: sshPath },
              sshWorkspace: { host: sshConnection.host, port: sshConnection.port, path: sshPath },
            };
            localStorage.setItem('test:repository-open', '1');
            return workspace;
          }
          case 'cancel_ssh_workspace_start': return null;
          case 'close_repository':
            workspace = null;
            localStorage.removeItem('test:repository-open');
            return { ...state, repository: null, activePath: null };
          case 'pty_kill': case 'pty_resize': case 'pty_write': return null;
          case 'get_app_state': return workspace ?? (isOpen() ? payloadFor(activeRepoPath) : { ...state, repository: null, activePath: null });
          case 'get_launch_request': return launch;
          case 'open_repository':
            workspace = null;
            localStorage.setItem('test:repository-open', '1');
            return payloadFor(args.path);
          case 'select_repository':
            workspace = null;
            return payloadFor(args.path);
          case 'pick_repository': {
            // The dialog closed without a folder.
            if (control.cancelPick) return null;
            workspace = null;
            localStorage.setItem('test:repository-open', '1');
            const chosen = control.nextPickPath ?? state.activePath;
            return payloadFor(chosen);
          }
          // Stands in for the native window of a detached tab: a browser tab
          // booted with the same `?tab=` query.
          case 'open_tab_window':
            window.open(`${window.location.pathname}?tab=${args.payload}`, '_blank');
            return 'tab-window';
          // A tab dragged out of its strip: followed only where the pointer can be read, as on
          // Windows. What it tells the windows is left to the test.
          case 'begin_tab_drag':
            if (!tabDrag) throw 'Dragging a tab to another window is not supported on this platform.';
            return null;
          case 'resolve_tab_drag': case 'answer_tab_drop': return null;
          case 'plugin:updater|check': return null;
          case 'refresh': return structuredClone(workspace ?? payloadFor(activeRepoPath));
          case 'stage_paths': return setStaged(args?.paths, true);
          case 'unstage_paths': return setStaged(args?.paths, false);
          case 'commit':
            if (control.commitFails) throw 'Pre-commit hook rejected the commit';
            state.repository.files = [];
            return { oid: '1234567890', state: structuredClone(state) };
          case 'start_commit_edit':
            state.repository.commitEdit = { oid: args.oid, branch: args.branch, editing: true };
            state.repository.rebaseInProgress = true;
            state.repository.currentBranch = 'HEAD';
            state.repository.headOid = args.oid;
            return structuredClone(state);
          case 'continue_commit_edit':
            state.repository.currentBranch = state.repository.commitEdit.branch;
            state.repository.commitEdit = null;
            state.repository.rebaseInProgress = false;
            state.repository.files = [];
            state.repository.headOid = 'e'.repeat(40);
            return structuredClone(state);
          case 'git_cli_status': return { found: true, version: 'git test' };
          case 'get_commit_history': return history;
          case 'get_branch_commits':
            if (!args?.limit || branchHistory.commits.length <= args.limit) return branchHistory;
            return { ...branchHistory, total: branchHistory.commits.length, truncated: true, commits: branchHistory.commits.slice(0, args.limit) };
          case 'get_commit_detail': return { ...detail, oid: args.oid };
          case 'get_file_tree': {
            const extra = repoMap.get(activeRepoPath);
            const base = extra ? { ...tree, entries: extra.entries } : tree;
            // What the test or an application wrote is in the tree too (the PDF Editor finds its drafts there).
            return { ...base, entries: [...new Set([...base.entries, ...disk.keys(), ...[...written.keys()].filter((path) => path.startsWith('.pigry/pdf/'))])] };
          }
          case 'read_worktree_file':
            return written.has(args.path)
              ? { content: written.get(args.path), path: args.path, binary: false, tooLarge: false, language: 'plaintext' }
              : { ...content, path: args.path };
          case 'read_binary_chunk': {
            const whole = disk.get(args.path);
            if (whole === undefined) throw `no such file in the repository: ${args.path}`;
            // Base64, cut on a multiple of four characters so both pieces stay whole.
            const padding = whole.endsWith('==') ? 2 : whole.endsWith('=') ? 1 : 0;
            const size = whole.length * 0.75 - padding;
            const from = Math.floor((args.offset ?? 0) / 3) * 4;
            const to = Math.ceil(Math.min(size, (args.offset ?? 0) + args.length) / 3) * 4;
            return { data: whole.slice(from, to), size };
          }
          case 'read_binary_file': {
            // The file viewers read a whole file at once.
            const whole = disk.get(args.path) ?? '';
            return { data: whole, mime: 'application/octet-stream', size: whole.length * 0.75 - (whole.endsWith('==') ? 2 : whole.endsWith('=') ? 1 : 0) };
          }
          case 'write_worktree_binary_chunk': {
            disk.set(args.path, (args.append ? disk.get(args.path) ?? '' : '') + args.data);
            return null;
          }
          case 'finish_worktree_pdf': disk.set(args.path, disk.get(args.partial) ?? ''); disk.delete(args.partial); return null;
          case 'delete_worktree_file': disk.delete(args.path); written.delete(args.path); return null;
          case 'delete_worktree_folder':
            for (const path of [...disk.keys(), ...written.keys()]) if (path.startsWith(args.path)) { disk.delete(path); written.delete(path); }
            return null;
          case 'write_worktree_file':
            if (String(args.path).startsWith('.pigry/')) written.set(args.path, args.content);
            if (state.repository.commitEdit) {
              state.repository.files = [{ ...changedFile, path: args.path, name: args.path.split('/').at(-1) }];
            }
            return null;
          case 'get_repo_stats': return stats;
          case 'search_worktree': {
            // As the backend does: every match on every line of the text files a test put in the tree,
            // in the files of the scope — and no more than `searchLimit` matches when a test set it.
            const query = String(args.query);
            let pattern;
            try {
              const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
              const source = args.regex ? query : args.wholeWord ? `\\b(?:${escaped})\\b` : escaped;
              pattern = new RegExp(source, `${args.caseSensitive ? '' : 'i'}g`);
            } catch { throw `Invalid regular expression: ${query}`; }
            // The file patterns are read as the application reads them without a backend (the page
            // serves the module): the same as the backend's.
            const { fileInScope } = await import('/src/lib/searchView.ts');
            const scope = { include: String(args.include ?? ''), exclude: String(args.exclude ?? '') };
            const lines = [];
            let found = 0;
            let limitHit = false;
            const files = [...written.entries()]
              .filter(([path, content]) => typeof content === 'string' && !path.startsWith('.pigry/') && fileInScope(path, scope))
              .sort(([a], [b]) => a.localeCompare(b));
            search: for (const [path, content] of files) {
              for (const [index, raw] of content.split('\n').entries()) {
                const line = raw.replace(/\r$/, '');
                const lead = line.length - line.trimStart().length;
                const shown = line.trim().slice(0, 1000);
                const ranges = [];
                for (const matched of line.matchAll(pattern)) {
                  if (matched[0] && matched.index >= lead && matched.index + matched[0].length <= lead + shown.length) {
                    ranges.push([matched.index - lead, matched.index + matched[0].length - lead]);
                  }
                }
                if (ranges.length === 0) continue;
                // As the backend: the line that reaches the limit is listed whole; a match beyond it
                // says the list is a subset.
                if (found >= (control.searchLimit ?? Infinity)) { limitHit = true; break search; }
                found += ranges.length;
                lines.push({ path, line: index + 1, text: shown, offset: lead + 1, ranges });
              }
            }
            return { lines, limitHit };
          }
          case 'get_commit_file_diff': case 'get_file_diff': return { original: 'before\n', modified: 'after\n', binary: false, tooLarge: false, language: 'plaintext' };
          case 'verify_commit_sig': return 'unsigned';
          case 'gh_auth_status': return { loggedIn: true, account: 'validation' };
          case 'gh_account_list': return [];
          // The Pigry user: the gh login (test:gh-login in localStorage) names ~/.pigry/users/<username>.
          case 'user_profile': return userProfile();
          case 'ensure_user_workspace': {
            // `owner` is 'computer' for the computer account's workspace, else the user's own.
            const user = userProfile();
            const path = args.owner === 'computer' ? user.computerWorkspacePath : user.workspacePath;
            if (!repoMap.has(path)) repoMap.set(path, { path, name: 'workspace', entries: ['README.md'] });
            return path;
          }
          case 'gh_pr_list': return [{ number: 42, title: 'Private repository pull request', state: 'OPEN', draft: false, branch: 'feature', baseRef: 'main', author: 'validation', updatedAt: '2026-11-15T00:00:00Z', url: '', review: 'APPROVED', checksTotal: 1, checksOk: 1, comments: 0, labels: [] }];
          case 'gh_pr_detail': return { number: args.number, title: 'Private repository pull request', body: [
            `Reviewable private PR body ${args.number}`,
            '',
            '**Bumps** [example/action](https://github.com/example/action).',
            '',
            '<details>',
            '<summary>Release notes</summary>',
            '<ul><li>Update <code>action</code>.</li></ul>',
            '</details>',
            '',
            '[Unsafe link](javascript:alert%281%29)',
          ].join('\n'), state: 'OPEN', draft: false, author: 'validation', baseRef: 'main', headRef: 'feature', updatedAt: '2026-11-15T00:00:00Z', url: '', reviewDecision: 'APPROVED', mergeable: 'MERGEABLE', labels: [], reviews: [], comments: [], files: [{ path: 'feature.txt', additions: 1, deletions: 1 }, { path: 'notes.txt', additions: 1, deletions: 0 }], commits: [{ oid: '1234567890123456789012345678901234567890', message: 'Update feature files', body: 'Document the feature changes.', authorLogin: 'fixture-author', avatarUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', date: '2026-11-15T00:00:00Z' }], checks: [] };
          case 'gh_pr_file_patches': return [
            { path: 'feature.txt', patch: '@@ -1 +1 @@\n-old feature\n+new feature' },
            { path: 'notes.txt', patch: null },
          ];
          case 'gh_pr_diff':
          case 'gh_pr_commit_diff': return [
            'diff --git a/feature.txt b/feature.txt',
            '--- a/feature.txt',
            '+++ b/feature.txt',
            '@@ -1 +1 @@',
            '-old feature',
            '+new feature',
            'diff --git a/notes.txt b/notes.txt',
            '--- /dev/null',
            '+++ b/notes.txt',
            '@@ -0,0 +1 @@',
            '+release notes',
          ].join('\n');
          case 'gh_workflow_list': return [{ id: 1, name: 'CI', path: '.github/workflows/ci.yml', state: 'active' }];
          case 'gh_run_list': return { total: 1, runs: [{ id: 7, number: 7, title: 'Successful CI run', workflowName: 'CI', workflowId: 1, event: 'push', branch: 'main', sha: 'abc1234', status: 'completed', conclusion: 'success', actor: 'validation', createdAt: '2026-11-15T00:00:00Z', updatedAt: '2026-11-15T00:01:00Z', startedAt: '2026-11-15T00:00:00Z', url: '' }] };
          case 'gh_run_view': return { id: 7, number: 7, title: 'Successful CI run', workflowId: 1, workflowName: 'CI', event: 'push', branch: 'main', sha: 'abc1234', status: 'completed', conclusion: 'success', actor: 'validation', createdAt: '', updatedAt: '', startedAt: '', url: '', jobs: [] };
          case 'gh_run_logs': return 'CI completed successfully\n';
          case 'push_preview':
            if (outgoingCommits) {
              return { branch: state.repository.currentBranch, upstream: 'origin/main', ahead: outgoingCommits.length, commits: outgoingCommits };
            }
            return { commits: [], total: 0, canPublish: true, hasUpstream: false, branch: 'main', remote: 'origin' };
          case 'undo_unpushed_commits': {
            if (args.headOid !== state.repository.headOid) throw 'The branch moved since the list loaded. Refresh and try again.';
            const index = args.oid ? outgoingCommits.findIndex(commit => commit.oid === args.oid) : 0;
            if (index < 0) throw 'already on origin/main';
            const kept = outgoingCommits.slice(0, index);
            const staged = outgoingCommits.slice(index).flatMap(commit => commit.files.map(file => ({
              id: `${file.path}:staged`, path: file.path, name: file.path, directory: '', status: file.status,
              additions: file.additions, deletions: file.deletions, staged: true, untracked: false,
            })));
            return moveHead(kept.at(-1)?.oid ?? '0'.repeat(40), kept, staged);
          }
          case 'drop_unpushed_commit': {
            if (args.headOid !== state.repository.headOid) throw 'The branch moved since the list loaded. Refresh and try again.';
            const index = outgoingCommits.findIndex(commit => commit.oid === args.oid);
            if (index < 0) throw 'already on origin/main';
            // Later commits are rewritten, so they get new object ids.
            const kept = outgoingCommits.slice(0, index).concat(outgoingCommits.slice(index + 1).map(commit => {
              const oid = `${++rewriteSeq}`.padStart(40, 'f');
              return { ...commit, oid, shortOid: oid.slice(0, 7) };
            }));
            return moveHead(kept.at(-1)?.oid ?? '0'.repeat(40), kept, []);
          }
          case 'redo_unpushed_change': {
            // Undos in a row redo together, back to the first HEAD they moved from.
            let snapshot = undoSnapshots.get(args.headOid);
            while (snapshot && snapshot.oldHead !== args.restore) snapshot = undoSnapshots.get(snapshot.oldHead);
            if (args.headOid !== state.repository.headOid || !snapshot) throw 'The branch moved after the undo, so Redo is no longer safe.';
            const count = snapshot.commits.length - outgoingCommits.length;
            outgoingCommits = snapshot.commits;
            state.repository.headOid = args.restore;
            state.repository.upstream.ahead = outgoingCommits.length;
            state.repository.files = snapshot.files;
            return { change: { oldHead: args.headOid, newHead: args.restore, count }, state: structuredClone(state) };
          }
          case 'rebase_onto':
            state.repository.upstream.behind = 0;
            return structuredClone(state);
          case 'pull_preview': return incomingCommits;
          case 'compare_branches': return branchComparison ?? { baseOid: '1'.repeat(40), compareOid: '2'.repeat(40), baseOnly: 0, compareOnly: 0, files: [] };
          case 'duplicate_commit_candidates':
            return branchHistory.commits.filter(row =>
              !row.isMerge && !(duplicateMatches[args.destinationBranch] ?? []).includes(row.oid)).map(row => row.oid);
          case 'duplicate_commit_conflicts':
            return {
              destinationOid: state.repository.branches.find(branch => branch.name === args.destinationBranch).oid ?? 'c'.repeat(40),
              commitOid: args.oid,
              commitSummary: branchHistory.commits.find(row => row.oid === args.oid)?.summary ?? '',
              files: duplicateConflicts[args.oid] ?? [],
            };
          case 'duplicate_commit_resolved':
          case 'duplicate_commit':
            duplicateMatches[args.destinationBranch] ??= [];
            duplicateMatches[args.destinationBranch].push(args.oid);
            state.repository.branches.find(branch => branch.name === args.destinationBranch).oid = 'd'.repeat(40);
            return structuredClone(state);
          case 'list_checkout_refs': {
            // The full list: more than the app state carries (a remote-only branch, an older tag).
            const repo = state.repository;
            const ref = (kind, name, extra = {}) => ({ kind, name, remote: null, branch: null, shortOid: 'abc1234', subject: '', timeSeconds: 0, isHead: false, ...extra });
            return [
              ...repo.branches.map(branch => ref('local', branch.name, { shortOid: (branch.oid ?? 'abc1234').slice(0, 7), subject: `Tip of ${branch.name}`, isHead: branch.name === repo.currentBranch })),
              ...repo.remotes.flatMap(({ remote, branches }) => [...branches, 'release/2.0'].map(branch => ref('remote', `${remote}/${branch}`, { remote, branch }))),
              ...repo.tags.map(tag => ref('tag', tag.name, { shortOid: (tag.commitOid ?? '').slice(0, 7) })),
              ref('tag', 'v0.1.0', { shortOid: '0a1b2c3' }),
            ];
          }
          case 'checkout_branch':
          case 'checkout_remote_branch':
          case 'create_branch': {
            const repo = state.repository;
            const name = args.name;
            if (cmd === 'checkout_branch' && !repo.branches.some(branch => branch.name === name)) throw `branch '${name}' not found`;
            if (!repo.branches.some(branch => branch.name === name)) repo.branches.push({ name, isHead: false, oid: repo.headOid });
            if (cmd !== 'create_branch' || args.checkout) {
              repo.currentBranch = name;
              for (const branch of repo.branches) branch.isHead = branch.name === name;
            }
            return structuredClone(state);
          }
          case 'checkout_tag':
            state.repository.currentBranch = 'HEAD';
            for (const branch of state.repository.branches) branch.isHead = false;
            return structuredClone(state);
          case 'git_fetch':
            incomingCommits = incoming;
            state.repository.upstream.behind = incoming.length;
            return { summary: 'Fetched' };
          case 'git_pull':
            incomingCommits = [];
            state.repository.upstream.behind = 0;
            return { summary: 'Pulled' };
          case 'read_file_at_commit':
            return { ...content, content: [incoming[0]?.oid, branchComparison?.compareOid].includes(args.oid) ? 'after\n' : 'before\n' };
          case 'merge_preview': return { upToDate: true, commits: [], files: [] };
          case 'merge_status': return { inProgress: false, conflicted: [] };
          case 'wiki_check': return { supported: false, hasWiki: false, url: '', cached: false };
          // An empty period shows the screen's real empty state.
          case 'get_insights': return { headBranch: 'main', nowSeconds: 1760000000, periodDays: args.days ?? 28, commits: 0, prevCommits: 0, contributors: 0, prevContributors: 0, additions: 0, deletions: 0, weekly: [], prevWeekly: [], days: [], people: [], recent: [], lineCommitsScanned: 0, lineCommitsTotal: 0 };
          case 'gh_delivery_stats': case 'gh_traffic': throw 'gh not available in browser preview';
          case 'cli_detect': return { claude: false, codex: false };
          // The coding agents installed for MCP servers (control.mcpClis), and what one of them answers
          // to a server of a given name: control.mcpAnswers[name], in order, or success.
          case 'mcp_cli_status': return control.mcpClis.map((id) => ({ id, found: true, program: `C:\\tools\\${id}.exe` }));
          case 'mcp_cli_run': {
            const call = args.args;
            const name = call[2] === '--transport' ? call[4] : call[2];
            const queued = control.mcpAnswers[name];
            const answer = Array.isArray(queued) ? queued.shift() : queued;
            return answer ?? { ok: true, output: `${call[1] === 'remove' ? 'Removed' : 'Added'} MCP server ${name}` };
          }
          case 'detect_zcode_glm': return null;
          // The Browser application: the webview of a page is a record here. What a page would
          // tell the window is left to the test, which emits `browser-event`; `browser_eval_read`
          // answers `control.pageAnswer`, or nothing.
          case 'browser_create': control.pages.set(args.id, { url: args.url, visible: args.visible }); return agent.site && args.url ? agentLoad(args.url) : null;
          case 'browser_position': return null;
          case 'browser_set_visible': if (control.pages.has(args.id)) control.pages.get(args.id).visible = args.visible; return null;
          case 'browser_navigate': if (control.pages.has(args.id)) control.pages.get(args.id).url = args.url; return agent.site ? agentLoad(args.url) : null;
          case 'browser_stop': return null;
          case 'browser_close': control.pages.delete(args.id); return null;
          case 'browser_prune': control.pages.clear(); return null;
          case 'browser_eval': return null;
          // What a page answers the Browser is the test's (control.pageAnswer); a script of the
          // agent's tool is run where that agent's page stands.
          case 'browser_eval_read': {
            if (agent.site && /^\(function \(ask\)/.test(args.js)) {
              const frame = agentFrame();
              if (!frame) throw 'the page did not answer';
              return frame.contentWindow.eval(args.js);
            }
            return control.pageAnswer ?? 'null';
          }
          case 'browser_url': return control.pages.get(args.id)?.url ?? '';
          case 'browser_inspect': return false;
          case 'browser_focus': return null;
          case 'browser_focus_host': return null;
          case 'browser_clear_data': control.cleared = (control.cleared ?? 0) + 1; return null;
          // An agent at a page of the Browser (see `agent`, above).
          case 'browser_agent_attach': {
            if (!agentFrame()) throw `browser webview '${args.id}' not found`;
            agent.calls.push({ method: 'attach', params: args });
            agentDialogs(agentFrame(), true);
            return null;
          }
          case 'browser_agent_release':
            agent.calls.push({ method: args.forget ? 'forget' : 'release', params: args });
            if (agentFrame()) agentDialogs(agentFrame(), false);
            return null;
          case 'browser_agent_call':
            agent.calls.push({ method: args.method, params: JSON.parse(args.params) });
            return agentCall(args.method, JSON.parse(args.params));
          case 'browser_agent_input':
            return agentPlay(JSON.parse(args.events));
          case 'browser_agent_trace': {
            if (!agent.calls.some((call) => call.method === 'attach')) throw 'the agent has not worked with this page';
            const kept = args.kind === 'console' ? agent.console : agent.network;
            return JSON.stringify({ entries: kept.slice(args.since ?? 0), next: kept.length, missed: 0 });
          }
          case 'browser_agent_dialog': {
            if (!agent.calls.some((call) => call.method === 'attach')) throw 'the agent has not worked with this page';
            if (args.clear) agent.dialogs = [];
            else agent.dialogs.push({ accept: args.accept ?? true, text: args.text ?? '', all: args.all ?? false });
            return JSON.stringify(agent.dialogs);
          }
          case 'browser_agent_save':
            agent.calls.push({ method: `save ${args.kind}`, params: args });
            return JSON.stringify({
              relative: args.saveAs ?? `.pigry/devtools/${args.kind === 'pdf' ? 'page' : 'shot'}-1.${args.kind === 'pdf' ? 'pdf' : 'png'}`,
              ...(args.withData ? { data: args.kind === 'pdf' ? 'JVBERi0xLjQ=' : 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==' } : {}),
            });
          case 'validation_ready': return null;
          default: return [];
        }
      },
    };
  }, { state, history: demoHistory, tree: entries ? { ...demoTree, entries } : demoTree, extraRepos, content: demoFileContent, stats: demoStats, detail, incoming, branchComparison, branchHistory, duplicateMatches, duplicateConflicts, changedFile, outgoing, launch, failures, tabDrag });
}

/** The repository the new-tab page in front opens its applications in: the user's own workspace
 *  ("user") until another is chosen there. */
export const repository = (page) =>
  page.locator('.tab-pane:not(.tab-pane--hidden)').getByRole('combobox', { name: 'Repository' });

export async function openFixture(page) {
  await page.goto('/');
  // The new-tab page opens the Editor right in the repository chosen on it: the fixture's.
  await repository(page).selectOption('/fixtures/workspace');
  await page.locator('.home__app[data-app="editor"]').click();
  // The Editor and Github of the window's first repository; the one in front has the status bar.
  await page.locator('.tab-pane:not(.tab-pane--hidden) .status-bar').waitFor();
}

/** Opens `app` from a new tab, right in the fixture repository chosen on that page. */
export async function launchFromNewTab(page, app) {
  await page.keyboard.press('Control+t');
  await repository(page).selectOption('/fixtures/workspace');
  await page.locator(`.home__app[data-app="${app}"]`).click();
  await page.locator('.tab-pane:not(.tab-pane--hidden) .status-bar').waitFor();
}

export async function pickPullRequestRef(page, label, name, query = name) {
  await page.locator('.npr-compare').getByRole('button', { name: label, exact: true }).click();
  await page.getByRole('combobox', { name: `Search ${label.toLowerCase()}` }).fill(query);
  await page.getByRole('listbox', { name: label, exact: true }).getByRole('option').filter({ hasText: name }).click();
}

/** The strip's tabs — the Editor's open files are `role="tab"` as well. */
export const stripTabs = (page) => page.getByRole('tablist', { name: 'Open tabs' }).getByRole('tab');

/** Brings a tab of application `app` to the front. */
/** "Open your workspace" in the tab in front: keeps the repository already open (the first recent one). */
export async function pickWorkspace(page) {
  await page.locator('.tab-pane:not(.tab-pane--hidden) .home__recent-item').first().click();
  await page.locator('.tab-pane:not(.tab-pane--hidden) .workspace-picker').waitFor({ state: 'detached' });
  // The application mounts once the tab's repository has loaded, with its status bar.
  await page.locator('.tab-pane:not(.tab-pane--hidden) .status-bar').waitFor();
}

/** The page an agent's Browser tool works with in this test: served to the Browser for every
 *  address it opens, in an iframe of the application's page where the engine's webview would be. */
export async function agentSite(page, html) {
  await page.route('**/__agent_site__/**', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
  await page.evaluate(() => { window.testBackend.agent.site = true; });
}

export async function showApp(page, app) {
  await stripTabs(page).and(page.getByRole('tab', { name: new RegExp(`${app}$`) })).first().click();
}
