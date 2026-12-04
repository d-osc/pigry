//! Who the Pigry user is: the active GitHub account of gh. Its login names the folder
//! `~/.pigry/users/<username>` that keeps the user's data when no repository is selected,
//! and their own workspace inside it. Without a gh account, the OS user name is used.

use crate::project_store;
use serde::Serialize;
use std::path::PathBuf;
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

fn profile(fresh: bool) -> Result<UserProfile> {
    let login = gh_login(fresh);
    let username = username_for(login.as_deref());
    let workspace = project_store::user_workspace(&username)?;
    let storage = workspace.parent().map(PathBuf::from).unwrap_or_else(|| workspace.clone());
    Ok(UserProfile {
        login,
        username,
        storage_path: storage.to_string_lossy().into_owned(),
        workspace_path: workspace.to_string_lossy().into_owned(),
    })
}

/// The current user, asking gh afresh (after a sign-in, switch or sign-out).
#[tauri::command]
pub async fn user_profile() -> Result<UserProfile> {
    tauri::async_runtime::spawn_blocking(|| profile(true)).await.map_err(|error| error.to_string())?
}

/// Creates the user's workspace when missing and returns its path, for the
/// repository picker's "User" choice to open like any repository.
#[tauri::command]
pub async fn ensure_user_workspace() -> Result<String> {
    tauri::async_runtime::spawn_blocking(|| {
        let username = username_for(gh_login(true).as_deref());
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
}
