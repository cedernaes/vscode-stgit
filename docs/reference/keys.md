# Keys

Keys work while the StGit window has the keyboard, unless they are listed under another place. Two keys separated by a space, such as `t u`, are pressed one after the other.

## Anywhere

| Key             | Does                                            |
| --------------- | ----------------------------------------------- |
| `Ctrl+C Ctrl+I` | Open the StGit window, or move to it.           |
| `Ctrl+X =`      | In a file, show its unstaged changes as a diff. |

## Moving around

| Key                          | Does                                                       |
| ---------------------------- | ---------------------------------------------------------- |
| **Down** / **Up**, `j` / `k` | Move between patches, or between the files of a patch.     |
| **Right** / **Left**         | Move into the files of a patch, or back out.               |
| **Space**                    | Show or hide the files of the patch.                       |
| **Enter**                    | On a patch, show or hide its files. On a file, open it.    |
| **Home** / **End**           | Go to the first or last row of the list you are in.        |
| **Page Up** / **Page Down**  | Move a page at a time.                                     |
| `{` / `}`                    | Go to the start of the previous or next group of rows.     |
| `m` / `u`                    | Mark or unmark the patch, and move to the next one.        |
| `-`                          | From a submodule, go back to the repository it belongs to. |

## Patches

| Key        | Does                                                            |
| ---------- | --------------------------------------------------------------- |
| `c`        | Create a patch of your changes, with a message.                 |
| `Shift+N`  | Create an empty patch.                                          |
| `r`        | Add your changes to the top patch.                              |
| `Ctrl+U R` | Add your changes to the marked patch, or the one at the cursor. |
| `e`        | Edit the message of the patch.                                  |
| `Shift+S`  | Squash the marked patches.                                      |
| `Shift+D`  | Delete the marked patches, or the one at the cursor.            |
| `Shift+M`  | Move the marked patches below the one at the cursor.            |
| `>` / `<`  | Push the next patch, or pop the top one.                        |
| `Ctrl+U >` | Push several patches, or all of them.                           |
| `Ctrl+U <` | Pop several patches, or all of them.                            |
| `Shift+G`  | Push or pop until the patch at the cursor is on top.            |
| `Shift+P`  | Push or pop the marked patches.                                 |

## The Index and Work Tree

| Key       | Does                                                        |
| --------- | ----------------------------------------------------------- |
| `i`       | Stage or unstage a change, or take it out of the top patch. |
| `Shift+U` | Revert a change. It asks first.                             |
| `Shift+R` | Mark a conflicted file as resolved.                         |

## Diffs

| Key       | Does                                                  |
| --------- | ----------------------------------------------------- |
| `=`       | Show the diff of the patch or file beside the window. |
| `Alt+=`   | Show the diff and move to it.                         |
| `+`       | Show VS Code's side-by-side diff of the file.         |
| `d r`     | Show one diff of a range of patches.                  |
| `o`       | Open the file as the patch has it.                    |
| `f`       | Highlight the patches that change the file.           |
| `Shift+F` | Remove the highlighting.                              |
| `Ctrl+R`  | Enter or leave Review mode.                           |

## In a diff

| Key             | Does                                     |
| --------------- | ---------------------------------------- |
| `n` / `p`       | Go to the next or previous hunk.         |
| `s` / `u`       | Stage or unstage the hunk.               |
| `Ctrl+C Ctrl+S` | Split the hunk at the cursor.            |
| `Ctrl+C Ctrl+A` | Make the change of the hunk in the file. |
| `Ctrl+C Ctrl+U` | Undo the change of the hunk in the file. |
| **Enter**       | Open the file at the cursor.             |
| `h`             | List the commands of the diff.           |

## History

| Key                   | Does                                                    |
| --------------------- | ------------------------------------------------------- |
| `Ctrl+Shift+.`        | Commit the lowest patch.                                |
| `Ctrl+Shift+,`        | Uncommit the commit below the stack.                    |
| `Ctrl+C Ctrl+C`       | Commit up to the patch, or uncommit down to the commit. |
| `Ctrl+Shift+-`        | Undo.                                                   |
| `Ctrl+C Ctrl+Shift+-` | Redo.                                                   |
| `Ctrl+U Ctrl+Shift+-` | Undo, overwriting changes in the Work Tree.             |
| `Shift+H`             | Choose how many commits of history to show.             |

## Branches and remotes

| Key              | Does                                     |
| ---------------- | ---------------------------------------- |
| `Shift+B`        | Switch to another branch, or create one. |
| `Ctrl+C Shift+B` | Create a branch.                         |
| `Ctrl+C Ctrl+B`  | Rebase the stack onto another branch.    |
| `Ctrl+C F`       | Fetch.                                   |
| `Ctrl+C P`       | Push.                                    |
| `Ctrl+U P`       | Force-push.                              |
| `Ctrl+C R`       | Choose the remote.                       |
| `Ctrl+C U`       | Choose the upstream branch.              |

## View

| Key   | Does                               |
| ----- | ---------------------------------- |
| `t u` | Show or hide unknown files.        |
| `t i` | Show or hide ignored files.        |
| `t n` | Show or hide the names of patches. |
| `t w` | Move the Index and Work Tree.      |

## Other

| Key        | Does                                                |
| ---------- | --------------------------------------------------- |
| `!`        | Run a StGit command on the marked patches.          |
| `Ctrl+U !` | Run a Git command on the marked patches.            |
| `g`        | Reload the window.                                  |
| `Ctrl+U G` | Repair the stack after changes made with plain Git. |
| `h`        | List every command, with its key.                   |
| **Escape** | Cancel the commit message you are writing.          |

## In the message editor

| Key                              | Does                |
| -------------------------------- | ------------------- |
| `Ctrl+Enter`, or `Ctrl+C Ctrl+C` | Commit the message. |
