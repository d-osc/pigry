//! Undo, drop and redo for commits that have not been pushed yet — the
//! Push Commits screen's per-commit actions. Every operation refuses to touch
//! a commit the upstream (or, without one, any remote-tracking branch)
//! already has, refuses while a merge/rebase/cherry-pick is in progress, and
//! checks that HEAD is still where the UI saw it.

use super::{err, Result};
use git2::{Commit, Oid, Repository, RepositoryState};
use std::collections::HashSet;
use std::path::Path;

#[derive(serde::Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UnpushedChange {
    /// HEAD before the action — what Redo restores.
    pub old_head: String,
    /// HEAD after the action — what Redo expects to find.
    pub new_head: String,
    /// Commits undone, dropped or restored.
    pub count: usize,
}

struct Context {
    repo: Repository,
    head: Oid,
    /// "origin/main", or "the remote" when the branch has no upstream.
    remote_label: String,
    upstream: Option<Oid>,
    /// Commits reachable from HEAD but from no protected (remote) ref.
    unpushed: HashSet<Oid>,
}

fn short(oid: Oid) -> String {
    oid.to_string()[..7].to_owned()
}

fn open(repo_path: &Path, expected_head: &str, action: &str) -> Result<Context> {
    let repo = Repository::discover(repo_path).map_err(err)?;
    if repo.state() != RepositoryState::Clean {
        return Err(format!(
            "Finish or abort the merge, rebase, cherry-pick or revert in progress before you {action}."
        ));
    }
    let head_ref = repo.head().map_err(|_| String::from("This branch has no commits yet."))?;
    if !head_ref.is_branch() {
        return Err(format!("Check out a branch to {action} — HEAD is detached."));
    }
    let head = head_ref.target().ok_or("HEAD does not point at a commit.")?;
    if head != Oid::from_str(expected_head).map_err(err)? {
        return Err("The branch moved since the list loaded. Refresh and try again.".into());
    }
    let branch = head_ref.shorthand().unwrap_or_default().to_owned();
    let (remote_label, upstream, protected) = match repo
        .find_branch(&branch, git2::BranchType::Local)
        .and_then(|local| local.upstream())
    {
        Ok(upstream) => {
            let name = upstream.name().ok().flatten().unwrap_or_default().to_owned();
            let oid = upstream.get().target();
            (name, oid, oid.into_iter().collect::<Vec<_>>())
        }
        Err(_) => {
            // No upstream: anything any remote-tracking branch has counts as pushed.
            let mut tips = Vec::new();
            for reference in repo.references_glob("refs/remotes/*").map_err(err)?.flatten() {
                if let Ok(commit) = reference.peel_to_commit() {
                    tips.push(commit.id());
                }
            }
            ("the remote".to_owned(), None, tips)
        }
    };
    let mut walk = repo.revwalk().map_err(err)?;
    walk.push(head).map_err(err)?;
    for tip in &protected {
        walk.hide(*tip).map_err(err)?;
    }
    let unpushed = walk.collect::<std::result::Result<HashSet<_>, _>>().map_err(err)?;
    drop(head_ref);
    Ok(Context { repo, head, remote_label, upstream, unpushed })
}

impl Context {
    fn unpushed_commit(&self, oid: &str) -> Result<Commit<'_>> {
        let oid = Oid::from_str(oid).map_err(err)?;
        if !self.unpushed.contains(&oid) {
            return Err(format!(
                "{} is already on {} — only commits that have not been pushed can be undone or dropped.",
                short(oid),
                self.remote_label
            ));
        }
        self.repo.find_commit(oid).map_err(err)
    }

    /// Commits in `base..HEAD`, oldest first; each must still be unpushed.
    fn range_from(&self, base: Oid) -> Result<Vec<Oid>> {
        let mut walk = self.repo.revwalk().map_err(err)?;
        walk.push(self.head).map_err(err)?;
        walk.hide(base).map_err(err)?;
        walk.set_sorting(git2::Sort::TOPOLOGICAL | git2::Sort::REVERSE).map_err(err)?;
        let range = walk.collect::<std::result::Result<Vec<_>, _>>().map_err(err)?;
        if let Some(pushed) = range.iter().find(|oid| !self.unpushed.contains(oid)) {
            return Err(format!(
                "Undoing this would also remove {}, which is already on {}. Nothing was changed.",
                short(*pushed),
                self.remote_label
            ));
        }
        Ok(range)
    }
}

fn first_parent(commit: &Commit<'_>) -> Result<Oid> {
    commit
        .parent_id(0)
        .map_err(|_| "The repository's first commit cannot be undone here.".to_owned())
}

/// Soft-resets the branch to before `oid` (or, with `None`, to where it left
/// the upstream), so that commit and every later one go back to Working
/// changes as staged changes. Nothing in the working tree is touched.
pub fn undo_unpushed_commits(repo_path: &Path, expected_head: &str, oid: Option<&str>) -> Result<UnpushedChange> {
    let ctx = open(repo_path, expected_head, "undo commits")?;
    let target = match oid {
        Some(oid) => first_parent(&ctx.unpushed_commit(oid)?)?,
        None => {
            let upstream = ctx.upstream.ok_or("This branch has no upstream to compare against.")?;
            ctx.repo.merge_base(ctx.head, upstream).map_err(err)?
        }
    };
    let count = ctx.range_from(target)?.len();
    if count == 0 {
        return Err("There are no unpushed commits to undo.".into());
    }
    let target = target.to_string();
    crate::gitcli::run_git(repo_path, &["reset", "--soft", &target])?;
    Ok(UnpushedChange { old_head: ctx.head.to_string(), new_head: target, count })
}

/// Removes one unpushed commit and replays the later ones on its parent,
/// like dropping it in an interactive rebase. The replay happens in memory
/// first, so a conflict refuses without changing anything; the branch then
/// moves with `reset --keep`, which refuses if working changes would be lost.
pub fn drop_unpushed_commit(repo_path: &Path, expected_head: &str, oid: &str) -> Result<UnpushedChange> {
    let ctx = open(repo_path, expected_head, "drop a commit")?;
    let dropped = ctx.unpushed_commit(oid)?;
    if dropped.parent_count() > 1 {
        return Err(format!("{} is a merge commit — use Undo instead of Drop here. Nothing was changed.", short(dropped.id())));
    }
    let parent = first_parent(&dropped)?;
    let range = ctx.range_from(parent)?;
    if range.first() != Some(&dropped.id()) {
        return Err("The selected commit is not on this branch's first-parent history.".into());
    }
    let mut onto = ctx.repo.find_commit(parent).map_err(err)?;
    for step in range.iter().skip(1) {
        let commit = ctx.repo.find_commit(*step).map_err(err)?;
        if commit.parent_count() != 1 {
            return Err(format!(
                "{} is a merge commit — use Undo instead of Drop here. Nothing was changed.",
                short(commit.id())
            ));
        }
        let mut index = ctx.repo.cherrypick_commit(&commit, &onto, 0, None).map_err(err)?;
        if index.has_conflicts() {
            return Err(format!(
                "Dropping {} would conflict with the later commit {} \"{}\". Nothing was changed — use Undo to keep the changes and edit them instead.",
                short(dropped.id()),
                short(commit.id()),
                commit.summary().unwrap_or_default()
            ));
        }
        let tree = ctx.repo.find_tree(index.write_tree_to(&ctx.repo).map_err(err)?).map_err(err)?;
        let committer = ctx.repo.signature().unwrap_or_else(|_| commit.committer().to_owned());
        let message = commit.message_raw().ok_or("A later commit message is not valid UTF-8.")?;
        let rewritten = ctx
            .repo
            .commit(None, &commit.author(), &committer, message, &tree, &[&onto])
            .map_err(err)?;
        onto = ctx.repo.find_commit(rewritten).map_err(err)?;
    }
    let new_head = onto.id().to_string();
    crate::gitcli::run_git(repo_path, &["reset", "--keep", &new_head]).map_err(|error| {
        format!(
            "Your working changes touch files the drop would rewrite — commit or stash them first. Nothing was changed. ({error})"
        )
    })?;
    Ok(UnpushedChange { old_head: ctx.head.to_string(), new_head, count: 1 })
}

/// Puts back what an undo or drop removed. `expected_head` is the HEAD the
/// undo produced; `restore` is the HEAD before it. An undo (HEAD is an
/// ancestor of `restore`) is redone with `reset --soft`, which never touches
/// files; a drop is redone with `reset --keep`.
pub fn redo_unpushed_change(repo_path: &Path, expected_head: &str, restore: &str) -> Result<UnpushedChange> {
    let repo = Repository::discover(repo_path).map_err(err)?;
    if repo.state() != RepositoryState::Clean {
        return Err("Finish or abort the Git operation in progress before you redo.".into());
    }
    let head_ref = repo.head().map_err(err)?;
    let head = head_ref.target().ok_or("HEAD does not point at a commit.")?;
    if !head_ref.is_branch() || head != Oid::from_str(expected_head).map_err(err)? {
        return Err("The branch moved after the undo, so Redo is no longer safe. Use the reflog (git reflog) to find the old commits.".into());
    }
    let restore_oid = Oid::from_str(restore).map_err(err)?;
    repo.find_commit(restore_oid)
        .map_err(|_| format!("Commit {} no longer exists.", short(restore_oid)))?;
    let mut walk = repo.revwalk().map_err(err)?;
    walk.push(restore_oid).map_err(err)?;
    walk.hide(head).map_err(err)?;
    let count = walk.count();
    let soft = repo.graph_descendant_of(restore_oid, head).map_err(err)?;
    let mode = if soft { "--soft" } else { "--keep" };
    crate::gitcli::run_git(repo_path, &["reset", mode, restore]).map_err(|error| {
        format!("Could not redo — commit or stash the working changes that overlap, then try again. ({error})")
    })?;
    Ok(UnpushedChange { old_head: head.to_string(), new_head: restore.to_owned(), count })
}
