//! Starts the coding agent CLIs that take Pigry's MCP servers (`claude mcp add`, `codex mcp add`).
//!
//! A CLI is started directly, never through cmd.exe. An npm-installed CLI is a `.cmd` shim, and
//! a shim hands its command line to cmd.exe once more, which reads the quotes, `%`, `&` and `|`
//! in a server's arguments its own way: a URL with `?a=1&b=2` would not arrive in one piece. So
//! the program behind a shim — an executable, or a script and the node that runs it — is started
//! itself.

use serde::Serialize;
use std::io::Read;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use crate::CommandNoWindow;

#[cfg(windows)]
use std::path::Path;

/// The CLIs started here, and no others.
const CLIS: [&str; 2] = ["claude", "codex"];
/// Adding a server writes a small configuration file: past this the CLI is stopped.
const TIMEOUT: Duration = Duration::from_secs(60);
/// How long output is still collected once the CLI has exited.
const GRACE: Duration = Duration::from_secs(2);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CliStatus {
    /// `claude` or `codex`.
    pub id: String,
    pub found: bool,
    /// What is started for it, shown to the user.
    pub program: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CliRun {
    pub ok: bool,
    /// What the CLI printed: its standard output, then its error output.
    pub output: String,
}

/// Which of the CLIs are installed. Nothing is started.
pub fn status() -> Vec<CliStatus> {
    CLIS.iter()
        .map(|cli| match locate(cli) {
            Some(found) => CliStatus { id: (*cli).to_string(), found: true, program: found.to_string() },
            None => CliStatus { id: (*cli).to_string(), found: false, program: String::new() },
        })
        .collect()
}

/// Runs the `mcp` arguments of one of the CLIs.
pub fn run(cli: &str, args: &[String]) -> Result<CliRun, String> {
    if !CLIS.contains(&cli) {
        return Err(format!("{cli} is not a coding agent whose MCP servers are set up here"));
    }
    // Only its `mcp` commands: nothing else of the CLI runs through here.
    if args.first().map(String::as_str) != Some("mcp") {
        return Err("only the mcp commands of the CLI run here".to_string());
    }
    let found = locate(cli).ok_or_else(|| not_found(cli))?;
    let mut command = Command::new(&found.program);
    if let Some(script) = &found.script {
        command.arg(script);
    }
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    command.no_window();
    // Away from the repository: the command only writes the CLI's own configuration.
    command.current_dir(std::env::temp_dir());
    let mut child = command
        .spawn()
        .map_err(|e| format!("{} could not start: {e}", found.program.display()))?;
    let stdout = drain(child.stdout.take());
    let stderr = drain(child.stderr.take());
    let ok = finish(&mut child)?;
    Ok(CliRun { ok, output: printed(stdout, stderr) })
}

fn not_found(cli: &str) -> String {
    format!("{cli} was not found on the PATH of this computer")
}

/// Waits for the CLI: whether it succeeded, or an error when it cannot be waited for or does not
/// finish in time (then it is stopped).
fn finish(child: &mut Child) -> Result<bool, String> {
    let deadline = Instant::now() + TIMEOUT;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Ok(status.success()),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(50)),
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("did not finish in {} seconds and was stopped", TIMEOUT.as_secs()));
            }
            Err(e) => return Err(format!("failed while running: {e}")),
        }
    }
}

/// Reads a CLI's output in a thread of its own, so that a CLI which prints a lot never waits on
/// a full pipe. The text arrives on the channel once the output is closed.
fn drain(output: Option<impl Read + Send + 'static>) -> mpsc::Receiver<String> {
    let (send, receive) = mpsc::channel();
    if let Some(mut output) = output {
        std::thread::spawn(move || {
            let mut bytes = Vec::new();
            let _ = output.read_to_end(&mut bytes);
            let _ = send.send(String::from_utf8_lossy(&bytes).into_owned());
        });
    }
    receive
}

/// Both outputs as one text, standard output first; an empty one is left out.
fn printed(stdout: mpsc::Receiver<String>, stderr: mpsc::Receiver<String>) -> String {
    [stdout, stderr]
        .into_iter()
        .filter_map(|read| read.recv_timeout(GRACE).ok())
        .map(|text| text.trim().to_string())
        .filter(|text| !text.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

/// What is started for a CLI: the program, and when that is an interpreter, the script it runs.
#[derive(Debug, PartialEq, Eq)]
struct Program {
    program: PathBuf,
    script: Option<PathBuf>,
}

impl std::fmt::Display for Program {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.program.display())?;
        if let Some(script) = &self.script {
            write!(f, " {}", script.display())?;
        }
        Ok(())
    }
}

#[cfg(not(windows))]
fn locate(cli: &str) -> Option<Program> {
    // Started by name: the system resolves it on the PATH, with no shell in between.
    let on_path = std::env::var_os("PATH")
        .is_some_and(|path| std::env::split_paths(&path).any(|dir| dir.join(cli).is_file()));
    on_path.then(|| Program { program: PathBuf::from(cli), script: None })
}

#[cfg(windows)]
fn locate(cli: &str) -> Option<Program> {
    let dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|path| std::env::split_paths(&path).filter(|dir| !dir.as_os_str().is_empty()).collect())
        .unwrap_or_default();
    let exts = extensions(std::env::var("PATHEXT").ok().as_deref());
    locate_among(cli, &dirs, &exts)
}

/// The extensions cmd.exe starts as programs, in the order it tries them. The script hosts of
/// the PATH (.VBS, .JS, …) are left out: none of them is started as it is.
#[cfg(windows)]
fn extensions(pathext: Option<&str>) -> Vec<String> {
    let programs = [".com", ".exe", ".bat", ".cmd"];
    let given: Vec<String> = pathext
        .unwrap_or("")
        .split(';')
        .map(|extension| extension.trim().to_ascii_lowercase())
        .filter(|extension| programs.contains(&extension.as_str()))
        .collect();
    if given.is_empty() {
        programs.iter().map(|extension| extension.to_string()).collect()
    } else {
        given
    }
}

/// What turned up for a name in a folder of the PATH.
#[derive(Debug, PartialEq, Eq)]
#[cfg(windows)]
enum Found {
    Executable(PathBuf),
    /// A `.cmd` or `.bat` file that starts the program: a shim.
    Shim(PathBuf),
}

/// Every `<name><extension>` of the folders that exists, in the order cmd.exe would try them.
#[cfg(windows)]
fn candidates(name: &str, dirs: &[PathBuf], exts: &[String]) -> impl Iterator<Item = Found> {
    dirs.iter()
        .flat_map(move |dir| exts.iter().map(move |ext| dir.join(format!("{name}{ext}"))))
        .filter(|path| path.is_file())
        .map(|path| {
            let shim = path
                .extension()
                .and_then(|extension| extension.to_str())
                .is_some_and(|extension| extension.eq_ignore_ascii_case("cmd") || extension.eq_ignore_ascii_case("bat"));
            if shim { Found::Shim(path) } else { Found::Executable(path) }
        })
}

/// Where the command of a shim leads, relative to the shim's own folder.
#[derive(Debug, PartialEq, Eq)]
#[cfg(windows)]
enum Target {
    Executable(PathBuf),
    /// A JavaScript file, run with node.
    Script(PathBuf),
}

/// npm's and pnpm's shims end with the line that starts the program: the first path quoted from
/// the shim's folder (`"%dp0%\…"`), followed by `%*`.
#[cfg(windows)]
fn shim_target(text: &str) -> Option<Target> {
    let line = text.lines().rev().find(|line| line.contains("%*"))?;
    let mut rest = line;
    while let Some((quoted, after)) = quoted_in(rest) {
        if let Some(relative) = quoted.strip_prefix("%dp0%").or_else(|| quoted.strip_prefix("%~dp0")) {
            let path = PathBuf::from(relative.trim_start_matches(['\\', '/']));
            return match path.extension().and_then(|extension| extension.to_str()).map(str::to_ascii_lowercase) {
                Some(extension) if extension == "exe" || extension == "com" => Some(Target::Executable(path)),
                Some(extension) if extension == "js" || extension == "cjs" || extension == "mjs" => Some(Target::Script(path)),
                _ => None,
            };
        }
        rest = after;
    }
    None
}

/// The first text between quotes of `text`, and what follows the closing quote.
#[cfg(windows)]
fn quoted_in(text: &str) -> Option<(&str, &str)> {
    let open = text.find('"')? + 1;
    let close = open + text[open..].find('"')?;
    Some((&text[open..close], &text[close + 1..]))
}

#[cfg(windows)]
fn read_text(path: &Path) -> Option<String> {
    Some(String::from_utf8_lossy(&std::fs::read(path).ok()?).into_owned())
}

/// The first real executable called `name` in the folders; a shim is not one.
#[cfg(windows)]
fn first_executable(dirs: &[PathBuf], exts: &[String], name: &str) -> Option<PathBuf> {
    candidates(name, dirs, exts).find_map(|found| match found {
        Found::Executable(path) => Some(path),
        Found::Shim(_) => None,
    })
}

#[cfg(windows)]
fn locate_among(cli: &str, dirs: &[PathBuf], exts: &[String]) -> Option<Program> {
    candidates(cli, dirs, exts)
        .find_map(|found| match found {
            Found::Executable(path) => Some(Program { program: path, script: None }),
            Found::Shim(shim) => {
                let dir = shim.parent()?.to_path_buf();
                match shim_target(&read_text(&shim)?)? {
                    Target::Executable(relative) => Some(Program { program: dir.join(relative), script: None }),
                    Target::Script(relative) => {
                        // As the shim does: node next to it, else node on the PATH.
                        let program = first_executable(std::slice::from_ref(&dir), exts, "node")
                            .or_else(|| first_executable(dirs, exts, "node"))?;
                        Some(Program { program, script: Some(dir.join(relative)) })
                    }
                }
            }
        })
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use std::fs;
    use std::path::Path;

    const EXE_SHIM: &str = "@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n\"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe\"   %*\r\n";
    const SCRIPT_SHIM: &str = "@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\nIF EXIST \"%dp0%\\node.exe\" (\r\n  SET \"_prog=%dp0%\\node.exe\"\r\n) ELSE (\r\n  SET \"_prog=node\"\r\n)\r\n\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & \"%_prog%\"  \"%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js\" %*\r\n";

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("pigry-cli-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }
    /// A file with `text` in it; its folders are made as needed.
    fn put(path: &Path, text: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    #[test]
    fn a_shim_leads_to_the_executable_or_the_script_it_starts() {
        assert_eq!(
            shim_target(EXE_SHIM),
            Some(Target::Executable(PathBuf::from(r"node_modules\@anthropic-ai\claude-code\bin\claude.exe")))
        );
        assert_eq!(
            shim_target(SCRIPT_SHIM),
            Some(Target::Script(PathBuf::from(r"node_modules\@openai\codex\bin\codex.js")))
        );
        assert_eq!(shim_target("@ECHO off\r\necho nothing\r\n"), None);
    }

    #[test]
    fn only_programs_are_looked_for_as_cmd_does() {
        assert_eq!(extensions(Some(".COM;.EXE;.BAT;.CMD;.VBS;.JS;.PY")), [".com", ".exe", ".bat", ".cmd"]);
        assert_eq!(extensions(Some("")), [".com", ".exe", ".bat", ".cmd"]);
        assert_eq!(extensions(None), [".com", ".exe", ".bat", ".cmd"]);
        assert_eq!(extensions(Some(".CMD;.EXE")), [".cmd", ".exe"]);
    }

    #[test]
    fn a_cli_is_started_as_what_its_shim_starts() {
        let first = scratch("first");
        let second = scratch("second");
        put(&first.join("claude.cmd"), EXE_SHIM);
        put(&first.join(r"node_modules\@anthropic-ai\claude-code\bin\claude.exe"), "");
        put(&second.join("codex.cmd"), SCRIPT_SHIM);
        put(&second.join(r"node_modules\@openai\codex\bin\codex.js"), "");
        put(&second.join("node.exe"), "");
        let exts = extensions(None);
        let dirs = [first.clone(), second.clone()];

        let claude = locate_among("claude", &dirs, &exts).unwrap();
        assert_eq!(claude.program, first.join(r"node_modules\@anthropic-ai\claude-code\bin\claude.exe"));
        assert_eq!(claude.script, None);
        assert_eq!(claude.to_string(), first.join(r"node_modules\@anthropic-ai\claude-code\bin\claude.exe").display().to_string());

        let codex = locate_among("codex", &dirs, &exts).unwrap();
        assert_eq!(codex.program, second.join("node.exe"));
        assert_eq!(codex.script, Some(second.join(r"node_modules\@openai\codex\bin\codex.js")));
        assert_eq!(locate_among("agy", &dirs, &exts), None);
        let _ = fs::remove_dir_all(&first);
        let _ = fs::remove_dir_all(&second);
    }

    #[test]
    fn a_script_without_node_anywhere_is_not_a_program() {
        let only = scratch("only");
        put(&only.join("codex.cmd"), SCRIPT_SHIM);
        put(&only.join(r"node_modules\@openai\codex\bin\codex.js"), "");
        assert_eq!(locate_among("codex", std::slice::from_ref(&only), &extensions(None)), None);
        let _ = fs::remove_dir_all(&only);
    }

    #[test]
    fn the_program_itself_wins_over_its_shim_and_an_earlier_folder_over_a_later_one() {
        let shim = scratch("shim");
        let program = scratch("program");
        put(&shim.join("claude.cmd"), EXE_SHIM);
        let exts = extensions(None);
        // .COM;.EXE;.BAT;.CMD: in one folder the executable is tried before the shim…
        put(&shim.join("claude.exe"), "");
        put(&program.join("claude.exe"), "");
        assert_eq!(locate_among("claude", std::slice::from_ref(&shim), &exts).unwrap().program, shim.join("claude.exe"));
        // …and an earlier folder is tried before a later one.
        assert_eq!(locate_among("claude", &[shim.clone(), program.clone()], &exts).unwrap().program, shim.join("claude.exe"));
        assert_eq!(locate_among("claude", &[program.clone(), shim.clone()], &exts).unwrap().program, program.join("claude.exe"));
        let _ = fs::remove_dir_all(&shim);
        let _ = fs::remove_dir_all(&program);
    }

    #[test]
    fn only_the_mcp_commands_of_the_clis_run() {
        assert!(run("git", &["mcp".to_string()]).is_err());
        assert!(run("claude", &["-p".to_string(), "do anything".to_string()]).is_err());
        assert!(run("codex", &[]).is_err());
    }

    /// The Claude Code CLI installed here, pointed at a throwaway configuration folder:
    /// `cargo test mcp_cli -- --ignored`.
    #[test]
    #[ignore = "starts the Claude Code CLI installed on this computer"]
    fn the_real_cli_receives_every_character() {
        let config = scratch("config");
        // Environment changes reach every thread: this test is the only one that runs.
        unsafe { std::env::set_var("CLAUDE_CONFIG_DIR", &config) };
        let entry = r#"{"type":"stdio","command":"npx","args":["-y","a b&c|d"],"env":{"A":"x&y|z"}}"#;
        let added = run("claude", &["mcp", "add-json", "pigry-probe", entry, "-s", "user"].map(String::from)).unwrap();
        assert!(added.ok, "{}", added.output);
        let text = fs::read_to_string(config.join(".claude.json")).unwrap();
        let stored: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(stored["mcpServers"]["pigry-probe"], serde_json::from_str::<serde_json::Value>(entry).unwrap());
        let again = run("claude", &["mcp", "add-json", "pigry-probe", entry, "-s", "user"].map(String::from)).unwrap();
        assert!(!again.ok, "{again:?}");
        assert!(again.output.contains("already exists"), "{}", again.output);
        let _ = fs::remove_dir_all(&config);
    }
}
