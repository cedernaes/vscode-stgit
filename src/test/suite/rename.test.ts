import * as assert from "assert";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { execFileSync } from "child_process";
import * as vscode from "vscode";
import { Delta, History, Index, WorkTree } from "@/stgit";
import { DiffProvider } from "@/diff-provider";
import { RepositoryInfo } from "@/repo";
import { RepoReader } from "@/repo-reader";
import { run, runCommand } from "@/util";
import { useStGitConfig } from "./stgit-config";

suite("Git diffs", () => {
    useStGitConfig();

    test("Reads renames with their Git similarity scores", () => {
        const changes = Delta.fromDiff(":100644 100644 abc123 def456 R091\0old.txt\0new.txt\0");
        assert.strictEqual(changes.length, 1);
        assert.strictEqual(changes[0].kind, "R");
        assert.strictEqual(changes[0].similarity, 91);
        assert.strictEqual(changes[0].path, "old.txt");
        assert.strictEqual(changes[0].destPath, "new.txt");
    });

    test("Opens a renamed file at its new path", () => {
        const [renamed, modified] = Delta.fromDiff(":100644 100644 abc123 def456 R091\0old.txt\0new.txt\0:100644 100644 abc123 def456 M\0file.txt\0");
        assert.strictEqual(renamed.newPath, "new.txt");
        assert.strictEqual(modified.newPath, "file.txt");
    });

    test("Lists many worktree changes with one Git diff", async () => {
        const commands: string[] = [];
        const diff = Array.from({ length: 60 }, (_, index) => `:100644 100644 abc123 def456 M\0file-${index}\0`).join("");
        const reader = new RepoReader(
            { topLevelDir: "/repo" },
            {
                run: async () => "",
                runCommand: async (_command, args) => {
                    commands.push(args[0]);
                    return { stdout: diff, stderr: "", ecode: 0 };
                },
            },
        );
        const workTree = new WorkTree(reader, false);
        await workTree.fetchDetails();
        assert.strictEqual(workTree.deltas.length, 60);
        assert.deepStrictEqual(commands, ["diff"]);
    });

    test("Lists conflicted worktree paths once, preferring unresolved status in either order", async () => {
        for (const kinds of [
            ["U", "M"],
            ["M", "U"],
        ]) {
            const diff = [
                ":100644 100644 abc123 def456 M\0before.txt\0",
                ...kinds.map((kind) => `:100644 100644 abc123 def456 ${kind}\0conflicted.txt\0`),
                ":100644 100644 abc123 def456 M\0after.txt\0",
            ].join("");
            const commands: string[] = [];
            const reader = new RepoReader(
                { topLevelDir: "/repo" },
                {
                    run: async () => "",
                    runCommand: async (_command, args) => {
                        commands.push(args[0]);
                        return { stdout: diff, stderr: "", ecode: 0 };
                    },
                },
            );
            const workTree = new WorkTree(reader, false);
            await workTree.fetchDetails();
            assert.deepStrictEqual(
                workTree.deltas.map((delta) => [delta.path, delta.kind]),
                [
                    ["before.txt", "M"],
                    ["conflicted.txt", "U"],
                    ["after.txt", "M"],
                ],
            );
            assert.deepStrictEqual(commands, ["diff"]);
        }
    });

    test("Removes resolved conflicts from the worktree without losing neighboring changes", async () => {
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), "stgit-conflict-"));
        // The merge is meant to fail, so keep what it prints out of the test output
        const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: "pipe" });
        try {
            git("init", "-q");
            git("config", "user.name", "Test");
            git("config", "user.email", "test@example.org");
            git("config", "merge.conflictStyle", "merge");
            for (const name of ["a.txt", "b.txt", "z.txt"]) {
                await fs.writeFile(path.join(dir, name), "base\n");
            }
            git("add", ".");
            git("commit", "-qm", "initial");
            git("checkout", "-qb", "incoming");
            await fs.writeFile(path.join(dir, "b.txt"), "theirs\n");
            git("commit", "-qam", "incoming change");
            git("checkout", "-q", "-");
            await fs.writeFile(path.join(dir, "b.txt"), "ours\n");
            git("commit", "-qam", "local change");
            assert.throws(() => git("merge", "--no-edit", "incoming"));
            for (const name of ["a.txt", "z.txt"]) {
                await fs.writeFile(path.join(dir, name), "modified\n");
            }

            const raw = Delta.fromDiff(git("diff", "--raw", "--no-renames", "-z"));
            assert.deepStrictEqual(
                raw.filter((delta) => delta.path === "b.txt").map((delta) => delta.kind),
                ["U", "M"],
            );
            const reader = new RepoReader({ topLevelDir: dir }, { run, runCommand });
            const conflicted = new WorkTree(reader, false);
            await conflicted.fetchDetails();
            assert.deepStrictEqual(
                conflicted.deltas.map((delta) => [delta.path, delta.kind]),
                [
                    ["a.txt", "M"],
                    ["b.txt", "U"],
                    ["z.txt", "M"],
                ],
            );
            assert.deepStrictEqual(conflicted.lineCounts, { addedLines: 6, deletedLines: 2 });

            await fs.writeFile(path.join(dir, "b.txt"), "resolved\n");
            git("add", "--", "b.txt");
            assert.strictEqual(git("ls-files", "-u"), "");
            const resolved = new WorkTree(reader, false);
            await resolved.fetchDetails();
            assert.deepStrictEqual(
                resolved.deltas.map((delta) => [delta.path, delta.kind]),
                [
                    ["a.txt", "M"],
                    ["z.txt", "M"],
                ],
            );
        } finally {
            await fs.rm(dir, { recursive: true, force: true });
        }
    });

    test("Ignores metadata-only worktree changes", async () => {
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), "stgit-stat-"));
        const git = (...args: string[]) =>
            execFileSync("git", args, {
                cwd: dir,
                encoding: "utf8",
            });
        try {
            git("init", "-q");
            git("config", "user.name", "Test");
            git("config", "user.email", "test@example.org");
            await fs.writeFile(path.join(dir, "untouched"), "same\n");
            await fs.writeFile(path.join(dir, "edited"), "before\n");
            git("add", ".");
            git("commit", "-qm", "initial");
            await fs.writeFile(path.join(dir, "edited"), "after\n");
            const future = new Date(Date.now() + 10000);
            await fs.utimes(path.join(dir, "untouched"), future, future);

            const reader = new RepoReader({ topLevelDir: dir }, { run, runCommand });
            const workTree = new WorkTree(reader, false);
            await workTree.fetchDetails();
            assert.deepStrictEqual(
                workTree.deltas.map((delta) => delta.path),
                ["edited"],
            );
        } finally {
            await fs.rm(dir, { recursive: true, force: true });
        }
    });

    test("Reports separate staged and unstaged totals, including zero when the worktree is clean", async () => {
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), "stgit-live-totals-"));
        const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });
        const tracked = path.join(dir, "tracked.txt");
        const reader = new RepoReader({ topLevelDir: dir }, { run, runCommand });
        try {
            git("init", "-q");
            git("config", "user.name", "Test");
            git("config", "user.email", "test@example.org");
            await fs.writeFile(tracked, "before\n");
            git("add", "tracked.txt");
            const firstIndex = new Index(reader);
            await firstIndex.fetchDetails();
            assert.deepStrictEqual(firstIndex.lineCounts, { addedLines: 1, deletedLines: 0 });
            git("commit", "-qm", "initial");

            await fs.writeFile(tracked, "staged one\nstaged two\n");
            git("add", "tracked.txt");
            await fs.appendFile(tracked, "unstaged one\nunstaged two\nunstaged three\n");
            await fs.writeFile(path.join(dir, "untracked.txt"), "untracked line\n");

            const index = new Index(reader);
            const workTree = new WorkTree(reader, true);
            await Promise.all([index.fetchDetails(), workTree.fetchDetails()]);
            assert.strictEqual(index.deltas.length, 1);
            assert.deepStrictEqual(index.lineCounts, { addedLines: 2, deletedLines: 1 });
            assert.strictEqual(workTree.deltas.length, 2);
            assert.deepStrictEqual(workTree.lineCounts, { addedLines: 3, deletedLines: 0 });

            git("add", "tracked.txt");
            const cleanWorkTree = new WorkTree(reader, false);
            await cleanWorkTree.fetchDetails();
            assert.strictEqual(cleanWorkTree.deltas.length, 0);
            assert.deepStrictEqual(cleanWorkTree.lineCounts, { addedLines: 0, deletedLines: 0 });
        } finally {
            await fs.rm(dir, { recursive: true, force: true });
        }
    });

    test("Counts text lines across a commit and keeps renamed and binary files in its breakdown", async () => {
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), "stgit-numstat-"));
        const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
        const previousRepo = await RepositoryInfo.getSelectedRepo();
        const oldName = "before\tname.txt";
        const newName = "after\tname.txt";
        try {
            git("init", "-q");
            git("config", "user.name", "Test");
            git("config", "user.email", "test@example.org");
            await fs.writeFile(path.join(dir, oldName), "unchanged\n".repeat(30));
            await fs.writeFile(path.join(dir, "other.txt"), "removed line\n");
            git("add", ".");
            git("commit", "-qm", "initial");
            const root = git("rev-parse", "HEAD");

            await fs.rename(path.join(dir, oldName), path.join(dir, newName));
            await fs.appendFile(path.join(dir, newName), "first added line\nsecond added line\n");
            await fs.writeFile(path.join(dir, "other.txt"), "replacement line\n");
            await fs.writeFile(path.join(dir, "binary.dat"), Buffer.from([0, 1, 2]));
            git("add", "-A");
            git("commit", "-qm", "mixed changes");
            const sha = git("rev-parse", "HEAD");

            const repo = await RepositoryInfo.createForPath(dir);
            assert.ok(repo);
            RepositoryInfo.setSelectedRepo(repo);
            const reader = new RepoReader(repo, { run, runCommand });
            const patch = new History(reader, sha, "mixed changes");
            await patch.fetchDetails();
            assert.strictEqual(patch.deltas.length, 3);
            assert.deepStrictEqual(await reader.readCommitTotals(sha), { files: 3, addedLines: 3, deletedLines: 1 });
            assert.strictEqual(patch.deltas.find((file) => file.path === oldName)?.destPath, newName);
            assert.strictEqual(patch.deltas.find((file) => file.path === "binary.dat")?.kind, "A");

            const provider = Object.create(DiffProvider.prototype) as DiffProvider;
            const fileDiff = async (fragment: string) => provider.provideDiff(vscode.Uri.from({ scheme: "stgit-diff", path: "/diff", fragment }));
            assert.match(await fileDiff(`sha=${root},file=other.txt`), /^\+removed line$/m);
            const renameDiff = await fileDiff(`sha=${sha},file=${oldName},dest=${newName}`);
            assert.match(renameDiff, /^\+second added line$/m);
            assert.doesNotMatch(renameDiff, /replacement line|binary.dat/);
            const otherDiff = await fileDiff(`sha=${sha},file=other.txt`);
            assert.match(otherDiff, /^\+replacement line$/m);
            assert.doesNotMatch(otherDiff, /second added line|binary.dat/);
        } finally {
            RepositoryInfo.setSelectedRepo(previousRepo);
            await fs.rm(dir, { recursive: true, force: true });
        }
    });

    test("Diffs merge commits against their first parent", async () => {
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), "stgit-merge-commit-"));
        const previousRepo = await RepositoryInfo.getSelectedRepo();
        const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: "pipe" }).trim();
        const commitFile = async (file: string, contents: string) => {
            await fs.writeFile(path.join(dir, file), contents);
            git("add", "--", file);
            git("commit", "-qm", `Add ${file}`);
        };
        try {
            git("init", "-qb", "main");
            git("config", "user.name", "Test");
            git("config", "user.email", "test@example.org");
            await commitFile("root.txt", "root contents\n");
            git("branch", "side");
            await commitFile("main.txt", "first parent only\n");
            git("checkout", "-q", "side");
            await commitFile("side.txt", "second parent line one\nsecond parent line two\n");
            git("checkout", "-q", "main");
            git("merge", "--no-ff", "-qm", "Merge side", "side");
            const merge = git("rev-parse", "HEAD");

            const repo = await RepositoryInfo.createForPath(dir);
            assert.ok(repo);
            RepositoryInfo.setSelectedRepo(repo);
            const reader = new RepoReader(repo, { run, runCommand });
            assert.deepStrictEqual(
                Delta.fromDiff(await reader.readCommitFiles(merge)).map((delta) => delta.path),
                ["side.txt"],
            );
            assert.deepStrictEqual(await reader.readCommitTotals(merge), { files: 1, addedLines: 2, deletedLines: 0 });
            const provider = Object.create(DiffProvider.prototype) as DiffProvider;
            const preview = await provider.provideDiff(vscode.Uri.from({ scheme: "stgit-diff", path: "/diff", fragment: `sha=${merge}` }));
            assert.match(preview, /^\s*side\.txt\s+\|\s+2 \+\+$/m);
            assert.match(preview, /^\+second parent line two$/m);
            assert.doesNotMatch(preview, /main\.txt/);
        } finally {
            RepositoryInfo.setSelectedRepo(previousRepo);
            await fs.rm(dir, { recursive: true, force: true });
        }
    });

    test("Diffs root commits against the empty tree", async () => {
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), "stgit-root-commit-"));
        const previousRepo = await RepositoryInfo.getSelectedRepo();
        const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: "pipe" }).trim();
        try {
            git("init", "-qb", "main");
            git("config", "user.name", "Test");
            git("config", "user.email", "test@example.org");
            await fs.writeFile(path.join(dir, "root.txt"), "root contents\n");
            git("add", "--", "root.txt");
            git("commit", "-qm", "Add root.txt");
            const root = git("rev-parse", "HEAD");

            const repo = await RepositoryInfo.createForPath(dir);
            assert.ok(repo);
            RepositoryInfo.setSelectedRepo(repo);
            const reader = new RepoReader(repo, { run, runCommand });
            assert.deepStrictEqual(
                Delta.fromDiff(await reader.readCommitFiles(root)).map((delta) => delta.path),
                ["root.txt"],
            );
            assert.deepStrictEqual(await reader.readCommitTotals(root), { files: 1, addedLines: 1, deletedLines: 0 });
            const provider = Object.create(DiffProvider.prototype) as DiffProvider;
            const preview = (fragment: string) => provider.provideDiff(vscode.Uri.from({ scheme: "stgit-diff", path: "/diff", fragment }));
            assert.match(await preview(`sha=${root}`), /^\+root contents$/m);
            assert.match(await preview(`sha=${root},file=root.txt`), /^\+root contents$/m);
        } finally {
            RepositoryInfo.setSelectedRepo(previousRepo);
            await fs.rm(dir, { recursive: true, force: true });
        }
    });

    test("Lists moves separately until staged or committed", async () => {
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), "stgit-rename-"));
        const previousRepo = await RepositoryInfo.getSelectedRepo();
        const git = (...args: string[]) =>
            execFileSync("git", args, {
                cwd: dir,
                encoding: "utf8",
            });
        try {
            git("init", "-q");
            git("config", "user.name", "Test");
            git("config", "user.email", "test@example.org");
            await fs.writeFile(path.join(dir, "old.txt"), "line\n".repeat(30));
            git("add", ".");
            git("commit", "-qm", "initial");
            await fs.rename(path.join(dir, "old.txt"), path.join(dir, "new.txt"));
            await fs.writeFile(path.join(dir, "other.txt"), "untracked\n");
            const repo = await RepositoryInfo.createForPath(dir);
            assert.ok(repo);
            RepositoryInfo.setSelectedRepo(repo);

            const reader = new RepoReader(repo, { run, runCommand });
            const workTree = new WorkTree(reader, true);
            await workTree.fetchDetails();
            assert.strictEqual(workTree.deltas.length, 3);
            assert.strictEqual(workTree.deltas[0].kind, "D");
            assert.strictEqual(workTree.deltas[0].path, "old.txt");
            assert.strictEqual(workTree.deltas[1].path, "new.txt");
            assert.strictEqual(workTree.deltas[2].path, "other.txt");
            assert.ok(workTree.deltas.every((delta) => delta.kind !== "R"));
            const hiddenWorkTree = new WorkTree(reader, false);
            await hiddenWorkTree.fetchDetails();
            assert.strictEqual(hiddenWorkTree.deltas.length, 1);
            assert.strictEqual(git("diff", "--cached", "--name-only"), "");

            git("add", "-A", "--", "old.txt", "new.txt");
            const staged = Delta.fromDiff(git("diff-index", "--find-renames", "-z", "--cached", "HEAD"));
            assert.strictEqual(staged.length, 1);
            assert.strictEqual(staged[0].kind, "R");
            assert.strictEqual(staged[0].similarity, 100);
            assert.strictEqual(staged[0].destPath, "new.txt");
            const provider = Object.create(DiffProvider.prototype) as DiffProvider;
            const stagedDiff = await provider.provideDiff(vscode.Uri.parse("stgit-diff:///diff-index-old.txt" + "#index,file=old.txt,dest=new.txt"));
            assert.ok(stagedDiff.includes("rename from old.txt"));
            assert.ok(stagedDiff.includes("rename to new.txt"));

            git("commit", "-qm", "rename");
            const committed = Delta.fromDiff(git("diff-tree", "--find-renames", "-z", "--no-commit-id", "-r", "HEAD"));
            assert.strictEqual(committed.length, 1);
            assert.strictEqual(committed[0].kind, "R");
            assert.strictEqual(committed[0].similarity, 100);
            const sha = git("rev-parse", "HEAD").trim();
            const committedDiff = await provider.provideDiff(vscode.Uri.parse(`stgit-diff:///diff-${sha.slice(0, 5)}-old.txt` + `#sha=${sha},file=old.txt,dest=new.txt`));
            assert.ok(committedDiff.includes("rename from old.txt"));
            assert.ok(committedDiff.includes("rename to new.txt"));
        } finally {
            RepositoryInfo.setSelectedRepo(previousRepo);
            await fs.rm(dir, { recursive: true, force: true });
        }
    });
});
