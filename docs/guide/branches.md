# Branches and remotes

## Switch branches

<Key command="stgit.switchBranch">Shift+B</Key> lists the local branches. Pick one to switch to it, or pick **Create new branch**.

Your uncommitted changes come along to the other branch. If they clash with it, because the branches have different versions of a file you have changed, the window offers to switch anyway and merge your changes into the other branch. Where they conflict, the files are left with conflicts to resolve, as described in [Conflicts](changes.md#conflicts).

<Key command="stgit.createBranch">Ctrl+C Shift+B</Key> creates a branch where you are and switches to it, with a stack of its own.

## Rebase

<Key command="stgit.rebase">Ctrl+C Ctrl+B</Key> moves the stack onto another branch, such as the latest `origin/main`: pick the branch from the list. StGit pops the patches, moves the base of the branch, and pushes them back one by one. If a patch no longer applies, it stops at the conflict: resolve it, add the resolution with <Key command="stgit.refresh">r</Key>, and push the rest with <Key command="stgit.pushPatchCount">Ctrl+U Shift+.</Key>.

Fetch first to rebase onto the latest version of a remote branch.

## Remotes

The header shows the branch's upstream branch, if it has one, as in `main <-> origin/*`, where `*` stands for a branch of the same name.

| Key                                                      | Does                                                                                                   |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| <Key command="stgit.gitFetch">Ctrl+C f</Key>             | Fetch from the remote of the upstream branch. If there is none, pick a remote.                         |
| <Key command="stgit.gitPush">Ctrl+C p</Key>              | Push the branch to its upstream branch, after asking. If it has none, pick one first.                  |
| <Key command="stgit.gitForcePush">Ctrl+U p</Key>         | Force-push the branch, after asking. This is what you need after changing patches that you had pushed. |
| <Key command="stgit.selectRemote">Ctrl+C r</Key>         | Pick the remote to fetch from.                                                                         |
| <Key command="stgit.selectUpstreamBranch">Ctrl+C u</Key> | Pick the upstream branch to push to, start a new one on a remote, or clear it.                         |

When the remote suggests opening a pull request after a push, as GitHub does, the window offers to open its page.
