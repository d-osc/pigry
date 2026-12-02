use super::{Result, err};
use git2::{Commit, Oid, Repository, RepositoryState, Tree};
use std::{collections::HashSet, path::Path};

/// Build the rewritten history in memory and move the branch only after every
/// patch applies and the final tree matches the original tip.
pub fn squash_commits(
    path: &Path,
    branch: &str,
    head_oid: &str,
    oids: &[String],
    message: &str,
) -> Result<()> {
    let repo = Repository::discover(path).map_err(err)?;
    let expected = Oid::from_str(head_oid).map_err(err)?;
    let branch_ref = format!("refs/heads/{branch}");
    let check_head = || -> Result<()> {
        if repo.state() != RepositoryState::Clean {
            return Err("Finish the Git operation in progress before squashing commits.".into());
        }
        let head = repo.head().map_err(err)?;
        if head.name() != Some(branch_ref.as_str()) || head.target() != Some(expected) {
            return Err("The checked-out branch changed. Select the commits again.".into());
        }
        Ok(())
    };
    check_head()?;

    let selected: HashSet<_> = oids
        .iter()
        .map(|oid| Oid::from_str(oid).map_err(err))
        .collect::<Result<_>>()?;
    if selected.len() < 2 || selected.len() != oids.len() || message.trim().is_empty() {
        return Err("Select at least two different commits and enter a commit message.".into());
    }

    let mut remaining = selected.len();
    let mut span = Vec::new();
    let mut commit = repo.find_commit(expected).map_err(err)?;
    let original_tree = commit.tree_id();
    loop {
        let chosen = selected.contains(&commit.id());
        if chosen && commit.parent_count() > 1 {
            return Err("Merge commits can't be squashed. Uncheck the merge commit and try again.".into());
        }
        remaining -= usize::from(chosen);
        if remaining == 0 {
            span.push(commit);
            break;
        }
        if commit.parent_count() == 0 {
            return Err("All selected commits must belong to the checked-out branch.".into());
        }
        let parent = commit.parent(0).map_err(err)?;
        span.push(commit);
        commit = parent;
    }

    let oldest = span
        .pop()
        .expect("the selected span includes its oldest commit");
    let mut tree = oldest.tree().map_err(err)?;
    for commit in span
        .iter()
        .rev()
        .filter(|commit| selected.contains(&commit.id()))
    {
        tree = apply_patch(&repo, &tree, commit)?;
    }
    let parents: Vec<_> = oldest.parents().collect();
    let parents: Vec<_> = parents.iter().collect();
    let signature = repo.signature().map_err(err)?;
    let squashed = repo
        .commit(
            None,
            &oldest.author(),
            &signature,
            message.trim(),
            &tree,
            &parents,
        )
        .map_err(err)?;
    let mut tip = repo.find_commit(squashed).map_err(err)?;

    for commit in span
        .iter()
        .rev()
        .filter(|commit| !selected.contains(&commit.id()))
    {
        tree = apply_patch(&repo, &tree, commit)?;
        let message = commit
            .message()
            .ok_or_else(|| format!("Commit {} has a non-UTF-8 message.", commit.id()))?;
        // Unchecked merges stay merges: the rewritten first parent plus the
        // original merged-in parents.
        let merged: Vec<_> = commit.parents().skip(1).collect();
        let parents: Vec<_> = std::iter::once(&tip).chain(merged.iter()).collect();
        let oid = repo
            .commit(None, &commit.author(), &signature, message, &tree, &parents)
            .map_err(err)?;
        tip = repo.find_commit(oid).map_err(err)?;
    }
    if tree.id() != original_tree {
        return Err("Squashing this selection would change the final files. Try selecting adjacent commits.".into());
    }

    check_head()?;
    repo.reference_matching(
        &branch_ref,
        tip.id(),
        true,
        expected,
        "squash: combine selected commits",
    )
    .map_err(err)?;
    Ok(())
}

fn apply_patch<'repo>(
    repo: &'repo Repository,
    current: &Tree<'repo>,
    commit: &Commit<'repo>,
) -> Result<Tree<'repo>> {
    let parent_tree = commit
        .parent(0)
        .and_then(|parent| parent.tree())
        .map_err(err)?;
    let next_tree = commit.tree().map_err(err)?;
    if current.id() == parent_tree.id() {
        return Ok(next_tree);
    }
    let mut index = repo
        .merge_trees(&parent_tree, current, &next_tree, None)
        .map_err(err)?;
    if index.has_conflicts() {
        return Err(format!(
            "Commit {} conflicts after regrouping. Try selecting adjacent commits.",
            commit.id()
        ));
    }
    let oid = index.write_tree_to(repo).map_err(err)?;
    repo.find_tree(oid).map_err(err)
}
