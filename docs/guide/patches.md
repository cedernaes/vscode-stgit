# Patches

A patch is a commit on the stack. You can change any patch at any time, not only the top one, and StGit rebuilds the patches above it.

## Create a patch

- <Key command="stgit.createPatch">c</Key> creates a patch of your changes. The message editor opens below the StGit window; write the message and press <Key command="stgit.submitComment">Ctrl+C Ctrl+C or Ctrl+Enter</Key>. The patch takes the staged changes if there are any, or else all the changes in the Work Tree.
- <Key command="stgit.newPatch">Shift+N</Key> creates an empty patch, named "New patch", on top of the stack. Add changes to it later with <Key command="stgit.refresh">r</Key>, and give it a message with <Key command="stgit.editCommitMessage">e</Key>.

In the message editor, the lines above the message say the patch's name, author and date, which you can change. Leave the name empty to have StGit make one from the message. An empty message creates no patch.

To cancel, click **Cancel** in the StGit window, or press <Key command="stgit.cancel">Escape</Key> there. Closing the editor without saving cancels too; closing it after saving commits. Closing the StGit window also closes the editor, and loses the message without asking. Cancel first if you want to be asked.

## Add changes to a patch

- <Key command="stgit.refresh">r</Key> adds your changes to the top patch: only the staged ones if there are any, or else all the changes in the Work Tree.
- <Key command="stgit.refreshSpecific">Ctrl+U r</Key> adds them to the marked patch, or to the patch at the cursor. It must be an applied patch.

To add only some changes, stage them first: see [The Index and Work Tree](changes.md).

## Edit a message

<Key command="stgit.editCommitMessage">e</Key> opens the message of the patch at the cursor in the message editor. Change it and press <Key command="stgit.submitComment">Ctrl+C Ctrl+C or Ctrl+Enter</Key>. You can rename the patch or change its author on the lines above the message, too.

## Squash patches

<Key command="stgit.squashPatches">Shift+S</Key> squashes the marked patches into one:

1. Mark the patches with <Key command="stgit.markPatch">m</Key>.
2. Press <Key command="stgit.squashPatches">Shift+S</Key>. A list shows the message of each marked patch, all of them checked.
3. Uncheck the messages you don't want in the new patch, and press **Enter**. To keep only the first message, uncheck the others.
4. The message editor opens with the checked messages. Edit them if you like, and press <Key command="stgit.submitComment">Ctrl+C Ctrl+C or Ctrl+Enter</Key> to squash.

The squashed patch takes the place of the lowest of the patches. Its name comes from the message, unless you write one on the `Patch:` line.

## Delete patches

<Key command="stgit.deletePatches">Shift+D</Key> deletes the marked patches, or the patch at the cursor, with the changes they make. If you delete one by mistake, [undo](history.md#undo) brings it back.

## Reorder patches

1. Mark the patches to move with <Key command="stgit.markPatch">m</Key>.
2. Put the cursor on the patch they should go below, and press <Key command="stgit.movePatchesTo">Shift+M</Key>.

On the Index or Work Tree, <Key command="stgit.movePatchesTo">Shift+M</Key> moves the marked patches to the top of the stack instead. Patches can't go below an unapplied patch.

## Push and pop

Popping a patch takes it out of the branch, but keeps it on the stack as an unapplied patch. Pushing it puts it back.

| Key                                                      | Does                                                                                                                                      |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| <Key command="stgit.pushNextPatch">Shift+.</Key>         | Push the next unapplied patch.                                                                                                            |
| <Key command="stgit.popCurrentPatch"><</Key>             | Pop the top patch.                                                                                                                        |
| <Key command="stgit.pushPatchCount">Ctrl+U Shift+.</Key> | Push several patches, or all of them. A list offers each number of patches, with the patch that ends up on top; type a number to pick it. |
| <Key command="stgit.popPatchCount">Ctrl+U <</Key>        | Pop several patches, or all of them, the same way.                                                                                        |
| <Key command="stgit.gotoPatch">Shift+G</Key>             | Push or pop patches until the patch at the cursor is the top one. On a commit of the history, pop every patch.                            |
| <Key command="stgit.pushOrPopPatches">Shift+P</Key>      | Push the marked patches, or pop them if they are applied. A patch can be pushed out of order.                                             |

## Copy a commit ID

Run **StGit: Copy Full Commit SHA** from the Command Palette to copy the commit ID of the patch or commit at the cursor.
