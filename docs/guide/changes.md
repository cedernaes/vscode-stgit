# The Index and Work Tree

The **Work Tree** lists the changes you haven't staged, and the **Index** the changes you have. <Key command="stgit.refresh">r</Key> and <Key command="stgit.createPatch">c</Key> take the staged changes if there are any, so staging is how you choose what goes into a patch.

## Stage and unstage

<Key command="stgit.toggleChanges">i</Key> moves a change between the Work Tree and the Index:

- On a file of the Work Tree, <Key command="stgit.toggleChanges">i</Key> stages it. On an ignored file, it stages it anyway.
- On a file of the Index, <Key command="stgit.toggleChanges">i</Key> unstages it.
- On the **Work Tree** or **Index** row, <Key command="stgit.toggleChanges">i</Key> stages or unstages every change at once. New files that Git doesn't track yet aren't staged this way.

To stage only part of a file, show its diff with <Key command="stgit.showDiff">=</Key> and stage single hunks there: see [Diffs](diffs.md#work-with-hunks).

## Take a change out of the top patch

On a file of the top patch, <Key command="stgit.toggleChanges">i</Key> takes the file's changes out of the patch, and leaves them in the Work Tree. On the top patch itself, it takes out every change, and leaves the patch empty.

This is how to split a patch: take its changes out, then add them back a part at a time with <Key command="stgit.refresh">r</Key>, or into a new patch with <Key command="stgit.createPatch">c</Key>.

## Revert changes

<Key command="stgit.revertChanges">Shift+U</Key> throws changes away. It asks first, since nothing can bring them back.

- On a file of the Work Tree, <Key command="stgit.revertChanges">Shift+U</Key> restores the file as it is staged.
- On a file of the Index, <Key command="stgit.revertChanges">Shift+U</Key> restores the file as it was before the change. A new file is deleted. If the file also has changes that aren't staged, <Key command="stgit.revertChanges">Shift+U</Key> reverts nothing and says so: revert or stage those first.
- On the **Work Tree** or **Index** row, <Key command="stgit.revertChanges">Shift+U</Key> reverts every change there. Untracked and ignored files are left alone.
- On an untracked or ignored file, <Key command="stgit.revertChanges">Shift+U</Key> moves the file to the trash. Where there is no trash, as in WSL without a desktop, it asks whether to delete the file for good.

## Untracked and ignored files

The Work Tree lists files that Git doesn't track only when you ask for them: <Key command="stgit.toggleShowingUnknown">t u</Key> shows unknown files, and <Key command="stgit.toggleShowingIgnored">t i</Key> ignored files. See [View options](stgit-window.md#view-options).

## Conflicts

When pushing a patch, rebasing or merging stops at a conflict, the conflicted files are marked `U`.

1. Open a file with **Enter** and resolve the conflict. VS Code shows the conflict markers with buttons to accept either side.
2. To compare the sides, put the cursor on the file in the Index and press <Key command="stgit.showDiff">=</Key>. A list offers four diffs: base to theirs, base to ours, ours to the Work Tree, and theirs to the Work Tree.
3. When the file is resolved, press <Key command="stgit.resolveConflict">Shift+R</Key> to mark it so.
4. Then go on: press <Key command="stgit.refresh">r</Key> to add the resolution to the patch.

On a conflicted file in the Work Tree, <Key command="stgit.revertChanges">Shift+U</Key> merges it again, which throws away what you have done to it.
