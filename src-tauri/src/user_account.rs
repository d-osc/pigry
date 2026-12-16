//! Who the Pigry user is: the active GitHub account of gh. Its login names the folder
//! `~/.pigry/users/<username>` that keeps the user's data when no repository is selected,
//! and their own workspace inside it. Without a gh account, the OS user name is used.
//! The computer's account has a workspace of its own in the same way, offered beside the user's.

use crate::project_store;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

type Result<T> = std::result::Result<T, String>;

/// `gh auth status` is a subprocess: its answer is reused for a while, since every
/// `.pigry` read or write with no repository open asks whose folder to use.
const LOGIN_TTL: Duration = Duration::from_secs(60);
static LOGIN: Mutex<Option<(Instant, Option<String>)>> = Mutex::new(None);

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UserProfile {
    /// The active gh account, or None (then the OS user name is used).
    pub login: Option<String>,
    pub username: String,
    /// `~/.pigry/users/<username>`.
    pub storage_path: String,
    /// `~/.pigry/users/<username>/workspace`.
    pub workspace_path: String,
    /// The computer's account (its OS user name), whose own workspace is offered beside the user's.
    pub computer_username: String,
    /// `~/.pigry/users/<computer_username>`.
    pub computer_storage_path: String,
    /// `~/.pigry/users/<computer_username>/workspace`.
    pub computer_workspace_path: String,
}

/// Whose own workspace is meant: the Pigry user's — the gh account signed in, or the
/// computer's account while none is — or the computer's account's.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum WorkspaceOwner {
    User,
    Computer,
}

fn home_dir() -> PathBuf {
    let key = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    std::env::var_os(key).map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."))
}

/// The active gh login; `fresh` asks gh again instead of using the remembered answer.
fn gh_login(fresh: bool) -> Option<String> {
    if cfg!(test) {
        return None;
    }
    if !fresh {
        if let Ok(cached) = LOGIN.lock() {
            if let Some((at, login)) = cached.as_ref() {
                if at.elapsed() < LOGIN_TTL {
                    return login.clone();
                }
            }
        }
    }
    let login = crate::gh::active_login(&home_dir());
    if let Ok(mut cached) = LOGIN.lock() {
        *cached = Some((Instant::now(), login.clone()));
    }
    login
}

fn username_for(login: Option<&str>) -> String {
    login.map(project_store::sanitize_username).unwrap_or_else(project_store::os_username)
}

/// The name of the user's folder: their gh login, else the OS account name.
pub fn current_username() -> String {
    username_for(gh_login(false).as_deref())
}

/// A user's folders, as the profile gives them: `~/.pigry/users/<username>` and the workspace
/// inside it.
fn folders(username: &str) -> Result<(String, String)> {
    let workspace = project_store::user_workspace(username)?;
    let storage = workspace.parent().map(PathBuf::from).unwrap_or_else(|| workspace.clone());
    Ok((storage.to_string_lossy().into_owned(), workspace.to_string_lossy().into_owned()))
}

fn profile(fresh: bool) -> Result<UserProfile> {
    let login = gh_login(fresh);
    let username = username_for(login.as_deref());
    let computer_username = project_store::os_username();
    let (storage_path, workspace_path) = folders(&username)?;
    let (computer_storage_path, computer_workspace_path) = folders(&computer_username)?;
    Ok(UserProfile {
        login,
        username,
        storage_path,
        workspace_path,
        computer_username,
        computer_storage_path,
        computer_workspace_path,
    })
}

/// The current user, asking gh afresh (after a sign-in, switch or sign-out).
#[tauri::command]
pub async fn user_profile() -> Result<UserProfile> {
    tauri::async_runtime::spawn_blocking(|| profile(true)).await.map_err(|error| error.to_string())?
}

/// Creates `owner`'s workspace — the user's own unless said otherwise — when missing and
/// returns its path, for a repository picker to open it like any repository.
#[tauri::command]
pub async fn ensure_user_workspace(owner: Option<WorkspaceOwner>) -> Result<String> {
    let owner = owner.unwrap_or(WorkspaceOwner::User);
    tauri::async_runtime::spawn_blocking(move || {
        let username = match owner {
            // Asked afresh: the workspace may be opened right after a sign-in or a switch of account.
            WorkspaceOwner::User => username_for(gh_login(true).as_deref()),
            WorkspaceOwner::Computer => project_store::os_username(),
        };
        project_store::ensure_user_workspace(&username).map(|path| path.to_string_lossy().into_owned())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_gh_login_names_the_folder() {
        assert_eq!(username_for(Some("D-osc")), "d-osc");
        assert_eq!(username_for(None), project_store::os_username());
    }

    #[test]
    fn the_computer_account_has_a_workspace_of_its_own() {
        let profile = profile(true).unwrap();
        let computer = Path::new(&profile.computer_storage_path);
        assert_eq!(computer.file_name().unwrap().to_str().unwrap(), profile.computer_username);
        assert_eq!(computer.parent().unwrap().file_name().unwrap(), "users");
        assert_eq!(Path::new(&profile.computer_workspace_path), computer.join("workspace"));
        // No gh account answers during a test: the user is the computer's account.
        assert_eq!(profile.login, None);
        assert_eq!(profile.username, profile.computer_username);
        assert_eq!(profile.workspace_path, profile.computer_workspace_path);
    }

    #[test]
    fn an_owner_comes_from_the_picker_by_name() {
        assert_eq!(serde_json::from_str::<WorkspaceOwner>("\"computer\"").unwrap(), WorkspaceOwner::Computer);
        assert_eq!(serde_json::from_str::<WorkspaceOwner>("\"user\"").unwrap(), WorkspaceOwner::User);
        assert!(serde_json::from_str::<WorkspaceOwner>("\"phone\"").is_err());
    }

    #[test]
    fn the_computer_workspace_is_created_under_the_computer_account() {
        let path = tauri::async_runtime::block_on(ensure_user_workspace(Some(WorkspaceOwner::Computer)))
            .unwrap();
        let folder = Path::new(".pigry/users").join(project_store::os_username()).join("workspace");
        assert!(Path::new(&path).ends_with(&folder), "{path}");
        assert!(git2::Repository::open(&path).is_ok());
    }
}
