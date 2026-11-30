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

pub fn root(worktree: &Path) -> Result<PathBuf> {
    let worktree = worktree.canonicalize().map_err(io_error)?;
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
