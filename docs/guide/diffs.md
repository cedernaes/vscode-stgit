# Diffs

## See what changed

| Key                                                     | Shows                                                                                                       |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| <Key command="stgit.showDiff">=</Key>                   | The diff of the patch, commit or file at the cursor, beside the StGit window. The cursor stays where it is. |
| <Key command="stgit.openDiff">Alt+=</Key>               | The same, and moves the cursor to the diff.                                                                 |
| <Key command="stgit.openDiffEditor">Shift+=</Key>       | On a file, VS Code's side-by-side diff of it.                                                               |
| <Key command="stgit.showDiffRange">d r</Key>            | One diff of a range of patches. See below.                                                                  |
| <Key command="stgit.openFileInPatch">Ctrl+C Enter</Key> | On a file, the whole file as the patch or commit has it. See below.                                         |

For a patch or commit, the diff starts with how many lines each file gains and loses.

## A range of patches

<Key command="stgit.showDiffRange">d r</Key> shows the changes of several patches together, as one diff: what the branch gains from the first of them to the last.

1. Put the cursor on one end of the range, or mark it with <Key command="stgit.markPatch">m</Key>.
2. Press <Key command="stgit.showDiffRange">d r</Key>, and pick the other end from the list. If the cursor is on another patch than the marked one, that patch comes first.

The range starts from the marked patch, or from the one at the cursor if none is marked. Either end can be a commit of the history. Unapplied patches can't be in a range, as they aren't part of the branch.

## A file as a patch has it

<Key command="stgit.openFileInPatch">Ctrl+C Enter</Key> on a file opens the file as it is in that patch or commit, read-only. On a file of the Index, it opens the staged version, and on the Work Tree, the file itself.

## Work with hunks

A diff opened from the StGit window has keys of its own:

| Key                                                                                       | Does                                                                                       |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| <Key command="sdiff.gotoNextHunk">n</Key> / <Key command="sdiff.gotoPreviousHunk">p</Key> | Go to the next or previous hunk.                                                           |
| <Key command="sdiff.stageHunk">s</Key>                                                    | Stage the hunk at the cursor.                                                              |
| <Key command="sdiff.unstageHunk">u</Key>                                                  | Unstage the hunk at the cursor.                                                            |
| <Key command="sdiff.splitHunk">Ctrl+C Ctrl+S</Key>                                        | Split the hunk at the cursor into two, at the line of the cursor, to stage less at a time. |
| <Key command="sdiff.applyHunk">Ctrl+C Ctrl+A</Key>                                        | Make the change of the hunk in the file.                                                   |
| <Key command="sdiff.revertHunk">Ctrl+C Ctrl+U</Key>                                       | Undo the change of the hunk in the file.                                                   |
| <Key command="sdiff.openFile">Enter</Key>                                                 | Open the file at the line of the cursor.                                                   |
| <Key command="sdiff.help">h</Key>                                                         | List the commands of the diff.                                                             |

<Key command="sdiff.applyHunk">Ctrl+C Ctrl+A</Key> and <Key command="sdiff.revertHunk">Ctrl+C Ctrl+U</Key> change the file in its editor without saving it, so you can look before you save. With them, you can copy a hunk of any patch into your work, or take it back out.

## The diff of the file you are editing

In any file, <Key command="sdiff.openCurrentFileDiff">Ctrl+X =</Key> shows the changes to it that you haven't staged, with the same keys.
