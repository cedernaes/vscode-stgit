# The StGit window

The StGit window shows the stack of the current branch. Open it with `Ctrl+C Ctrl+I`. It follows the repository of the file you are editing, including files in submodules.

## What it shows

From the top down:

- **History**: the last few commits below the stack, for context. `Shift+H` chooses how many, from none to 40.
- **Applied patches** (`+`): the patches that are part of the branch. The top one, the one that `r` adds changes to, is marked `>`.
- **Index**: the changes you have staged.
- **Work Tree**: the changes you haven't staged.
- **Unapplied patches** (`-`): patches that are on the stack but not in the branch right now. Hidden patches (`!`) come last.

A patch shows the first line of its message. Tags mark a patch that changes nothing (`empty`) or that has no message (`no message`), and `[…]` means that the message has more lines. The number on the right is how many files the patch changes.

The header shows the branch, and its upstream branch if it has one. Its buttons reload the window, add your changes to the top patch, create an empty patch, open the [View menu](#view-options), and list every command.

## Moving around

| Key                             | Does                                                                                                                    |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| **Down** / **Up**, or `j` / `k` | Move between patches, or between the files of a patch.                                                                  |
| **Right**                       | Show the files of the patch and move to the first one.                                                                  |
| **Left**                        | Go back from a file to its patch.                                                                                       |
| **Space**                       | Show or hide the files of the patch.                                                                                    |
| **Enter**                       | On a patch, show or hide its files. On a file, open it.                                                                 |
| **Home** / **End**              | Go to the first or last row of the list you are in.                                                                     |
| **Page Up** / **Page Down**     | Move a page at a time.                                                                                                  |
| `{` / `}`                       | Go to the start of the previous or next group: history, applied patches, Index, Work Tree, unapplied or hidden patches. |

## Marking patches

Several commands work on more than one patch: squashing, deleting, moving, pushing and popping. They act on the **marked** patches, or on the patch at the cursor if none is marked.

- `m` marks the patch at the cursor and moves to the next patch.
- `u` unmarks it and moves to the next patch.

You can also click the circle at the start of a row.

## View options

The eye button in the header opens the **View menu**. Each option has keys that start with `t`:

| Keys  | Shows                                                                                                           |
| ----- | --------------------------------------------------------------------------------------------------------------- |
| `t u` | Unknown files: files that Git doesn't track yet, in the Work Tree.                                              |
| `t i` | Ignored files, in the Work Tree. A folder that is ignored as a whole is one row.                                |
| `t n` | The name of each patch, before its description. The name is what `stg` takes in a terminal.                     |
| `t w` | Moves the Index and Work Tree: above the patches, between the applied and unapplied ones, or below all of them. |

Settings choose how the window starts: see [Settings](../reference/settings.md).

## Finding the patches that change a file

Put the cursor on a file and press `f` to highlight every applied patch that changes that file. On a patch, `f` highlights the patches that change any of its files. `Shift+F` removes the highlighting.

## Submodules

On a submodule in a patch or the Work Tree, **Enter** opens the submodule's own stack in the window. `-` goes back to the repository it belongs to.

## Keeping it up to date

The window reloads by itself when files or the stack change. To reload it by hand, press `g`.

If you change the branch with plain Git, for example with `git commit`, the window says "StGit repair needed". Press `Ctrl+U G` to have StGit take in what Git did.

## Finding a command

Press `h` to list every command of the StGit window in the Command Palette, each with its key.
