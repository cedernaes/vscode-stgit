# Diffs

## See what changed

| Key     | Shows                                                                                                       |
| ------- | ----------------------------------------------------------------------------------------------------------- |
| `=`     | The diff of the patch, commit or file at the cursor, beside the StGit window. The cursor stays where it is. |
| `Alt+=` | The same, and moves the cursor to the diff.                                                                 |
| `+`     | On a file, VS Code's side-by-side diff of it.                                                               |
| `d r`   | One diff of a range of patches. See below.                                                                  |
| `o`     | On a file, the whole file as the patch or commit has it. See below.                                         |

For a patch or commit, the diff starts with how many lines each file gains and loses.

## A range of patches

`d r` shows the changes of several patches together, as one diff: what the branch gains from the first of them to the last.

1. Put the cursor on the first patch of the range, and press `m` to mark it.
2. Move to the last patch of the range.
3. Press `d r`.

The range goes from the lowest to the highest of the marked patches and the one at the cursor, so you can also mark both ends, or more. It can start at a commit of the history. Unapplied patches can't be in a range, as they aren't part of the branch.

## A file as a patch has it

`o` on a file opens the file as it is in that patch or commit, read-only. On a file of the Index, it opens the staged version, and on the Work Tree, the file itself.

## Work with hunks

A diff opened from the StGit window has keys of its own:

| Key             | Does                                                                                       |
| --------------- | ------------------------------------------------------------------------------------------ |
| `n` / `p`       | Go to the next or previous hunk.                                                           |
| `s`             | Stage the hunk at the cursor.                                                              |
| `u`             | Unstage the hunk at the cursor.                                                            |
| `Ctrl+C Ctrl+S` | Split the hunk at the cursor into two, at the line of the cursor, to stage less at a time. |
| `Ctrl+C Ctrl+A` | Make the change of the hunk in the file.                                                   |
| `Ctrl+C Ctrl+U` | Undo the change of the hunk in the file.                                                   |
| **Enter**       | Open the file at the line of the cursor.                                                   |
| `h`             | List the commands of the diff.                                                             |

`Ctrl+C Ctrl+A` and `Ctrl+C Ctrl+U` change the file in its editor without saving it, so you can look before you save. With them, you can copy a hunk of any patch into your work, or take it back out.

## The diff of the file you are editing

In any file, `Ctrl+X =` shows the changes to it that you haven't staged, with the same keys.
