import * as assert from "assert";
import { execFileSync } from "child_process";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { findHunkTargetLine, HunkTarget } from "@/diff-mode";
import { getStGitVersion } from "@/git";
import { parseSeriesLine, RepoReader } from "@/repo-reader";
import { RepositoryInfo } from "@/repo";
import { hasMoreLines, History, StGitPatch, WorkTree } from "@/stgit";
import { useStGitConfig } from "./stgit-config";

// Builds a patch the way the patch list does, from one line of `stg series`
function patchFromSeries(line: string, commitMessage: string, reader: RepoReader) {
    return StGitPatch.fromSeries(parseSeriesLine(line), commitMessage, reader);
}

suite("Extension Test Suite", () => {
    useStGitConfig();

    test("Tells whether a commit message has more lines than its first", () => {
        assert.strictEqual(hasMoreLines("Title\n\nBody\n"), true);
        assert.strictEqual(hasMoreLines("Title\n\n   \n"), false);
    });

    test("Keeps patch row identity stable across applied, popped and refreshed series entries", () => {
        const reader = new RepoReader(
            { topLevelDir: "/repo" },
            {
                run: async () => "",
                runCommand: async () => ({ stdout: "", stderr: "", ecode: 0 }),
            },
        );
        const applied = patchFromSeries(` > ${"a".repeat(40)} fix-identity # Fix identity`, "Fix identity\n", reader);
        const popped = patchFromSeries(` - ${"a".repeat(40)} fix-identity # Fix identity`, "Fix identity\n", reader);
        const refreshed = patchFromSeries(` + ${"b".repeat(40)} fix-identity # Updated subject`, "Updated subject\n", reader);
        const other = patchFromSeries(` > ${"a".repeat(40)} other-patch # Fix identity`, "Fix identity\n", reader);
        assert.strictEqual(applied.kind, "+");
        assert.strictEqual(popped.kind, "-");
        assert.strictEqual(applied.rowId, "P:fix-identity");
        assert.strictEqual(popped.rowId, applied.rowId);
        assert.strictEqual(refreshed.rowId, applied.rowId);
        assert.notStrictEqual(other.rowId, applied.rowId);
        assert.strictEqual(new WorkTree(reader, false).rowId, "W:");
    });

    test("Lists hidden patches with the unapplied patches", () => {
        const reader = new RepoReader(
            { topLevelDir: "/repo" },
            {
                run: async () => "",
                runCommand: async () => ({ stdout: "", stderr: "", ecode: 0 }),
            },
        );
        const hidden = patchFromSeries(` ! ${"a".repeat(40)} hidden-patch # Hidden patch`, "Hidden patch\n", reader);
        assert.strictEqual(hidden.kind, "-");
        assert.strictEqual(hidden.seriesStatus, "!");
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
        const first = patchFromSeries(` > ${sha} cached-patch # Cached patch`, "Cached patch\n", reader);
        const reloaded = patchFromSeries(` - ${sha} cached-patch # Cached patch`, "Cached patch\n", reader);
        const history = new History(reader, sha, "Committed patch");
        await Promise.all([first.fetchDetails(), reloaded.fetchDetails(), history.fetchDetails()]);
        assert.strictEqual(calls.length, 1);
        assert.strictEqual(first.deltas[0].path, "file.txt");
        assert.notStrictEqual(first.deltas[0], reloaded.deltas[0]);
        assert.notStrictEqual(first.deltas[0], history.deltas[0]);

        const refreshedSha = "b".repeat(40);
        const refreshed = patchFromSeries(` > ${refreshedSha} cached-patch # Cached patch`, "Cached patch\n", reader);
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
        const patch = patchFromSeries(` > ${"a".repeat(40)} retry-patch # Retry patch`, "Retry patch\n", reader);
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
        const patch = patchFromSeries(` > ${"a".repeat(40)} expand-patch # Expand patch`, "Expand patch\n", reader);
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
        const series = (sha: string) => patchFromSeries(` > ${sha} reloaded-patch # Reloaded patch`, "Reloaded patch\n", reader);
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
        const series = (sha: string) => patchFromSeries(` > ${sha.repeat(40)} patch # Patch subject`, "Patch subject\n", reader);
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
        const unread = patchFromSeries(` > ${sha} cached-patch # Cached patch`, "Cached patch\n", reader);
        assert.strictEqual(unread.useCachedFiles(), false);
        assert.strictEqual(unread.deltas.length, 0);

        await reader.readCommitFiles(sha);
        const reloaded = patchFromSeries(` - ${sha} cached-patch # Cached patch`, "Cached patch\n", reader);
        assert.strictEqual(reloaded.useCachedFiles(), true);
        assert.strictEqual(reloaded.deltas[0].path, "file.txt");
        assert.strictEqual(reloaded.useCachedFiles(), false);
        await reloaded.fetchDetails();
        assert.strictEqual(new History(reader, sha, "Committed patch").useCachedFiles(), true);
        assert.strictEqual(new WorkTree(reader, false).useCachedFiles(), false);
        assert.deepStrictEqual(reads, [sha]);
    });

    test("Reads a patch's commit message without listing its files", async () => {
        const calls: string[][] = [];
        const reader = new RepoReader(
            { topLevelDir: "/repo" },
            {
                run: async (_command, args) => {
                    calls.push(args);
                    return "Subject\n\nBody";
                },
                runCommand: async (_command, args) => {
                    calls.push(args);
                    return { stdout: "", stderr: "", ecode: 0 };
                },
            },
        );
        const sha = "a".repeat(40);
        const patch = patchFromSeries(` > ${sha} with-body # Subject`, "Subject\n\nBody\n", reader);
        assert.strictEqual(await patch.getCommitMessage(), "Subject\n\nBody");
        assert.deepStrictEqual(calls, [["show", "-s", "--format=%B", sha]]);
    });

    test("Starts with the work tree expanded and toggles its expansion", async () => {
        const reader = new RepoReader(
            { topLevelDir: "/repo" },
            {
                run: async () => "",
                runCommand: async () => ({ stdout: "", stderr: "", ecode: 0 }),
            },
        );
        const workTree = new WorkTree(reader, false);
        assert.strictEqual(workTree.unknownFilesVisible, false);
        assert.strictEqual(workTree.isExpanded, true);
        await workTree.toggleExpanded();
        assert.strictEqual(workTree.isExpanded, false);
        await workTree.toggleExpanded();
        assert.strictEqual(workTree.isExpanded, true);
        assert.deepStrictEqual(workTree.deltas, []);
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
        assert.strictEqual(workTree.unknownFilesVisible, true);
        await workTree.toggleExpanded();
        assert.strictEqual(workTree.isExpanded, false);
        assert.strictEqual(workTree.unknownFilesVisible, true);
    });

    test("Starts with committed history collapsed and toggles its expansion", async () => {
        const reader = new RepoReader(
            { topLevelDir: "/repo" },
            {
                run: async (_command, args) => (args[0] === "log" ? "fullsha\0abc12   Committed change\0Committed change\0" : ""),
                runCommand: async () => ({ stdout: "", stderr: "", ecode: 0 }),
            },
        );
        const [commit] = await History.fromRev(reader, "HEAD", 1);
        assert.strictEqual(commit.title, "abc12   Committed change");
        assert.strictEqual(commit.longMessage, false);
        assert.strictEqual(commit.isExpanded, false);
        await commit.toggleExpanded();
        assert.strictEqual(commit.isExpanded, true);
        assert.deepStrictEqual(commit.deltas, []);
        await commit.toggleExpanded();
        assert.strictEqual(commit.isExpanded, false);
    });

    test("Reads the StGit version without a selected repository", async () => {
        await vscode.extensions.getExtension("cedernaes.stgit-revived")!.activate();
        const previousRepo = await RepositoryInfo.getSelectedRepo();
        // As when the extension starts, before the StGit window has opened on a repository
        RepositoryInfo.setSelectedRepo(null);
        try {
            assert.match((await getStGitVersion({ forceRefresh: true })) ?? "", /^\d+\.\d+/);
        } finally {
            RepositoryInfo.setSelectedRepo(previousRepo);
        }
    });

    test("Tells when StGit is older than the extension needs", async function () {
        this.timeout(30000);
        await vscode.extensions.getExtension("cedernaes.stgit-revived")!.activate();
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), "stgit-old-"));
        // Prints the version as StGit 1.5 does, and fails on the options that StGit 1.x does not have
        const stg = path.join(dir, "stg");
        await fs.writeFile(stg, '#!/bin/sh\nif [ "$1" = version ]; then echo "Stacked Git 1.5"; exit 0; fi\necho "unknown option" >&2\nexit 2\n', { mode: 0o755 });
        const repo = path.join(dir, "repo");
        await fs.mkdir(repo);
        const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
        git("init", "-q");
        git("config", "user.name", "Test");
        git("config", "user.email", "test@example.org");
        await fs.writeFile(path.join(repo, "file.txt"), "base\n");
        git("add", "file.txt");
        git("commit", "-qm", "base");
        const config = vscode.workspace.getConfiguration("stgit");
        const previousExecutable = config.inspect<string>("stgitExecutable")?.globalValue;
        const previousRepo = await RepositoryInfo.getSelectedRepo();
        const window = vscode.window as { showErrorMessage: (message: string, ...rest: unknown[]) => Thenable<unknown> };
        const showErrorMessage = window.showErrorMessage;
        const errors: string[] = [];
        window.showErrorMessage = async (message) => {
            errors.push(message);
            return undefined;
        };
        const required = "StGit 2.0 or later is required, but StGit 1.5 is installed";
        try {
            await config.update("stgitExecutable", stg, vscode.ConfigurationTarget.Global);
            await vscode.window.showTextDocument(vscode.Uri.file(path.join(repo, "file.txt")));
            await vscode.commands.executeCommand("stgit.open");
            for (let attempt = 0; attempt < 100 && !errors.includes(required); attempt++) {
                await new Promise((resolve) => setTimeout(resolve, 50));
            }
            // Long enough for the reloads after the first
            await new Promise((resolve) => setTimeout(resolve, 1000));
            assert.deepStrictEqual(
                errors.filter((error) => error === required),
                [required],
                "it says so once",
            );
        } finally {
            window.showErrorMessage = showErrorMessage;
            await config.update("stgitExecutable", previousExecutable, vscode.ConfigurationTarget.Global);
            await vscode.commands.executeCommand("workbench.action.closeAllEditors");
            RepositoryInfo.setSelectedRepo(previousRepo);
            await fs.rm(dir, { recursive: true, force: true });
        }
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
