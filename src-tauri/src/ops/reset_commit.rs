use super::{Result, err};
use git2::{Oid, Repository, RepositoryState};
use std::path::Path;

pub fn reset_commit(
    path: &Path,
    branch: &str,
    expected_head: &str,
    target: &str,
    mode: &str,
) -> Result<()> {
    let flag = match mode {
        "soft" => "--soft",
        "mixed" => "--mixed",
        "hard" => "--hard",
        _ => return Err("Choose a valid reset mode.".into()),
    };
    let repo = Repository::discover(path).map_err(err)?;
    let head = repo.head().map_err(err)?;
    let expected = Oid::from_str(expected_head).map_err(err)?;
    if head.name() != Some(format!("refs/heads/{branch}").as_str())
        || head.target() != Some(expected)
    {
        return Err("The checked-out branch changed. Review the reset again.".into());
    }
    if repo.state() != RepositoryState::Clean || repo.index().map_err(err)?.has_conflicts() {
        return Err("Finish or abort the current Git operation before resetting.".into());
    }
    let target = Oid::from_str(target).map_err(err)?;
    if target != expected && !repo.graph_descendant_of(expected, target).map_err(err)? {
        return Err("Choose a commit in the current branch history.".into());
    }
    crate::gitcli::run_git(path, &["reset", flag, &target.to_string(), "--"])?;
    Ok(())
}
