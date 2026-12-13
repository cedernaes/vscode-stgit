# Patches

A patch is a commit on the stack. You can change any patch at any time, not only the top one, and StGit rebuilds the patches above it.

## Create a patch

- `c` creates a patch of your changes. The message editor opens below the StGit window; write the message and press `Ctrl+Enter` (or `Ctrl+C Ctrl+C`). The patch takes the staged changes if there are any, or else all the changes in the Work Tree.
- `Shift+N` creates an empty patch, named "New patch", on top of the stack. Add changes to it later with `r`, and give it a message with `e`.

In the message editor, the lines above the message say the patch's name, author and date, which you can change. Leave the name empty to have StGit make one from the message. An empty message creates no patch.

To cancel, click **Cancel** in the StGit window, or press **Escape** there. Closing the editor without saving cancels too; closing it after saving commits.

## Add changes to a patch

- `r` adds your changes to the top patch: only the staged ones if there are any, or else all the changes in the Work Tree.
- `Ctrl+U R` adds them to the marked patch, or to the patch at the cursor. It must be an applied patch.

To add only some changes, stage them first: see [The Index and Work Tree](changes.md).

## Edit a message

`e` opens the message of the patch at the cursor in the message editor. Change it and press `Ctrl+Enter`. You can rename the patch or change its author on the lines above the message, too.

## Squash patches

`Shift+S` squashes the marked patches into one:

1. Mark the patches with `m`.
2. Press `Shift+S`. A list shows the message of each marked patch, all of them checked.
3. Uncheck the messages you don't want in the new patch, and press **Enter**. To keep only the first message, uncheck the others.
4. The message editor opens with the checked messages. Edit them if you like, and press `Ctrl+Enter` to squash.

The squashed patch takes the place of the lowest of the patches. Its name comes from the message, unless you write one on the `Patch:` line.

## Delete patches

`Shift+D` deletes the marked patches, or the patch at the cursor, with the changes they make. If you delete one by mistake, [undo](history.md#undo) brings it back.

## Reorder patches

1. Mark the patches to move with `m`.
2. Put the cursor on the patch they should go below, and press `Shift+M`.

On the Index or Work Tree, `Shift+M` moves the marked patches to the top of the stack instead. Patches can't go below an unapplied patch.

## Push and pop

Popping a patch takes it out of the branch, but keeps it on the stack as an unapplied patch. Pushing it puts it back.

| Key        | Does                                                                                                                                      |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `>`        | Push the next unapplied patch.                                                                                                            |
| `<`        | Pop the top patch.                                                                                                                        |
| `Ctrl+U >` | Push several patches, or all of them. A list offers each number of patches, with the patch that ends up on top; type a number to pick it. |
| `Ctrl+U <` | Pop several patches, or all of them, the same way.                                                                                        |
| `Shift+G`  | Push or pop patches until the patch at the cursor is the top one. On a commit of the history, pop every patch.                            |
| `Shift+P`  | Push the marked patches, or pop them if they are applied. A patch can be pushed out of order.                                             |

## Copy a commit ID

Run **StGit: Copy Full Commit SHA** from the Command Palette to copy the commit ID of the patch or commit at the cursor.
