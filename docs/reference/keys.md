# Keys

Keys work while the StGit window has the keyboard, unless they are listed under another place. Two keys separated by a space, such as `t u`, are pressed one after the other.

The keys here are the default ones, named as on a US keyboard; with another layout, a key may type something else. In VS Code, click a key to see the one you have, in your layout, in **Keyboard Shortcuts**, where you can change it too. <KeyboardShortcuts>Keyboard Shortcuts</KeyboardShortcuts> lists all of StGit's keys.

The keys that move around the StGit window are part of it, and can't be changed: the arrow keys, `j` and `k`, **Space**, **Enter**, **Home**, **End**, **Page Up**, **Page Down**, `{` and `}`.

## Anywhere

| Key                                                     | Does                                            |
| ------------------------------------------------------- | ----------------------------------------------- |
| <Key command="stgit.open">Ctrl+C Ctrl+I</Key>           | Open the StGit window, or move to it.           |
| <Key command="sdiff.openCurrentFileDiff">Ctrl+X =</Key> | In a file, show its unstaged changes as a diff. |

## Moving around

| Key                                                                               | Does                                                       |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| **Down** / **Up**, `j` / `k`                                                      | Move between patches, or between the files of a patch.     |
| **Right** / **Left**                                                              | Move into the files of a patch, or back out.               |
| **Space**                                                                         | Show or hide the files of the patch.                       |
| **Enter**                                                                         | On a patch, show or hide its files. On a file, open it.    |
| **Home** / **End**                                                                | Go to the first or last row of the list you are in.        |
| **Page Up** / **Page Down**                                                       | Move a page at a time.                                     |
| `{` / `}`                                                                         | Go to the start of the previous or next group of rows.     |
| <Key command="stgit.markPatch">m</Key> / <Key command="stgit.unmarkPatch">u</Key> | Mark or unmark the patch, and move to the next one.        |
| <Key command="stgit.navigateToParent">-</Key>                                     | From a submodule, go back to the repository it belongs to. |

## Patches

| Key                                                                                             | Does                                                            |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| <Key command="stgit.createPatch">c</Key>                                                        | Create a patch of your changes, with a message.                 |
| <Key command="stgit.newPatch">Shift+N</Key>                                                     | Create an empty patch.                                          |
| <Key command="stgit.refresh">r</Key>                                                            | Add your changes to the top patch.                              |
| <Key command="stgit.refreshSpecific">Ctrl+U r</Key>                                             | Add your changes to the marked patch, or the one at the cursor. |
| <Key command="stgit.editCommitMessage">e</Key>                                                  | Edit the message of the patch.                                  |
| <Key command="stgit.squashPatches">Shift+S</Key>                                                | Squash the marked patches.                                      |
| <Key command="stgit.deletePatches">Shift+D</Key>                                                | Delete the marked patches, or the one at the cursor.            |
| <Key command="stgit.movePatchesTo">Shift+M</Key>                                                | Move the marked patches below the one at the cursor.            |
| <Key command="stgit.pushNextPatch">Shift+.</Key> / <Key command="stgit.popCurrentPatch"><</Key> | Push the next patch, or pop the top one.                        |
| <Key command="stgit.pushPatchCount">Ctrl+U Shift+.</Key>                                        | Push several patches, or all of them.                           |
| <Key command="stgit.popPatchCount">Ctrl+U <</Key>                                               | Pop several patches, or all of them.                            |
| <Key command="stgit.gotoPatch">Shift+G</Key>                                                    | Push or pop until the patch at the cursor is on top.            |
| <Key command="stgit.pushOrPopPatches">Shift+P</Key>                                             | Push or pop the marked patches.                                 |

## The Index and Work Tree

| Key                                                | Does                                                        |
| -------------------------------------------------- | ----------------------------------------------------------- |
| <Key command="stgit.toggleChanges">i</Key>         | Stage or unstage a change, or take it out of the top patch. |
| <Key command="stgit.revertChanges">Shift+U</Key>   | Revert a change. It asks first.                             |
| <Key command="stgit.resolveConflict">Shift+R</Key> | Mark a conflicted file as resolved.                         |

## Diffs

| Key                                                     | Does                                                  |
| ------------------------------------------------------- | ----------------------------------------------------- |
| <Key command="stgit.showDiff">=</Key>                   | Show the diff of the patch or file beside the window. |
| <Key command="stgit.openDiff">Alt+=</Key>               | Show the diff and move to it.                         |
| <Key command="stgit.openDiffEditor">Shift+=</Key>       | Show VS Code's side-by-side diff of the file.         |
| <Key command="stgit.showDiffRange">d r</Key>            | Show one diff of a range of patches.                  |
| <Key command="stgit.openFileInPatch">Ctrl+C Enter</Key> | Open the file as the patch has it.                    |
| <Key command="stgit.highlightFile">f</Key>              | Highlight the patches that change the file.           |
| <Key command="stgit.cancelHighlighting">Shift+F</Key>   | Remove the highlighting.                              |
| <Key command="stgit.toggleReviewMode">Ctrl+R</Key>      | Enter or leave Review mode.                           |

## In a diff

| Key                                                                                       | Does                                     |
| ----------------------------------------------------------------------------------------- | ---------------------------------------- |
| <Key command="sdiff.gotoNextHunk">n</Key> / <Key command="sdiff.gotoPreviousHunk">p</Key> | Go to the next or previous hunk.         |
| <Key command="sdiff.stageHunk">s</Key> / <Key command="sdiff.unstageHunk">u</Key>         | Stage or unstage the hunk.               |
| <Key command="sdiff.splitHunk">Ctrl+C Ctrl+S</Key>                                        | Split the hunk at the cursor.            |
| <Key command="sdiff.applyHunk">Ctrl+C Ctrl+A</Key>                                        | Make the change of the hunk in the file. |
| <Key command="sdiff.revertHunk">Ctrl+C Ctrl+U</Key>                                       | Undo the change of the hunk in the file. |
| <Key command="sdiff.openFile">Enter</Key>                                                 | Open the file at the cursor.             |
| <Key command="sdiff.help">h</Key>                                                         | List the commands of the diff.           |

## History

| Key                                                              | Does                                                    |
| ---------------------------------------------------------------- | ------------------------------------------------------- |
| <Key command="stgit.commitPatch">Ctrl+Shift+.</Key>              | Commit the lowest patch.                                |
| <Key command="stgit.uncommitPatch">Ctrl+Shift+,</Key>            | Uncommit the commit below the stack.                    |
| <Key command="stgit.commitOrUncommitPatches">Ctrl+C Ctrl+C</Key> | Commit up to the patch, or uncommit down to the commit. |
| <Key command="stgit.undo">Ctrl+Shift+-</Key>                     | Undo.                                                   |
| <Key command="stgit.redo">Ctrl+C Ctrl+Shift+-</Key>              | Redo.                                                   |
| <Key command="stgit.hardUndo">Ctrl+U Ctrl+Shift+-</Key>          | Undo, overwriting changes in the Work Tree.             |
| <Key command="stgit.setHistorySize">Shift+H</Key>                | Choose how many commits of history to show.             |

## Branches and remotes

| Key                                                      | Does                                     |
| -------------------------------------------------------- | ---------------------------------------- |
| <Key command="stgit.switchBranch">Shift+B</Key>          | Switch to another branch, or create one. |
| <Key command="stgit.createBranch">Ctrl+C Shift+B</Key>   | Create a branch.                         |
| <Key command="stgit.rebase">Ctrl+C Ctrl+B</Key>          | Rebase the stack onto another branch.    |
| <Key command="stgit.gitFetch">Ctrl+C f</Key>             | Fetch.                                   |
| <Key command="stgit.gitPush">Ctrl+C p</Key>              | Push.                                    |
| <Key command="stgit.gitForcePush">Ctrl+U p</Key>         | Force-push.                              |
| <Key command="stgit.selectRemote">Ctrl+C r</Key>         | Choose the remote.                       |
| <Key command="stgit.selectUpstreamBranch">Ctrl+C u</Key> | Choose the upstream branch.              |

## View

| Key                                                    | Does                               |
| ------------------------------------------------------ | ---------------------------------- |
| <Key command="stgit.toggleShowingUnknown">t u</Key>    | Show or hide unknown files.        |
| <Key command="stgit.toggleShowingIgnored">t i</Key>    | Show or hide ignored files.        |
| <Key command="stgit.toggleShowingPatchNames">t n</Key> | Show or hide the names of patches. |
| <Key command="stgit.cycleIndexPosition">t w</Key>      | Move the Index and Work Tree.      |

## Other

| Key                                                     | Does                                                |
| ------------------------------------------------------- | --------------------------------------------------- |
| <Key command="stgit.runStGitCommand">Shift+1</Key>      | Run a StGit command on the marked patches.          |
| <Key command="stgit.runGitCommand">Ctrl+U Shift+1</Key> | Run a Git command on the marked patches.            |
| <Key command="stgit.reload">g</Key>                     | Reload the window.                                  |
| <Key command="stgit.repair">Ctrl+U g</Key>              | Repair the stack after changes made with plain Git. |
| <Key command="stgit.help">h</Key>                       | List every command, with its key.                   |
| <Key command="stgit.cancel">Escape</Key>                | Cancel the commit message you are writing.          |

## In the message editor

| Key                                                                  | Does                |
| -------------------------------------------------------------------- | ------------------- |
| <Key command="stgit.submitComment">Ctrl+C Ctrl+C or Ctrl+Enter</Key> | Commit the message. |
