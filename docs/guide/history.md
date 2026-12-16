# History and undo

## Patches and commits

Above the patches, the window shows the last few commits of the branch below the stack. <Key command="stgit.setHistorySize">Shift+H</Key> chooses how many, from none to 40.

A patch becomes an ordinary commit, which StGit no longer manages, when you commit it. A commit becomes a patch again when you uncommit it. Only the lowest patches can be committed, and only the commits right below the stack uncommitted.

| Key                                                              | Does                                                                                                               |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| <Key command="stgit.commitPatch">Ctrl+Shift+.</Key>              | Commit the lowest patch.                                                                                           |
| <Key command="stgit.uncommitPatch">Ctrl+Shift+,</Key>            | Uncommit the commit right below the stack.                                                                         |
| <Key command="stgit.commitOrUncommitPatches">Ctrl+C Ctrl+C</Key> | On a patch, commit it and every patch below it. On a commit of the history, uncommit it and every commit above it. |

## Undo

StGit remembers what it did to the stack, so you can take it back:

| Key                                                     | Does                                                                           |
| ------------------------------------------------------- | ------------------------------------------------------------------------------ |
| <Key command="stgit.undo">Ctrl+Shift+-</Key>            | Undo the last StGit operation, such as a refresh, squash, delete, push or pop. |
| <Key command="stgit.redo">Ctrl+C Ctrl+Shift+-</Key>     | Redo what you undid.                                                           |
| <Key command="stgit.hardUndo">Ctrl+U Ctrl+Shift+-</Key> | Undo even when it means overwriting changes in the Work Tree. It asks first.   |

Undo doesn't bring back changes that were never in a patch: a reverted change in the Work Tree is gone.

## Repair

If you change the branch with plain Git, for example with `git commit` or `git rebase`, StGit's record of the stack no longer matches the branch, and the window says "StGit repair needed". Press <Key command="stgit.repair">Ctrl+U g</Key>: StGit turns new commits into patches, and takes in what else Git did.
