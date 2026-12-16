# StGit VSCode Support

> A maintained fork of [srydh/vscode-stgit](https://github.com/srydh/vscode-stgit). This fork is a drop-in replacement.

The main purpose of this extension is to make it easy to modify, amend, reorder, squash or split commits during development with VSCode.

This extension provides a frontend to StGit, which is an external command line tool for managing patch series in the form of Git commits. Refer to the [StGit homepage](https://stacked-git.github.io/) for more details about StGit.

The functionality of this extension is heavily inspired by a corresponding Emacs mode for StGit, originally written by David Kågedal.

Install [StGit Revived](https://marketplace.visualstudio.com/items?itemName=cedernaes.stgit-revived) from the VS Code Marketplace.

## Features

The extension also provides an Emacs-like diff mode, which among other things allows individual hunks to be applied, staged or split into smaller hunks.

While the StGit window is open, it follows the repository of the active file, including files in submodules.

![Example](images/example.png)

> [!TIP]
>
> To enter StGit, press `Ctrl-C Ctrl-I` or run the "`StGit: Open...`"
> command. In the `StGit` window, press `h` to list all available StGit
> operations.

The [user guide](https://cedernaes.github.io/vscode-stgit/) explains each feature and its keys. In VS Code, run **StGit: Open the User Guide**, which `h` lists.

### Keyboard Navigation

| Key                                             | Action                                                                                                                                       |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **Down** / **Up** or `j` / `k`                  | Move between headings or files.                                                                                                              |
| **Right** / **Left**                            | Enter a section at its first file, expanding it if needed, or return to its heading.                                                         |
| **Space** / **Enter**                           | Expand or collapse the focused heading without moving. **Enter** on a file opens it.                                                         |
| **Home** / **End**, **Page Up** / **Page Down** | Jump or page within the current level.                                                                                                       |
| `{` / `}`                                       | Move to the start of the previous or next group: history, applied, Index, Work Tree, unapplied or hidden.                                    |
| `m` / `u`                                       | Mark or unmark the current patch and advance, even if its mark didn't change. Skip non-patch rows and wrap from the last patch to the first. |
| `Ctrl+R`                                        | Toggle Review mode.                                                                                                                          |

In Review mode, the side diff follows the selected patch or file without taking keyboard focus. The bottom of the StGit pane shows details of the selected patch.

## Requirements

This extension requires StGit 2.0 or later (the executable is called `stg`). The tool is available in most distributions (e.g. through "`brew install stgit`" on macOS). It can also be downloaded from GitHub [here](https://stacked-git.github.io).

> [!IMPORTANT]
>
> **You must uninstall the original `samuelrydh.stgit` extension before installing this one.** Both contribute the same command and language identifiers, and VSCode has no way to resolve the conflict.

## Configuration

### StGit Pane Location

Set `stgit.openLocation` to `rightmost` (the default, the rightmost existing editor group), `leftmost` (the first group), `beside` (beside the active editor group), `current` (the active group), or `group1` through `group9`. Group positions depend on the editor layout. If the chosen group doesn't exist, VS Code opens the pane in the next available group instead. The setting applies when opening a new pane; reopening an existing pane focuses it where it is. Close the pane to apply a changed setting.

### Git History Format

Git history entries use the effective `format.pretty` Git configuration. Custom `format:` and `tformat:` values and named `pretty.<name>` aliases are supported. Multiline output is flattened to one line, and terminal colors are omitted. If no reusable one-line format is configured, the extension uses `%h   %s`.

## Development

Starting any Extension Development Host debug configuration builds both the extension and the React webview before starting the background watch task. The watch task also starts a Vite dev server, which the StGit panel in the development host loads the webview from: edits to its components and styles apply in place, keeping the state of the view, and other webview edits reload the panel, keeping its selection and scroll position. For extension-host code changes, reload the Extension Development Host window to load the newly compiled code. Run `npm run compile` for a one-off build or `npm run watch` outside debugging; restart an older watch process after changing the build scripts. `npm run compile` also builds the user guide in `docs/` with VitePress, which fails on a broken link, and each release deploys it to GitHub Pages; `npm run docs:dev` serves the guide at http://localhost:5181 with hot reload while you write it. The watch task starts that server too, and **StGit: Open the User Guide** in the Extension Development Host shows the guide from it, so edits to `docs/` show at once. `npm run test:unit` includes a DOM test of the compiled webview; `npm run test:stgit` runs every StGit command line of the extension against the `stg` on your `PATH`, without VS Code; `npm test` runs the VS Code extension-host suite when its test executable is available.

## Known Issues

Closing the StGit tab while editing a commit message closes the message editor and discards the message; cancel the message before closing to get a confirmation.

## Release Notes

The latest release notes are available [here](https://github.com/cedernaes/vscode-stgit/blob/main/CHANGELOG.md).

## License

StGit Revived is licensed under the [GNU General Public License, version 3 or later](LICENSE.txt).

It is a fork of [srydh/vscode-stgit](https://github.com/srydh/vscode-stgit) by Samuel Rydh, taken at upstream commit [`bddfe6a`](https://github.com/srydh/vscode-stgit/commit/bddfe6a70446437b60ba54e5a81ce449ceed7853). The code up to that commit is also licensed under the original [BSD 2-Clause license](LICENSE-BSD-2-Clause.txt). Changes made since the fork are licensed only under the GPL.
