# Branches and remotes

## Switch branches

`Shift+B` lists the local branches. Pick one to switch to it, or pick **Create new branch**.

Your uncommitted changes come along to the other branch. If they clash with it, because the branches have different versions of a file you have changed, the window offers to switch anyway and merge your changes into the other branch. Where they conflict, the files are left with conflicts to resolve, as described in [Conflicts](changes.md#conflicts).

`Ctrl+C Shift+B` creates a branch where you are and switches to it, with a stack of its own.

## Rebase

`Ctrl+C Ctrl+B` moves the stack onto another branch, such as the latest `origin/main`: pick the branch from the list. StGit pops the patches, moves the base of the branch, and pushes them back one by one. If a patch no longer applies, it stops at the conflict: resolve it, add the resolution with `r`, and push the rest with `Ctrl+U >`.

Fetch first to rebase onto the latest version of a remote branch.

## Remotes

The header shows the branch's upstream branch, if it has one, as in `main <-> origin/*`, where `*` stands for a branch of the same name.

| Key        | Does                                                                                                   |
| ---------- | ------------------------------------------------------------------------------------------------------ |
| `Ctrl+C F` | Fetch from the remote of the upstream branch. If there is none, pick a remote.                         |
| `Ctrl+C P` | Push the branch to its upstream branch, after asking. If it has none, pick one first.                  |
| `Ctrl+U P` | Force-push the branch, after asking. This is what you need after changing patches that you had pushed. |
| `Ctrl+C R` | Pick the remote to fetch from.                                                                         |
| `Ctrl+C U` | Pick the upstream branch to push to, start a new one on a remote, or clear it.                         |

When the remote suggests opening a pull request after a push, as GitHub does, the window offers to open its page.
