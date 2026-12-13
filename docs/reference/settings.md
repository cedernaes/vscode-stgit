# Settings

Search for "StGit" in VS Code's settings to change these.

| Setting                  | Default     | Does                                                                                                                                                                                                                                                     |
| ------------------------ | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `stgit.showUnknownFiles` | off         | Show the files that Git doesn't track in the Work Tree when the StGit window opens. `t u` shows or hides them while it is open.                                                                                                                          |
| `stgit.showIgnoredFiles` | off         | Show ignored files in the Work Tree when the window opens. `t i` shows or hides them.                                                                                                                                                                    |
| `stgit.showPatchNames`   | off         | Show the name of each patch before its description when the window opens. `t n` shows or hides them.                                                                                                                                                     |
| `stgit.indexPosition`    | `middle`    | Where the window starts by showing the Index and Work Tree: `top` (above the patches), `middle` (between the applied and unapplied patches) or `bottom` (below all patches). `t w` moves them.                                                           |
| `stgit.openLocation`     | `rightmost` | Where a new StGit window opens: `rightmost` or `leftmost` (the rightmost or leftmost editor group), `beside` (beside the active group), `current` (in the active group), or `group1` to `group9`. If that group doesn't exist, it opens in the next one. |
| `stgit.stgitExecutable`  | `stg`       | The StGit program to run.                                                                                                                                                                                                                                |
| `stgit.gitExecutable`    | `git`       | The Git program to run.                                                                                                                                                                                                                                  |

The history of the window shows commits in the format of Git's `format.pretty` setting, if it is a one-line format.
