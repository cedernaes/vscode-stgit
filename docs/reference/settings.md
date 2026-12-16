# Settings

Search for "StGit" in VS Code's settings to change these.

| Setting                  | Default     | Does                                                                                                                                                                                                                                                     |
| ------------------------ | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `stgit.showUnknownFiles` | off         | Show the files that Git doesn't track in the Work Tree when the StGit window opens. <Key command="stgit.toggleShowingUnknown">t u</Key> shows or hides them while it is open.                                                                            |
| `stgit.showIgnoredFiles` | off         | Show ignored files in the Work Tree when the window opens. <Key command="stgit.toggleShowingIgnored">t i</Key> shows or hides them.                                                                                                                      |
| `stgit.showPatchNames`   | off         | Show the name of each patch before its description when the window opens. <Key command="stgit.toggleShowingPatchNames">t n</Key> shows or hides them.                                                                                                    |
| `stgit.indexPosition`    | `middle`    | Where the window starts by showing the Index and Work Tree: `top` (above the patches), `middle` (between the applied and unapplied patches) or `bottom` (below all patches). <Key command="stgit.cycleIndexPosition">t w</Key> moves them.               |
| `stgit.openLocation`     | `rightmost` | Where a new StGit window opens: `rightmost` or `leftmost` (the rightmost or leftmost editor group), `beside` (beside the active group), `current` (in the active group), or `group1` to `group9`. If that group doesn't exist, it opens in the next one. |
| `stgit.stgitExecutable`  | `stg`       | The StGit program to run.                                                                                                                                                                                                                                |
| `stgit.gitExecutable`    | `git`       | The Git program to run.                                                                                                                                                                                                                                  |

When you change `stgit.openLocation`, a StGit window that is open stays where it is. Close it, and it opens in the new place next time.

The history of the window shows commits in the format of Git's `format.pretty` setting, if it is `oneline`, `reference`, a format string such as `format:%h %an %s`, or the name of one of your own `pretty.<name>` formats. Each commit takes one line, without colors. With any other format, or none, the history shows the short commit ID and the subject of each commit.
