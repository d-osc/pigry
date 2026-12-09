//! What the command line asks for: `pigry [<folder>] [--<application>]`.
//! Explorer's "open folder" verb names the folder with `--open-folder`.
use std::ffi::OsString;
use std::path::PathBuf;

const USAGE: &str = "Usage: pigry [<folder>] [--<application>]";

/// A command line that names a folder, an application, or both.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LaunchRequest {
    pub folder: Option<PathBuf>,
    /// As typed after `--` (`--docs` gives `docs`): the frontend knows the applications.
    pub app: Option<String>,
}

/// The request of this process; `Err` for a command line that names no folder
/// where one must follow, or two of them.
pub struct PendingLaunch(pub Result<Option<LaunchRequest>, String>);

/// The request as the frontend reads it: paths as text.
#[derive(serde::Serialize)]
pub struct LaunchInfo {
    pub folder: Option<String>,
    pub app: Option<String>,
}

pub fn parse_launch(args: impl IntoIterator<Item = OsString>) -> Result<Option<LaunchRequest>, String> {
    let mut folder: Option<OsString> = None;
    let mut app: Option<String> = None;
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        // The option Explorer's verb passes, and `--`: the folder follows, whatever it looks like.
        if arg == "--open-folder" || arg == "--" {
            take_folder(&mut folder, args.next())?;
            continue;
        }
        let text = arg.to_string_lossy();
        match text.strip_prefix("--").filter(|name| !name.is_empty()) {
            Some(name) => {
                if app.replace(name.to_owned()).is_some() {
                    return Err("Expected one --<application>.".into());
                }
            }
            // A folder; another program's options are not this command's.
            None if !text.starts_with('-') => take_folder(&mut folder, Some(arg))?,
            None => {}
        }
    }
    Ok(if folder.is_none() && app.is_none() {
        None
    } else {
        Some(LaunchRequest {
            folder: folder.map(PathBuf::from),
            app,
        })
    })
}

fn take_folder(slot: &mut Option<OsString>, arg: Option<OsString>) -> Result<(), String> {
    let arg = arg.filter(|arg| !arg.is_empty()).ok_or(USAGE)?;
    if slot.replace(arg).is_some() {
        return Err("Expected one folder. Quote paths containing spaces.".into());
    }
    Ok(())
}

#[tauri::command]
pub fn install_launch_command() -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        use std::io::{ErrorKind, Write};
        use std::os::unix::fs::OpenOptionsExt;

        let home = std::env::home_dir().ok_or("Could not locate your home directory.")?;
        let directory = home.join(".local/bin");
        std::fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
        let path = directory.join("pigry");
        let launcher = include_bytes!("macos_launcher.sh");
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o755)
            .open(&path)
        {
            Ok(mut file) => {
                if let Err(error) = file.write_all(launcher) {
                    let _ = std::fs::remove_file(&path);
                    return Err(error.to_string());
                }
            }
            Err(error) if error.kind() == ErrorKind::AlreadyExists => {
                if std::fs::read(&path).ok().as_deref() != Some(launcher) {
                    return Err(format!(
                        "An existing command is already present at {}.",
                        path.display()
                    ));
                }
            }
            Err(error) => return Err(error.to_string()),
        }
        Ok(path.to_string_lossy().into_owned())
    }
    #[cfg(not(target_os = "macos"))]
    Err("The Windows user installer registers the pigry command automatically.".into())
}

#[tauri::command]
pub fn get_launch_request(launch: tauri::State<'_, PendingLaunch>) -> Result<Option<LaunchInfo>, String> {
    // Do not consume this value: React StrictMode can mount the provider twice.
    launch.0.clone().map(|request| {
        request.map(|request| LaunchInfo {
            folder: request.folder.map(|path| path.to_string_lossy().into_owned()),
            app: request.app,
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(args: &[&str]) -> Result<Option<LaunchRequest>, String> {
        parse_launch(args.iter().map(OsString::from))
    }

    fn request(folder: Option<&str>, app: Option<&str>) -> Option<LaunchRequest> {
        Some(LaunchRequest {
            folder: folder.map(PathBuf::from),
            app: app.map(str::to_owned),
        })
    }

    #[test]
    fn normal_launch_keeps_repository_picker() {
        assert_eq!(parse(&[]).unwrap(), None);
        // Another program's option goes through as typed: the frontend knows
        // the applications, and ignores a name that is not one.
        assert_eq!(
            parse(&["--unrelated-option"]).unwrap(),
            request(None, Some("unrelated-option"))
        );
    }

    #[test]
    fn preserves_spaces_unicode_and_explorer_folder_suffix() {
        for path in [
            r"C:\My Projects\งานทดสอบ\.",
            r"C:\\.",
            r"\\server\shared folder\.",
        ] {
            assert_eq!(
                parse(&["--open-folder", path]).unwrap(),
                request(Some(path), None)
            );
        }
    }

    #[test]
    fn rejects_missing_empty_and_extra_folder_arguments() {
        assert!(parse(&["--open-folder"]).is_err());
        assert!(parse(&["--open-folder", ""]).is_err());
        assert!(parse(&["--open-folder", "first", "second"]).is_err());
        assert!(parse(&[""]).is_err());
    }

    #[test]
    fn accepts_shell_folder_paths_and_an_option_separator() {
        for path in [".", "./folder with spaces", "../งานทดสอบ", "C:/My Projects"] {
            assert_eq!(parse(&[path]).unwrap(), request(Some(path), None));
        }
        assert_eq!(
            parse(&["--", "-project"]).unwrap(),
            request(Some("-project"), None)
        );
        assert!(parse(&["first", "second"]).is_err());
    }

    #[test]
    fn names_an_application_before_or_after_the_folder() {
        let cases: &[(&[&str], Option<LaunchRequest>)] = &[
            (&[".", "--docs"], request(Some("."), Some("docs"))),
            (&["--docs", "."], request(Some("."), Some("docs"))),
            (&["--open-folder", "./repo", "--docs"], request(Some("./repo"), Some("docs"))),
            (&["--", "-project", "--git"], request(Some("-project"), Some("git"))),
        ];
        for (args, expected) in cases {
            assert_eq!(parse(args).unwrap(), *expected, "{args:?}");
        }
    }

    #[test]
    fn an_application_alone_and_none_given_twice() {
        assert_eq!(parse(&["--chat"]).unwrap(), request(None, Some("chat")));
        assert!(parse(&[".", "--docs", "--git"]).is_err());
        assert!(parse(&["--docs", "--docs"]).is_err());
    }

    #[test]
    fn another_programs_short_options_are_skipped() {
        assert_eq!(parse(&["-x", "."]).unwrap(), request(Some("."), None));
        assert_eq!(parse(&[".", "-x"]).unwrap(), request(Some("."), None));
    }
}
