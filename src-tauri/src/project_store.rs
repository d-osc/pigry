use std::fs;
use std::io::{self, ErrorKind};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

const VIRTUAL_DIRECTORY: &str = ".pigry";
static IMPORT: Mutex<()> = Mutex::new(());

type Result<T> = std::result::Result<T, String>;

fn io_error(error: io::Error) -> String {
    format!("Project storage: {error}")
}

fn home() -> Result<PathBuf> {
    #[cfg(test)]
    {
        static TEST_HOME: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();
        return Ok(TEST_HOME
            .get_or_init(|| {
                std::env::temp_dir().join(format!("pigry-test-home-{}", std::process::id()))
            })
            .clone());
    }
    #[cfg(not(test))]
    {
        let key = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
        std::env::var_os(key)
            .map(PathBuf::from)
            .filter(|path| path.is_absolute())
            .ok_or_else(|| format!("Could not locate the user home directory ({key})."))
    }
}

pub fn is_project_path(path: &str) -> bool {
    path.split(['/', '\\']).next().is_some_and(|part| {
        part == VIRTUAL_DIRECTORY || (cfg!(windows) && part.eq_ignore_ascii_case(VIRTUAL_DIRECTORY))
    })
}

/// `~/.pigry`, where every project's and user's data lives.
pub fn pigry_home() -> Result<PathBuf> {
    Ok(home()?.join(VIRTUAL_DIRECTORY))
}

/// `~/.pigry/users`: one folder per user, for the data kept with no repository selected.
pub fn users_dir() -> Result<PathBuf> {
    Ok(pigry_home()?.join("users"))
}

/// A folder name from a gh login or OS user name: lower case, `a-z 0-9 . _ -` only.
pub fn sanitize_username(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .to_lowercase()
        .chars()
        .take(64)
        .map(|ch| if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-') { ch } else { '_' })
        .collect();
    let cleaned = cleaned.trim_matches(['.', '_']).to_string();
    if cleaned.is_empty() { "user".into() } else { cleaned }
}

/// The OS account name, used while no gh account is signed in.
pub fn os_username() -> String {
    let key = if cfg!(windows) { "USERNAME" } else { "USER" };
    sanitize_username(&std::env::var(key).unwrap_or_default())
}

/// `~/.pigry/users/<username>/workspace`: the user's own workspace, a Git repository
/// for their files. Its `.pigry` data is the sibling `data` folder.
pub fn user_workspace(username: &str) -> Result<PathBuf> {
    Ok(users_dir()?.join(sanitize_username(username)).join("workspace"))
}

/// Creates the user's workspace (an initialised Git repository with one commit, so every
/// screen has a HEAD to show) and data folder when missing, and returns the workspace.
pub fn ensure_user_workspace(username: &str) -> Result<PathBuf> {
    let workspace = user_workspace(username)?;
    let raw_home = home()?;
    fs::create_dir_all(&raw_home).map_err(io_error)?;
    let home = raw_home.canonicalize().map_err(io_error)?;
    let relative = workspace.strip_prefix(&raw_home).map_err(|error| error.to_string())?.to_path_buf();
    ensure_no_links(&home, &relative)?;
    let workspace = home.join(&relative);
    let mut builder = fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(&workspace).map_err(io_error)?;
    builder.create(workspace.with_file_name("data")).map_err(io_error)?;
    if git2::Repository::open(&workspace).is_err() {
        let _guard = IMPORT.lock().map_err(|error| error.to_string())?;
        if git2::Repository::open(&workspace).is_err() {
            init_user_repository(&workspace, username)?;
        }
    }
    Ok(workspace)
}

fn init_user_repository(workspace: &Path, username: &str) -> Result<()> {
    let git = |error: git2::Error| format!("User workspace: {}", error.message());
    let repo = git2::Repository::init(workspace).map_err(git)?;
    let readme = workspace.join("README.md");
    if !readme.exists() {
        fs::write(
            &readme,
            format!(
                "# {username}

Your own Pigry workspace. Files here are yours, not part of any project;
                 what Pigry keeps for you (chats, notes, drawings, …) is in the `data` folder next to it.
"
            ),
        )
        .map_err(io_error)?;
    }
    let mut index = repo.index().map_err(git)?;
    index.add_path(Path::new("README.md")).map_err(git)?;
    index.write().map_err(git)?;
    let tree = repo.find_tree(index.write_tree().map_err(git)?).map_err(git)?;
    let signature = repo
        .signature()
        .or_else(|_| git2::Signature::now(username, &format!("{username}@users.pigry.local")))
        .map_err(git)?;
    repo.commit(Some("HEAD"), &signature, &signature, "Start my workspace", &tree, &[])
        .map_err(git)?;
    Ok(())
}

/// The data folder of a user workspace (`~/.pigry/users/<name>/workspace` → `…/<name>/data`),
/// or None for any other folder.
fn user_data_for(worktree: &Path, home: &Path) -> Option<PathBuf> {
    let users = home.join(VIRTUAL_DIRECTORY).join("users");
    let user = worktree.parent()?;
    (worktree.file_name()? == "workspace" && user.parent()? == users).then(|| user.join("data"))
}

pub fn root(worktree: &Path) -> Result<PathBuf> {
    let worktree = worktree.canonicalize().map_err(io_error)?;
    {
        let home = home()?;
        fs::create_dir_all(&home).map_err(io_error)?;
        let home = home.canonicalize().map_err(io_error)?;
        if let Some(data) = user_data_for(&worktree, &home) {
            ensure_no_links(&home, data.strip_prefix(&home).map_err(|error| error.to_string())?)?;
            if !data.exists() {
                fs::create_dir_all(&data).map_err(io_error)?;
            }
            return Ok(data);
        }
    }
    let name: String = worktree
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("project")
        .chars()
        .take(50)
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
                ch
            } else {
                '_'
            }
        })
        .collect();
    let id = git2::Oid::hash_object(
        git2::ObjectType::Blob,
        worktree.as_os_str().as_encoded_bytes(),
    )
    .map_err(|error| error.to_string())?;
    let home = home()?;
    fs::create_dir_all(&home).map_err(io_error)?;
    let home = home.canonicalize().map_err(io_error)?;
    let project = home
        .join(VIRTUAL_DIRECTORY)
        .join("projects")
        .join(format!("{name}-{id}"));
    ensure_no_links(
        &home,
        project
            .strip_prefix(&home)
            .map_err(|error| error.to_string())?,
    )?;
    let data = project.join("data");
    if data.starts_with(&worktree) {
        return Err("Choose a workspace outside the Pigry storage directory and its parents.".into());
    }
    ensure_no_links(
        &home,
        data.strip_prefix(&home)
            .map_err(|error| error.to_string())?,
    )?;
    let imported = project.join("workspace-path");
    ensure_no_links(&project, Path::new("workspace-path"))?;
    if !imported.is_file() {
        let _guard = IMPORT.lock().map_err(|error| error.to_string())?;
        if !imported.is_file() {
            let mut builder = fs::DirBuilder::new();
            builder.recursive(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::DirBuilderExt;
                builder.mode(0o700);
            }
            builder.create(&data).map_err(io_error)?;
            let legacy = worktree.join(VIRTUAL_DIRECTORY);
            match fs::symlink_metadata(&legacy) {
                Ok(entry) if entry.is_dir() && !is_link(&entry) => {
                    import_directory(&legacy, &data)?
                }
                Ok(_) => {}
                Err(error) if error.kind() == ErrorKind::NotFound => {}
                Err(error) => return Err(io_error(error)),
            }
            fs::write(imported, worktree.to_string_lossy().as_bytes()).map_err(io_error)?;
        }
    }
    if !data.exists() {
        fs::create_dir(&data).map_err(io_error)?;
    }
    Ok(data)
}

fn is_link(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // Includes junctions, which are directories even though they redirect traversal.
        if metadata.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    metadata.file_type().is_symlink()
}

// Project data must resolve inside this workspace's private directory even
// when the requested file or its parents will be created by the caller.
fn ensure_no_links(base: &Path, relative: &Path) -> Result<()> {
    let mut path = base.to_path_buf();
    for part in relative.components() {
        let Component::Normal(name) = part else {
            return Err("Invalid project data path.".into());
        };
        if name.to_string_lossy().contains(':') || name.eq_ignore_ascii_case(".git") {
            return Err("Invalid project data path.".into());
        }
        path.push(name);
        match fs::symlink_metadata(&path) {
            Ok(metadata) => {
                if is_link(&metadata) || !path.canonicalize().map_err(io_error)?.starts_with(base) {
                    return Err(
                        "Project data cannot follow links outside its storage directory.".into(),
                    );
                }
            }
            Err(error) if error.kind() == ErrorKind::NotFound => break,
            Err(error) => return Err(io_error(error)),
        }
    }
    Ok(())
}

pub fn resolve(worktree: &Path, path: &str) -> Result<PathBuf> {
    let path = path.replace('\\', "/");
    if !is_project_path(&path) {
        return Err("Expected a .pigry path.".into());
    }
    let inner = Path::new(path.split_once('/').map_or("", |(_, inner)| inner));
    // Verify the whole lexical path before touching the filesystem.
    if inner.components().any(|part| !matches!(part, Component::Normal(name) if !name.to_string_lossy().contains(':') && !name.eq_ignore_ascii_case(".git"))) {
        return Err("Invalid project data path.".into());
    }
    let root = root(worktree)?.canonicalize().map_err(io_error)?;
    ensure_no_links(&root, inner)?;
    Ok(root.join(inner))
}

fn import_directory(source: &Path, destination: &Path) -> Result<()> {
    for entry in fs::read_dir(source).map_err(io_error)? {
        let entry = entry.map_err(io_error)?;
        let name = entry.file_name();
        if name.eq_ignore_ascii_case(".git") {
            continue;
        }
        if is_link(&fs::symlink_metadata(entry.path()).map_err(io_error)?) {
            continue;
        }
        let path = destination.join(&name);
        ensure_no_links(destination, Path::new(&name))?;
        let kind = entry.file_type().map_err(io_error)?;
        if kind.is_dir() {
            fs::create_dir_all(&path).map_err(io_error)?;
            import_directory(&entry.path(), &path)?;
        } else if kind.is_file() {
            if path.exists() {
                continue;
            }
            let mut output = tempfile::NamedTempFile::new_in(destination).map_err(io_error)?;
            io::copy(
                &mut fs::File::open(entry.path()).map_err(io_error)?,
                &mut output,
            )
            .map_err(io_error)?;
            match output.persist_noclobber(&path) {
                Ok(_) => {}
                Err(error) if error.error.kind() == ErrorKind::AlreadyExists => {}
                Err(error) => return Err(io_error(error.error)),
            }
        }
    }
    Ok(())
}

pub fn files(worktree: &Path) -> Result<Vec<String>> {
    let root = root(worktree)?;
    let mut files = Vec::new();
    let mut pending = vec![(root, VIRTUAL_DIRECTORY.to_string())];
    while let Some((folder, relative)) = pending.pop() {
        for entry in fs::read_dir(folder).map_err(io_error)? {
            let entry = entry.map_err(io_error)?;
            let name = entry.file_name();
            let Some(name) = name.to_str() else { continue };
            if name.eq_ignore_ascii_case(".git") {
                continue;
            }
            if relative == VIRTUAL_DIRECTORY && name == "cache" {
                continue;
            }
            if is_link(&fs::symlink_metadata(entry.path()).map_err(io_error)?) {
                continue;
            }
            let path = format!("{relative}/{name}");
            let kind = entry.file_type().map_err(io_error)?;
            if kind.is_dir() {
                pending.push((entry.path(), path));
            } else if kind.is_file() {
                files.push(path);
            }
        }
    }
    Ok(files)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_user_workspace_is_a_repository_whose_data_is_kept_beside_it() {
        let workspace = ensure_user_workspace("Test User 1").unwrap();
        assert!(workspace.ends_with(Path::new(".pigry/users/test_user_1/workspace")));
        let repo = git2::Repository::open(&workspace).unwrap();
        assert!(repo.head().unwrap().peel_to_commit().is_ok());
        // Opening it again keeps the same repository and commit.
        assert_eq!(ensure_user_workspace("test user 1").unwrap(), workspace);

        let data = root(&workspace).unwrap();
        assert_eq!(data, workspace.with_file_name("data").canonicalize().unwrap());
        let note = resolve(&workspace, ".pigry/notes/today.md").unwrap();
        assert!(note.starts_with(&data));
        assert!(resolve(&workspace, ".pigry/../workspace/README.md").is_err());
    }

    #[test]
    fn usernames_become_safe_folder_names() {
        assert_eq!(sanitize_username(" Ondev "), "ondev");
        assert_eq!(sanitize_username(r"a/b\c:d"), "a_b_c_d");
        assert_eq!(sanitize_username(".."), "user");
        assert_eq!(sanitize_username(""), "user");
    }
}
