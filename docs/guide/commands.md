# Running commands

The StGit window has keys for the most common StGit commands. For the others, such as `stg hide`, `stg pick`, `stg rename` or `stg export`, you can run any command from the window, with the patches you have marked filled in.

## Run a StGit command

1. Mark the patches you want the command to act on, or put the cursor on one.
2. Press <Key command="stgit.runStGitCommand">Shift+1</Key>. A box opens with `stg` and the names of the patches, and the cursor after `stg`.
3. Type the command, for example `rename`, and anything else it needs, and press **Enter**.

For example, to rename a patch, put the cursor on it, press <Key command="stgit.runStGitCommand">Shift+1</Key>, type `rename ` and then the new name at the end: `stg rename old-name new-name`.

## Run a Git command

<Key command="stgit.runGitCommand">Ctrl+U Shift+1</Key> does the same with `git` and the commit IDs of the patches, for example to run `git show` on them.

## What you see

What the command prints goes to the **StGit Command** output, which opens below if there is anything to show. If the command fails, a message says why, with a button to show the output. The StGit window reloads when the command has finished.

The command runs in a shell in the repository, so you can quote and pipe as in a terminal. It can't ask you anything, though: a command that would open an editor fails instead, and Git doesn't ask for passwords. Give a message with `-m`, or run such commands in a terminal.

## Find a command

<Key command="stgit.help">h</Key> lists every command of the StGit window in the Command Palette, each with its key. In a diff, <Key command="sdiff.help">h</Key> lists the commands of the diff.
