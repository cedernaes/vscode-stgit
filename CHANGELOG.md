# Changelog

All notable changes to this extension are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [2.6.0] - 2026-12-16

### Added

- Press `Ctrl+C Enter` on a file of a patch to open the file as that patch has it, read-only. On a file of the Index, it opens the staged version.
- Press `Ctrl+U >` or `Ctrl+U <` to push or pop several patches at once, or all of them. Pick how many from a list, or type the number.
- Press `{` or `}` to move to the start of the previous or next group of rows: history, applied, Index, Work Tree, unapplied or hidden.
- Press `d r` to see one diff of a range of patches: from the marked patch, or the one at the cursor, to one you pick from a list.
- Press `!` to run a StGit command, or `Ctrl+U !` for a Git command. The command starts with the names of the marked patches, or of the patch at the cursor (for Git, their commit IDs). Its output is in the "StGit Command" output.
- A View menu (the eye button in the header of the StGit window) lists what the window can show, checked if it does, with the keys that toggle each.
- Press `t n`, or use the View menu, to show the name of each patch before its description. The `stgit.showPatchNames` setting shows them from the start.
- Press `t i`, or use the View menu, to list the files that Git ignores in the Work Tree. A folder that is ignored as a whole is one row. Press `i` on an ignored file to stage it anyway. The `stgit.showIgnoredFiles` setting lists them from the start.
- Press `t w`, or use the View menu, to move the Index and Work Tree above the patches or below all of them, instead of between the applied and unapplied patches. The `stgit.indexPosition` setting chooses where they start.
- A [user guide](https://cedernaes.github.io/vscode-stgit/) explains each feature and its keys. Run **StGit: Open the User Guide**, which `h` lists, to read it in VS Code, where clicking a key shows your own key for it in Keyboard Shortcuts.

### Changed

- Showing unknown files moved from `t` to `t u`, so that `t` starts the keys of the view options, as in stgit.el.
- Switching branches with `Shift+B` takes uncommitted changes along to the other branch. It used to refuse while there were any. If the changes clash with the other branch, it offers to merge them into it.
- Squashing patches with `Shift+S` lists the messages of the marked patches, all checked: uncheck those to leave out. The message editor then opens with the checked messages, to edit before squashing. It used to take the message of one of the patches, without editing.
- Review mode takes up less room:
    - The details of the patch are only as tall as their text, up to 40% of the StGit window instead of half of it.
    - Drag the top edge of the details to make them taller or shorter. Double-click it to fit them to their text again.
    - Leaving Review mode with `Ctrl+R` closes its diff beside the StGit window.

### Removed

- The **StGit: Create Branch** command and its key `Ctrl+C Shift+B`. Pick **Create new branch** in the list of `Shift+B` instead, which also takes uncommitted changes along now.

### Fixed

- Hidden patches are now listed with the unapplied patches, below the Work Tree. They used to be treated as applied, so the last hidden patch was taken for the top patch, and pop, commit and refresh acted on hidden patches.
- Reverting changes with `U` is safer:
    - Reverting a staged file no longer throws away the changes to it that weren't staged. If there are any, `U` reverts nothing and says so.
    - `U` asks first, and says what will be lost.
    - Reverting the whole Work Tree works while untracked files are shown, and leaves them alone.
    - Reverting an untracked file moves it to the trash, or deletes it if there is no trash.

## [2.5.0] - 2026-12-15

### Fixed

- The StGit window now makes better use of narrow panes:
    - The Status column is only as wide as its symbols.
    - The Files column shows only how many files each patch has.
    - A renamed file shows how similar it is to its old version, such as "91%", before its name.
    - A long branch name stays on one line and ends in "…"; its tooltip shows all of it.
    - A thin moving line under the header shows loading, instead of a spinner next to the branch name.
    - In panes narrower than 400 pixels, the buttons to reload, refresh and create a patch are hidden. Their keys and the "…" menu still work.
- Fixed so it's possible to open renamed files (they tried to open the file under its old name).

## [2.4.0] - 2026-12-12

### Added

- The StGit window now says when StGit is older than 2.0, which the extension needs. It used to offer to initialize the branch instead.

### Removed

- Removed the `stgit-buffer` language, left over from before the StGit window became a web view. VS Code used to pick it for any file named `StGit`.
- Removed what was left of the support for StGit 1.x, which the StGit window could no longer list patches with. StGit 2.0 or later is required.

### Fixed

- The `stgit` output channel now logs the version of StGit when the extension starts. It used to log an empty version.
- When a rebase stops at a conflict, the message now says so. It used to say only which commit StGit was rebasing to.
- Commands that move the cursor in the StGit window, such as marking a patch, now work right after the window opens or moves to another group. They used to be lost while the window was still loading.

## [2.3.0] - 2026-12-11

### Added

- Press `Ctrl+R` in StGit to enter _Review mode_ to make it easy to review patches or individual files. The lower half shows a commit summary (commit message and change totals), and the side pane shows the `git diff` for the currently selected file or patch.
- The `stgit` output channel logs what `git` and `stg` commands are executed on the _debug_ level (background polling is logged on the _trace_ level).

### Fixed

- The `stgit` output channel no longer logs a failed `stg top` on every refresh while all patches are popped.
- Merge commits in the history now list the files they changed compared with their first parent, as their diff already showed. They used to list no files.
- The first commit of a repository (or any commit without a parent) now lists its files in the history, and its diff shows the changes. It used to list no files and show no changes.
- Patches whose names contain `#` are listed with their full name, so StGit commands on them no longer fail or pick the wrong patch.

## [2.2.0] - 2026-12-08

### Added

- Added a setting `stgit.openLocation` to control the placement of the StGit pane when opening a new one. The possible values are `current`, `group1` through `group9`, `beside`, `leftmost`, and `rightmost`.
- Added `j`/`k` as aliases for <kbd>Down</kbd>/<kbd>Up</kbd>, <kbd>Right</kbd> and <kbd>Left</kbd> to enter and leave file lists, and <kbd>Space</kbd> to toggle expansion.

### Changed

- Changed the StGit pane to open in the rightmost existing editor group by default (reverting to the behavior before switching to the web view, i.e. behavior before v2.0.0).
- Marking and unmarking with `m` and `u` advances to the next StGit patch, skipping other rows and wrapping from the last patch to the first.
- Navigation now works in two levels: between headings and within file lists. Press <kbd>Right</kbd> to enter a file list and <kbd>Left</kbd> to go back to the patch list.

## [2.1.0] - 2026-12-01

### Added

- Added keyboard shortcuts for committing and uncommitting patches (i.e. `stg commit` and `stg uncommit`) using the `ctrl+shift+.` and `ctrl+shift+,` keybindings.

## [2.0.0] - 2026-12-01

### Changed

- The stgit buffer is now a web view with stricter controls of navigation. This obviates a bunch of issues with overloaded keyboard shortcuts and vim mode quirks.
- Commit messages are written in a text editor under the StGit window instead of a text box in it, so editor shortcuts and vim mode work. It shows the same template as `stg new` and `stg edit`, where the patch name and author can be changed too, and highlights the message as Markdown. The editor is kept under the StGit window when it is moved or covered. `Ctrl-Enter` or `Ctrl-C Ctrl-C` commits and always closes the editor; should StGit fail, the error offers to edit the message again.
- Patches and commits with an empty commit message are marked with a "no message" tag instead of showing an empty row, and patches without changes with an "empty" tag.
- The extension is now licensed under the GNU GPL, version 3 or later. The code from `samuelrydh.stgit` up to the fork remains under the BSD 2-Clause license.

### Fixed

- Expanding or collapsing patches, marking patches, viewing diffs and opening or cancelling the commit message editor no longer reload the patch series, index and work tree. Since 1.0.1, every command did.

## [1.1.2] - 2026-11-10

### Fixed

- Pressing escape now closes the commit editor without prompt if there are no unsaved changes.

## [1.1.1] - 2026-11-10

### Fixed

- Pound symbols in commit titles aren't interpreted as comments anymore, and are rendered literally (instead of stripped).

## [1.1.0] - 2026-09-30

### Changed

- Prompt before closing an edited commit message.

### Fixed

- Made the cursor go to the _next_ file in the list after staging one file so it's easy to stage multiple files after one another quicklyr.

## [1.0.3] - 2026-09-29

### Fixed

- Removed indentation markers (folding) from the StGit buffer.
- Indented the file listings a bit more in the StGit buffer, to logically group them better.

## [1.0.2] - 2026-09-29

### Fixed

- Fixed a regression in the syntax highlighting for the StGit buffer, causing the index/work to show as white.

## [1.0.1] - 2026-09-28

### Fixed

- Fixed an issue where the background checks would lock the Git index, preventing regular StGit operations.
- StGit and diff-editor changes suppress new checks and discard stale results without waiting for in-flight reads.

## [1.0.0] - 2026-09-27

### Added

- Added support for navigating into and out of submodules with the "Enter" and "-" keys.
- Added a command for copying the commit SHA of the selected patch.
- History entries now honour the effective `format.pretty` Git configuration.
- Commit titles are now followed by an ellipsis when the commit message has a non-empty body.
- Renamed files are now recognized, and their similarity is shown in percent.
- The StGit buffer is now reloaded automatically on external changes.
- The StGit buffer now follows the active repository.
- The StGit buffer now shows whether untracked files are shown.
- Patches and history entries now show a caret (`▸`/`▾`) that make it clear whether they are expanded.

### Changed

- **BREAKING:** The language of the StGit document was renamed from `stgit.buffer` to `stgit-buffer`, since VS Code fails to apply defaults to language IDs containing dots. Settings under `[stgit.buffer]` must be moved to `[stgit-buffer]`.
- The "StGit: Undo Recent Undo" command was renamed to "StGit: Redo Operation" to align with the StGit CLI.
- The force-push command is now titled "StGit: Push Changes (force)" to distinguish it from the regular push.
- Worktree changes are now listed with a single `git diff --raw`, to improve performance.

### Fixed

- A stale diff is now refreshed after staging a hunk, which previously could make splitting hunks use the wrong offset.
- The cursor now stays on the current patch or file when the StGit buffer is redrawn, or near its previous position if the row is gone.
- The StGit buffer is no longer redrawn when a reload leaves its contents unchanged, which previously could disturb cursor movement.
- Native editor folding is now disabled in the StGit buffer, so patches can no longer be folded in a way that breaks expanding/collapsing them.

## [Previous releases]

This extension is a fork of `samuelrydh.stgit`, which was released up to version
0.9.10 from [srydh/vscode-stgit](https://github.com/srydh/vscode-stgit)
repository. Changes up to that version are documented in its
[changelog](https://github.com/srydh/vscode-stgit/blob/main/CHANGELOG.md).
