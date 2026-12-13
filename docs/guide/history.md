# History and undo

## Patches and commits

Above the patches, the window shows the last few commits of the branch below the stack. `Shift+H` chooses how many, from none to 40.

A patch becomes an ordinary commit, which StGit no longer manages, when you commit it. A commit becomes a patch again when you uncommit it. Only the lowest patches can be committed, and only the commits right below the stack uncommitted.

| Key             | Does                                                                                                               |
| --------------- | ------------------------------------------------------------------------------------------------------------------ |
| `Ctrl+Shift+.`  | Commit the lowest patch.                                                                                           |
| `Ctrl+Shift+,`  | Uncommit the commit right below the stack.                                                                         |
| `Ctrl+C Ctrl+C` | On a patch, commit it and every patch below it. On a commit of the history, uncommit it and every commit above it. |

## Undo

StGit remembers what it did to the stack, so you can take it back:

| Key                   | Does                                                                           |
| --------------------- | ------------------------------------------------------------------------------ |
| `Ctrl+Shift+-`        | Undo the last StGit operation, such as a refresh, squash, delete, push or pop. |
| `Ctrl+C Ctrl+Shift+-` | Redo what you undid.                                                           |
| `Ctrl+U Ctrl+Shift+-` | Undo even when it means overwriting changes in the Work Tree. It asks first.   |

Undo doesn't bring back changes that were never in a patch: a reverted change in the Work Tree is gone.

## Repair

If you change the branch with plain Git, for example with `git commit` or `git rebase`, StGit's record of the stack no longer matches the branch, and the window says "StGit repair needed". Press `Ctrl+U G`: StGit turns new commits into patches, and takes in what else Git did.
