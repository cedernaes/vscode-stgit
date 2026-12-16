# StGit Revived

StGit Revived lets you work with a stack of patches in VS Code: write a change as a series of small commits, and then fix, reorder, squash or split those commits while you work. It is a frontend to [StGit](https://stacked-git.github.io/), which keeps the patches as ordinary Git commits.

Most of what it does happens in one place, the **StGit window**. It lists your patches, the changes you haven't committed yet, and a few commits of history. You act on what is under the cursor with single keys, much like the Emacs mode for StGit that inspired it.

## Get started

1. Install [StGit](https://stacked-git.github.io/) 2.0 or later, so that the `stg` command works in a terminal.
2. Install [StGit Revived](https://marketplace.visualstudio.com/items?itemName=cedernaes.stgit-revived) from the VS Code Marketplace.
3. Open a file of a Git repository, and press <Key command="stgit.open">Ctrl+C Ctrl+I</Key>, or run **StGit: Open and Focus the StGit Patch Editor** from the Command Palette.
4. If the branch has no stack yet, the window offers to initialize it. Click the arrow next to "Initialize this branch for StGit".

In the StGit window, press <Key command="stgit.help">h</Key> to list every command it has. The guide shows the default keys; in VS Code, click a key to see yours.

## Your first patch

1. Change a file and save it. The change appears under **Work Tree**.
2. Press <Key command="stgit.createPatch">c</Key>. An editor opens below the StGit window, with room for the commit message.
3. Write the message and press <Key command="stgit.submitComment">Ctrl+C Ctrl+C or Ctrl+Enter</Key>. The patch is created, with your changes in it.
4. Change something else, put the cursor on the patch, and press <Key command="stgit.refresh">r</Key> to add the change to it.

## The guide

- [The StGit window](guide/stgit-window.md): what it shows, and how to move around and mark patches
- [Patches](guide/patches.md): create, update, edit, squash, delete, reorder, push and pop
- [The Index and Work Tree](guide/changes.md): stage, unstage and revert changes, and resolve conflicts
- [Diffs](guide/diffs.md): see what a patch, a file or a range of patches changes, and work with hunks
- [Branches and remotes](guide/branches.md): switch branches, rebase, fetch and push
- [History and undo](guide/history.md): turn patches into commits and back, and undo what StGit did
- [Review mode](guide/review-mode.md): step through patches with their diffs beside them
- [Running commands](guide/commands.md): run any `stg` or `git` command on the marked patches
- [Keys](reference/keys.md) and [settings](reference/settings.md)
