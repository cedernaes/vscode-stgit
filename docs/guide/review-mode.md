# Review mode

Review mode is for reading through patches, such as before you push them.

Press <Key command="stgit.toggleReviewMode">Ctrl+R</Key> in the StGit window. As you move from patch to patch, or from file to file, the diff beside the window follows the cursor, and the keyboard stays in the StGit window. The bottom of the window shows the full message of the patch, and how many files and lines it changes, in up to 40% of the window. Drag the top edge of these details to make them taller or shorter, and double-click the edge to fit them to their text again.

Press <Key command="stgit.toggleReviewMode">Ctrl+R</Key> again to leave Review mode and close its diff. It isn't available while you are writing a commit message.
