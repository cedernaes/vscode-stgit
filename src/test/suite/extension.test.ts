import * as assert from "assert";
import { execFileSync } from "child_process";
import * as fs from "fs/promises";
import * as path from "path";

// You can import and use all API from the 'vscode' module
// as well as import your extension to test it
import * as vscode from "vscode";
import { CommentDraft } from "../../comment-discard";
import { findHunkTargetLine, HunkTarget } from "../../diff-mode";
import { RepoReader } from "../../repo-reader";
import { RepositoryInfo } from "../../repo";
import { correspondingLine } from "../../stage-selection";
import { formatCommitDescription, History, StGitPatch, WorkTree } from "../../stgit";

suite("Extension Test Suite", () => {
    vscode.window.showInformationMessage("Start all tests.");

    test("Sample test", () => {
        assert.strictEqual(-1, [1, 2, 3].indexOf(5));
        assert.strictEqual(-1, [1, 2, 3].indexOf(0));
    });

    test("Tracks unsaved changes in native comment drafts", async function () {
        this.timeout(10000);
        const document = await vscode.workspace.openTextDocument({ content: "Comment draft test" });
        await vscode.window.showTextDocument(document);
        const controller = vscode.comments.createCommentController("stgit-discard-test", "StGit discard test");
        const body = "Original commit message";
        const commentDraft = new CommentDraft(body);
        let listener: vscode.Disposable | undefined;
        let timer: NodeJS.Timeout | undefined;
        try {
            const draftOpened = new Promise<vscode.TextDocument>((resolve, reject) => {
                timer = setTimeout(() => reject(new Error("Comment draft was not exposed as a text document")), 5000);
                const checkDocument = (draft: vscode.TextDocument) => {
                    if (draft.uri.scheme === "comment" && draft.getText() === body) {
                        resolve(draft);
                    }
                };
                const opened = vscode.workspace.onDidOpenTextDocument((draft) => {
                    if (vscode.window.activeTextEditor?.document === document) {
                        commentDraft.trackDocument(draft);
                    }
                    checkDocument(draft);
                });
                const changed = vscode.workspace.onDidChangeTextDocument((event) => checkDocument(event.document));
                listener = vscode.Disposable.from(opened, changed);
            });
            const thread = controller.createCommentThread(document.uri, new vscode.Range(0, 0, 0, 0), [
                { body, mode: vscode.CommentMode.Editing, author: { name: "Commit Message" } },
            ]);
            thread.canReply = false;
            thread.collapsibleState = vscode.CommentThreadCollapsibleState.Expanded;
            const draft = await draftOpened;
            assert.strictEqual(draft.getText(), body);
            assert.strictEqual(commentDraft.hasChanges, false);
            const edit = new vscode.WorkspaceEdit();
            edit.insert(draft.uri, new vscode.Position(0, body.length), " changed");
            assert.strictEqual(await vscode.workspace.applyEdit(edit), true);
            assert.strictEqual(draft.getText(), `${body} changed`);
            assert.strictEqual(commentDraft.hasChanges, true);
            const revert = new vscode.WorkspaceEdit();
            revert.replace(draft.uri, new vscode.Range(0, 0, 0, draft.getText().length), body);
            assert.strictEqual(await vscode.workspace.applyEdit(revert), true);
            assert.strictEqual(commentDraft.hasChanges, false);
        } finally {
            clearTimeout(timer);
            listener?.dispose();
            controller.dispose();
            await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
        }
    });

    test("Formats multiline commit descriptions", () => {
        assert.strictEqual(formatCommitDescription("Title", "Title\n\nBody\n"), "Title […]");
        assert.strictEqual(formatCommitDescription("Title", "Title\n\n   \n"), "Title");
    });

    test("Preserves hashes in patch descriptions", () => {
        const reader = new RepoReader(
            { topLevelDir: "/repo" },
            {
                run: async () => "",
                runCommand: async () => ({ stdout: "", stderr: "", ecode: 0 }),
            },
        );
        const subject = "Fix #123 and #456";
        const patch = StGitPatch.fromSeries(` > ${"a".repeat(40)} fix-bug # ${subject}`, `${subject}\n`, reader);
        assert.strictEqual(patch.description, subject);
        // As `stg series --description` lists a patch with an empty commit message, which the pane marks
        const unnamed = StGitPatch.fromSeries(`*+ ${"a".repeat(40)} renamed         #`, "", reader);
        assert.strictEqual(unnamed.description, "");
        assert.strictEqual(unnamed.label, "renamed");
    });

    test("Recognizes empty patches by the marker of any StGit version", () => {
        const reader = new RepoReader(
            { topLevelDir: "/repo" },
            {
                run: async () => "",
                runCommand: async () => ({ stdout: "", stderr: "", ecode: 0 }),
            },
        );
        // StGit 2.5 marks an empty patch with *, where its help and older versions use 0
        for (const marker of ["*", "0"]) {
            assert.strictEqual(StGitPatch.fromSeries(`${marker}+ ${"a".repeat(40)} empty # Empty`, "Empty\n", reader).empty, true, marker);
        }
        assert.strictEqual(StGitPatch.fromSeries(` + ${"a".repeat(40)} full # Full`, "Full\n", reader).empty, false);
    });

    test("Keeps patch row identity stable across applied, popped and refreshed series entries", () => {
        const reader = new RepoReader(
            { topLevelDir: "/repo" },
            {
                run: async () => "",
                runCommand: async () => ({ stdout: "", stderr: "", ecode: 0 }),
            },
        );
        const applied = StGitPatch.fromSeries(` > ${"a".repeat(40)} fix-identity # Fix identity`, "Fix identity\n", reader);
        const popped = StGitPatch.fromSeries(` - ${"a".repeat(40)} fix-identity # Fix identity`, "Fix identity\n", reader);
        const refreshed = StGitPatch.fromSeries(` + ${"b".repeat(40)} fix-identity # Updated subject`, "Updated subject\n", reader);
        const other = StGitPatch.fromSeries(` > ${"a".repeat(40)} other-patch # Fix identity`, "Fix identity\n", reader);
        assert.strictEqual(applied.kind, "+");
        assert.strictEqual(popped.kind, "-");
        assert.strictEqual(applied.rowId, "P:fix-identity");
        assert.strictEqual(popped.rowId, applied.rowId);
        assert.strictEqual(refreshed.rowId, applied.rowId);
        assert.notStrictEqual(other.rowId, applied.rowId);
        assert.strictEqual(new WorkTree(reader, false).rowId, "W:");
    });

    test("Shares cached files across reloaded patch and history rows using the listed commit SHA", async () => {
        const calls: string[][] = [];
        const reader = new RepoReader(
            { topLevelDir: "/repo" },
            {
                run: async () => assert.fail("Commit file reads must check the exit status"),
                runCommand: async (command, args) => {
                    assert.strictEqual(command, "git");
                    assert.strictEqual(args[0], "diff-tree");
                    calls.push(args);
                    return { stdout: `:100644 100644 ${"c".repeat(40)} ${"d".repeat(40)} M\0file.txt\0`, stderr: "", ecode: 0 };
                },
            },
        );
        const sha = "a".repeat(40);
        const first = StGitPatch.fromSeries(` > ${sha} cached-patch # Cached patch`, "Cached patch\n", reader);
        const reloaded = StGitPatch.fromSeries(` - ${sha} cached-patch # Cached patch`, "Cached patch\n", reader);
        const history = new History(reader, sha, "Committed patch");
        await Promise.all([first.fetchDetails(), reloaded.fetchDetails(), history.fetchDetails()]);
        assert.strictEqual(calls.length, 1);
        assert.strictEqual(first.deltas[0].path, "file.txt");
        assert.notStrictEqual(first.deltas[0], reloaded.deltas[0]);
        assert.notStrictEqual(first.deltas[0], history.deltas[0]);

        const refreshedSha = "b".repeat(40);
        const refreshed = StGitPatch.fromSeries(` > ${refreshedSha} cached-patch # Cached patch`, "Cached patch\n", reader);
        await refreshed.fetchDetails();
        assert.strictEqual(calls.length, 2);
        assert.strictEqual(calls[1][calls[1].length - 1], refreshedSha);
    });

    test("Retries failed commit details on the same row", async () => {
        let attempts = 0;
        const reader = new RepoReader(
            { topLevelDir: "/repo" },
            {
                run: async () => "",
                runCommand: async () =>
                    ++attempts === 1
                        ? { stdout: "", stderr: "read failed", ecode: 1 }
                        : { stdout: `:100644 100644 ${"c".repeat(40)} ${"d".repeat(40)} M\0file.txt\0`, stderr: "", ecode: 0 },
            },
        );
        const patch = StGitPatch.fromSeries(` > ${"a".repeat(40)} retry-patch # Retry patch`, "Retry patch\n", reader);
        await assert.rejects(patch.fetchDetails(), /read failed/);
        await patch.fetchDetails();
        assert.strictEqual(attempts, 2);
        assert.strictEqual(patch.deltas[0].path, "file.txt");
    });

    test("Expands a row at once, and collapses it again if its files cannot be read", async () => {
        let attempts = 0;
        const reader = new RepoReader(
            { topLevelDir: "/repo" },
            {
                run: async () => "",
                runCommand: async () =>
                    ++attempts === 1
                        ? { stdout: "", stderr: "read failed", ecode: 1 }
                        : { stdout: `:100644 100644 ${"c".repeat(40)} ${"d".repeat(40)} M\0file.txt\0`, stderr: "", ecode: 0 },
            },
        );
        const patch = StGitPatch.fromSeries(` > ${"a".repeat(40)} expand-patch # Expand patch`, "Expand patch\n", reader);
        const failed = patch.toggleExpanded();
        assert.strictEqual(patch.isExpanded, true);
        await assert.rejects(failed, /read failed/);
        assert.strictEqual(patch.isExpanded, false);
        await patch.toggleExpanded();
        assert.strictEqual(patch.isExpanded, true);
        assert.strictEqual(patch.deltas[0].path, "file.txt");
    });

    test("A reloaded row takes over the view state its predecessor has when it is shown", async () => {
        const oldSha = "a".repeat(40);
        const reader = new RepoReader(
            { topLevelDir: "/repo" },
            {
                run: async () => "",
                runCommand: async (_command, args) => {
                    const file = args[args.length - 1] === oldSha ? "old-file.txt" : "new-file.txt";
                    return { stdout: `:100644 100644 ${"c".repeat(40)} ${"d".repeat(40)} M\0${file}\0`, stderr: "", ecode: 0 };
                },
            },
        );
        const series = (sha: string) => StGitPatch.fromSeries(` > ${sha} reloaded-patch # Reloaded patch`, "Reloaded patch\n", reader);
        let redrawn = 0;
        const shown = series(oldSha);

        // The row is expanded and marked after its replacement was read, but before the replacement is shown.
        const refreshed = series("b".repeat(40));
        shown.setMarked(true);
        await shown.toggleExpanded();
        refreshed.inherit(shown, () => redrawn++);
        assert.strictEqual(refreshed.marked, true);
        assert.strictEqual(refreshed.isExpanded, true);
        assert.strictEqual(refreshed.deltas[0].path, "old-file.txt");
        assert.strictEqual(redrawn, 0);
        await refreshed.fetchDetails();
        assert.strictEqual(refreshed.deltas[0].path, "new-file.txt");
        assert.strictEqual(redrawn, 1);

        // The other way around: collapsed and unmarked after its replacement was read with files.
        const reloaded = series("b".repeat(40));
        await reloaded.toggleExpanded();
        refreshed.setMarked(false);
        await refreshed.toggleExpanded();
        reloaded.inherit(refreshed, () => redrawn++);
        assert.strictEqual(reloaded.marked, false);
        assert.strictEqual(reloaded.isExpanded, false);
        assert.strictEqual(reloaded.deltas[0].path, "new-file.txt");
        assert.strictEqual(redrawn, 1);

        const workTree = new WorkTree(reader, false);
        await workTree.toggleExpanded();
        const reloadedWorkTree = new WorkTree(reader, false);
        await reloadedWorkTree.fetchDetails();
        reloadedWorkTree.inherit(workTree, () => redrawn++);
        assert.strictEqual(reloadedWorkTree.isExpanded, false);
        assert.strictEqual(redrawn, 1);
    });

    test("Leaving a file list closes it only if entering it expanded the row, even after reload", async () => {
        const reader = new RepoReader({ topLevelDir: "/repo" }, { run: async () => "", runCommand: async () => ({ stdout: "", stderr: "", ecode: 0 }) });
        const series = (sha: string) => StGitPatch.fromSeries(` > ${sha.repeat(40)} patch # Patch subject`, "Patch subject\n", reader);
        const shown = series("a");
        shown.enterFileList();
        const reloaded = series("b");
        reloaded.inherit(shown, () => undefined);
        assert.strictEqual(reloaded.isExpanded, true);
        reloaded.leaveFileList();
        assert.strictEqual(reloaded.isExpanded, false);

        reloaded.enterFileList();
        reloaded.enterFileList(); // Re-enter after clicking another row without collapsing this one.
        const refreshed = series("c");
        refreshed.inherit(reloaded, () => undefined);
        refreshed.leaveFileList();
        assert.strictEqual(refreshed.isExpanded, true);

        await refreshed.toggleExpanded();
        await refreshed.toggleExpanded();
        refreshed.enterFileList();
        refreshed.leaveFileList();
        assert.strictEqual(refreshed.isExpanded, true);
    });

    test("A row takes the files of a commit that was read before from the cache, without waiting", async () => {
        const reads: string[] = [];
        const reader = new RepoReader(
            { topLevelDir: "/repo" },
            {
                run: async () => "",
                runCommand: async (_command, args) => {
                    reads.push(args[args.length - 1]);
                    return { stdout: `:100644 100644 ${"c".repeat(40)} ${"d".repeat(40)} M\0file.txt\0`, stderr: "", ecode: 0 };
                },
            },
        );
        const sha = "a".repeat(40);
        const unread = StGitPatch.fromSeries(` > ${sha} cached-patch # Cached patch`, "Cached patch\n", reader);
        assert.strictEqual(unread.useCachedFiles(), false);
        assert.strictEqual(unread.deltas.length, 0);

        await reader.readCommitFiles(sha);
        const reloaded = StGitPatch.fromSeries(` - ${sha} cached-patch # Cached patch`, "Cached patch\n", reader);
        assert.strictEqual(reloaded.useCachedFiles(), true);
        assert.strictEqual(reloaded.deltas[0].path, "file.txt");
        assert.strictEqual(reloaded.useCachedFiles(), false);
        await reloaded.fetchDetails();
        assert.strictEqual(new History(reader, sha, "Committed patch").useCachedFiles(), true);
        assert.strictEqual(new WorkTree(reader, false).useCachedFiles(), false);
        assert.deepStrictEqual(reads, [sha]);
    });

    test("Shows the work-tree expansion state in its header", async () => {
        const reader = new RepoReader(
            { topLevelDir: "/repo" },
            {
                run: async () => "",
                runCommand: async () => ({ stdout: "", stderr: "", ecode: 0 }),
            },
        );
        const workTree = new WorkTree(reader, false);
        assert.deepStrictEqual(workTree.getLines(), ["   ▾ Work Tree", "     <no files>"]);
        await workTree.toggleExpanded();
        assert.deepStrictEqual(workTree.getLines(), ["   ▸ Work Tree"]);
        await workTree.toggleExpanded();
        assert.deepStrictEqual(workTree.getLines(), ["   ▾ Work Tree", "     <no files>"]);
    });

    test("Shows when untracked files are included, even when collapsed", async () => {
        const reader = new RepoReader(
            { topLevelDir: "/repo" },
            {
                run: async () => "",
                runCommand: async () => ({ stdout: "", stderr: "", ecode: 0 }),
            },
        );
        const workTree = new WorkTree(reader, true);
        assert.deepStrictEqual(workTree.getLines(), ["   ▾ Work Tree [+untracked]", "     <no files>"]);
        await workTree.toggleExpanded();
        assert.deepStrictEqual(workTree.getLines(), ["   ▸ Work Tree [+untracked]"]);
    });

    test("Shows the expansion state of committed history", async () => {
        const reader = new RepoReader(
            { topLevelDir: "/repo" },
            {
                run: async (_command, args) => (args[0] === "log" ? "fullsha\0abc12   Committed change\0Committed change\0" : ""),
                runCommand: async () => ({ stdout: "", stderr: "", ecode: 0 }),
            },
        );
        const [commit] = await History.fromRev(reader, "HEAD", 1);
        assert.deepStrictEqual(commit.getLines(), ["▸ abc12   Committed change"]);
        await commit.toggleExpanded();
        assert.deepStrictEqual(commit.getLines(), ["▾ abc12   Committed change", "     <no files>"]);
        await commit.toggleExpanded();
        assert.deepStrictEqual(commit.getLines(), ["▸ abc12   Committed change"]);
    });

    test("Registers StGit webview actions without a virtual document", async () => {
        const extension = vscode.extensions.getExtension("cedernaes.stgit-revived");
        assert.ok(extension);
        await extension.activate();
        const registered = await vscode.commands.getCommands(true);
        assert.ok(registered.includes("stgit.open"));
        assert.ok(registered.includes("stgit.refresh"));
        assert.ok(registered.includes("stgit.submitComment"));
    });

    test("Commits and uncommits one patch independently of the selected row", async function () {
        this.timeout(30000);
        const temporaryRoot = path.resolve(__dirname, "../../../.tmp");
        await fs.mkdir(temporaryRoot, { recursive: true });
        await fs.writeFile(path.join(temporaryRoot, ".gitignore"), "*\n", { flag: "wx" }).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== "EEXIST") {
                throw error;
            }
        });
        const dir = await fs.mkdtemp(path.join(temporaryRoot, "conversion-"));
        const previousRepo = await RepositoryInfo.getSelectedRepo();
        const execute = (command: string, ...args: string[]) => execFileSync(command, args, { cwd: dir, encoding: "utf8" }).trim();
        try {
            execute("git", "init", "-q");
            execute("git", "config", "user.name", "Test");
            execute("git", "config", "user.email", "test@example.org");
            const file = path.join(dir, "file.txt");
            await fs.writeFile(file, "base\n");
            execute("git", "add", "file.txt");
            execute("git", "commit", "-qm", "base");
            execute("stg", "init");
            for (const name of ["first", "second"]) {
                execute("stg", "new", "-m", name, name);
                await fs.appendFile(file, `${name}\n`);
                execute("stg", "refresh");
            }
            const head = execute("git", "rev-parse", "HEAD");
            await vscode.extensions.getExtension("cedernaes.stgit-revived")!.activate();
            await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(file));
            await vscode.commands.executeCommand("stgit.open");
            await vscode.commands.executeCommand("stgit.commitPatch");
            assert.strictEqual(execute("stg", "series", "--applied", "--noprefix"), "second");
            assert.strictEqual(execute("git", "rev-parse", "HEAD"), head);
            await vscode.commands.executeCommand("stgit.uncommitPatch");
            assert.strictEqual(execute("stg", "series", "--applied", "--noprefix"), "first\nsecond");
            assert.strictEqual(execute("git", "rev-parse", "HEAD"), head);
        } finally {
            await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
            await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
            RepositoryInfo.setSelectedRepo(previousRepo);
            await fs.rm(dir, { recursive: true, force: true });
        }
    });

    test("Keeps the cursor on its file when a redraw changes line counts", () => {
        const before = "Branch\nIndex\n     Modified  file-a\nWork Tree";
        const after = "Branch\nIndex\n     Modified  file-b\n" + "     Modified  file-a\nWork Tree";
        assert.strictEqual(correspondingLine(before, after, 2), 3);
        assert.strictEqual(correspondingLine(after, before, 3), 2);
        assert.strictEqual(correspondingLine(before, before, 2), 2);
        assert.strictEqual(correspondingLine(before, "Branch\nIndex", 2), 1);
        const repeated = "Branch\nPatch A\n    file-a\n" + "Patch B\n    file-a\nEnd";
        const expanded = "Branch\nPatch A\n    file-a\n" + "Patch B\n    file-b\n    file-a\nEnd";
        assert.strictEqual(correspondingLine(repeated, expanded, 4), 5);
    });

    test("Finds the next split after hunks are recombined", () => {
        const lines = ["diff --git a/file.txt b/file.txt", "--- a/file.txt", "+++ b/file.txt", "@@ -1,5 +1,5 @@", " one", " TWO", " three", "-four", "+FOUR", " five"];
        const target: HunkTarget = {
            path: "file.txt",
            fromLine: 2,
            toLine: 2,
            firstLine: " three",
            split: true,
        };

        assert.strictEqual(findHunkTargetLine(lines, target, true), 6);
    });

    test("Disambiguates repeated destination coordinates", () => {
        const lines = ["diff --git a/file.txt b/file.txt", "--- a/file.txt", "+++ b/file.txt", "@@ -10,4 +10,2 @@", " context", "-first", "-second", " next"];
        const target: HunkTarget = {
            path: "file.txt",
            fromLine: 11,
            toLine: 10,
            firstLine: "-second",
            split: true,
        };

        assert.strictEqual(findHunkTargetLine(lines, target, true), 6);
    });

    test("Finds the next full hunk when the previous file disappears", () => {
        const lines = ["diff --git a/next.txt b/next.txt", "--- a/next.txt", "+++ b/next.txt", "@@ -20,2 +20,2 @@", "-old", "+new"];
        const target: HunkTarget = {
            path: "next.txt",
            fromLine: 19,
            toLine: 19,
            firstLine: "-old",
            split: false,
        };

        assert.strictEqual(findHunkTargetLine(lines, target, true), 3);
    });
});
