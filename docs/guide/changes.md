# The Index and Work Tree

The **Work Tree** lists the changes you haven't staged, and the **Index** the changes you have. `r` and `c` take the staged changes if there are any, so staging is how you choose what goes into a patch.

## Stage and unstage

`i` moves a change between the Work Tree and the Index:

- On a file of the Work Tree, `i` stages it. On an ignored file, it stages it anyway.
- On a file of the Index, `i` unstages it.
- On the **Work Tree** or **Index** row, `i` stages or unstages every change at once. New files that Git doesn't track yet aren't staged this way.

To stage only part of a file, show its diff with `=` and stage single hunks there: see [Diffs](diffs.md#work-with-hunks).

## Take a change out of the top patch

On a file of the top patch, `i` takes the file's changes out of the patch, and leaves them in the Work Tree. On the top patch itself, it takes out every change, and leaves the patch empty.

This is how to split a patch: take its changes out, then add them back a part at a time with `r`, or into a new patch with `c`.

## Revert changes

`U` throws changes away. It asks first, since nothing can bring them back.

- On a file of the Work Tree, `U` restores the file as it is staged.
- On a file of the Index, `U` restores the file as it was before the change. A new file is deleted. If the file also has changes that aren't staged, `U` reverts nothing and says so: revert or stage those first.
- On the **Work Tree** or **Index** row, `U` reverts every change there. Untracked and ignored files are left alone.
- On an untracked or ignored file, `U` moves the file to the trash. Where there is no trash, as in WSL without a desktop, it asks whether to delete the file for good.

## Untracked and ignored files

The Work Tree lists files that Git doesn't track only when you ask for them: `t u` shows unknown files, and `t i` ignored files. See [View options](stgit-window.md#view-options).

## Conflicts

When pushing a patch, rebasing or merging stops at a conflict, the conflicted files are marked `U`.

1. Open a file with **Enter** and resolve the conflict. VS Code shows the conflict markers with buttons to accept either side.
2. To compare the sides, put the cursor on the file in the Index and press `=`. A list offers four diffs: base to theirs, base to ours, ours to the Work Tree, and theirs to the Work Tree.
3. When the file is resolved, press `Shift+R` to mark it so.
4. Then go on: press `r` to add the resolution to the patch.

On a conflicted file in the Work Tree, `U` merges it again, which throws away what you have done to it.
