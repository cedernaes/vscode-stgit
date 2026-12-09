import * as assert from "assert";
import { LatestLoad, RepoReader } from "../../repo-reader";

suite("Repo-bound display loads", () => {
    const unexpectedError = (error: unknown) => {
        assert.fail(String(error));
    };
    test("keeps display reads nonlocking while preserving caller environment", async () => {
        const calls: Array<{ command: string; cwd?: string; env?: { [key: string]: string } }> = [];
        const commands = {
            run: async (command: "git" | "stg", _args: string[], opts?: { cwd?: string; env?: { [key: string]: string } }) => {
                calls.push({ command, cwd: opts?.cwd, env: opts?.env });
                return "";
            },
            runCommand: async (command: "git" | "stg", _args: string[], opts?: { cwd?: string; env?: { [key: string]: string } }) => {
                calls.push({ command, cwd: opts?.cwd, env: opts?.env });
                return { stdout: "", stderr: "", ecode: 0 };
            },
        };
        const reader = new RepoReader({ topLevelDir: "/repo" }, commands);
        await reader.run("git", ["diff"], { env: { CUSTOM: "value" } });
        await reader.runCommand("stg", ["series"]);
        assert.deepStrictEqual(calls, [
            { command: "git", cwd: "/repo", env: { GIT_OPTIONAL_LOCKS: "0", CUSTOM: "value" } },
            { command: "stg", cwd: "/repo", env: { GIT_OPTIONAL_LOCKS: "0" } },
        ]);
    });

    test("uses the repository captured at construction", async () => {
        const calls: string[] = [];
        const repo = { topLevelDir: "/first" };
        const commands = {
            run: async (_command: "git" | "stg", _args: string[], opts?: { cwd?: string }) => {
                calls.push(opts?.cwd ?? "");
                return "";
            },
            runCommand: async (_command: "git" | "stg", _args: string[], opts?: { cwd?: string }) => {
                calls.push(opts?.cwd ?? "");
                return { stdout: "", stderr: "", ecode: 0 };
            },
        };
        const reader = new RepoReader(repo, commands);
        repo.topLevelDir = "/second";
        await reader.run("git", ["status"], { cwd: "/override" });
        await reader.runCommand("stg", ["series"]);
        assert.deepStrictEqual(calls, ["/first", "/first"]);
    });

    test("shares pending commit file reads and caches empty results", async () => {
        const calls: string[][] = [];
        let finish!: (files: string) => void;
        const reader = new RepoReader(
            { topLevelDir: "/repo" },
            {
                run: async () => "",
                runCommand: async (_command, args) => {
                    calls.push(args);
                    const stdout = await new Promise<string>((resolve) => {
                        finish = resolve;
                    });
                    return { stdout, stderr: "", ecode: 0 };
                },
            },
        );
        const sha = "a".repeat(40);
        const first = reader.readCommitFiles(sha);
        const second = reader.readCommitFiles(sha);
        assert.strictEqual(first, second);
        assert.deepStrictEqual(calls, [["diff-tree", "--find-renames", "-z", "--no-commit-id", "-r", sha]]);
        finish("");
        assert.strictEqual(await first, "");
        assert.strictEqual(await reader.readCommitFiles(sha), "");
        assert.strictEqual(calls.length, 1);
    });

    test("needs repair only when the top patch's commit is not HEAD", async () => {
        const head = "a".repeat(40);
        const other = "b".repeat(40);
        const needRepair = async (series: string) => {
            const reader = new RepoReader(
                { topLevelDir: "/repo" },
                {
                    run: async () => head,
                    runCommand: async () => ({ stdout: series, stderr: "", ecode: 0 }),
                },
            );
            return (await reader.readPatchSeries()).needRepair;
        };
        assert.strictEqual(await needRepair(` + ${other} below # Below\n > ${head} top # Top\n`), false);
        // `*` in the first column marks an empty patch; the top marker stays in the second.
        assert.strictEqual(await needRepair(` + ${head} below # Below\n*> ${other} top # Top\n`), true);
        assert.strictEqual(await needRepair(` - ${other} popped # Popped\n`), false, "nothing is applied");
    });

    test("does not cache stdout from failed Git commands", async () => {
        const reader = new RepoReader(
            { topLevelDir: "/repo" },
            {
                run: async () => "",
                runCommand: async () => ({ stdout: "partial output", stderr: "commit lookup failed", ecode: 1 }),
            },
        );
        await assert.rejects(reader.readCommitFiles("d".repeat(40)), /commit lookup failed/);
    });

    test("retries failed commit file reads instead of caching failures", async () => {
        let attempts = 0;
        const reader = new RepoReader(
            { topLevelDir: "/repo" },
            {
                run: async () => "",
                runCommand: async () => {
                    if (++attempts === 1) {
                        return { stdout: "", stderr: "read failed", ecode: 1 };
                    }
                    return { stdout: "files", stderr: "", ecode: 0 };
                },
            },
        );
        const sha = "b".repeat(40);
        await assert.rejects(reader.readCommitFiles(sha), /read failed/);
        assert.strictEqual(await reader.readCommitFiles(sha), "files");
        assert.strictEqual(attempts, 2);
    });

    test("isolates cached commit files between repositories and never caches live reads", async () => {
        const directories: string[] = [];
        const commands = {
            run: async (_command: "git" | "stg", _args: string[], opts?: { cwd?: string }) => {
                directories.push(opts?.cwd ?? "");
                return opts?.cwd ?? "";
            },
            runCommand: async (_command: "git" | "stg", _args: string[], opts?: { cwd?: string }) => {
                directories.push(opts?.cwd ?? "");
                return { stdout: opts?.cwd ?? "", stderr: "", ecode: 0 };
            },
        };
        const oldReader = new RepoReader({ topLevelDir: "/old" }, commands);
        const newReader = new RepoReader({ topLevelDir: "/new" }, commands);
        const sha = "c".repeat(40);
        assert.strictEqual(await oldReader.readCommitFiles(sha), "/old");
        assert.strictEqual(await newReader.readCommitFiles(sha), "/new");
        await oldReader.readCommitFiles(sha);
        await newReader.readCommitFiles(sha);
        await newReader.run("git", ["diff"]);
        await newReader.run("git", ["diff"]);
        assert.deepStrictEqual(directories, ["/old", "/new", "/new", "/new"]);
    });

    test("keeps only the 500 most recently used completed commit file lookups", async () => {
        const calls: string[] = [];
        const reader = new RepoReader(
            { topLevelDir: "/repo" },
            {
                run: async () => "",
                runCommand: async (_command, args) => {
                    calls.push(args[args.length - 1]);
                    return { stdout: "files", stderr: "", ecode: 0 };
                },
            },
        );
        const sha = (index: number) => index.toString(16).padStart(40, "0");
        for (let index = 0; index < 500; index++) {
            await reader.readCommitFiles(sha(index));
        }
        await reader.readCommitFiles(sha(0));
        await reader.readCommitFiles(sha(500));
        await reader.readCommitFiles(sha(0));
        assert.strictEqual(calls.length, 501);
        await reader.readCommitFiles(sha(1));
        assert.strictEqual(calls.length, 502);
        assert.strictEqual(calls[calls.length - 1], sha(1));
    });

    test("only publishes the most recent load", async () => {
        const gate = new LatestLoad();
        const shown: string[] = [];
        let finishOld: ((value: string) => void) | undefined;
        const old = gate.run(
            () =>
                new Promise<string>((resolve) => {
                    finishOld = resolve;
                }),
            (value) => shown.push(value),
            unexpectedError,
        );
        await gate.run(
            async () => "new",
            (value) => shown.push(value),
            unexpectedError,
        );
        finishOld!("old");
        await old;
        assert.deepStrictEqual(shown, ["new"]);
        gate.invalidate();
        let finishCurrent: ((value: string) => void) | undefined;
        const current = gate.run(
            () =>
                new Promise<string>((resolve) => {
                    finishCurrent = resolve;
                }),
            (value) => shown.push(value),
            unexpectedError,
        );
        gate.invalidate();
        finishCurrent!("stale");
        await current;
        assert.deepStrictEqual(shown, ["new"]);
    });

    test("ignores old repo results after switching", async () => {
        const directories: string[] = [];
        const shown: string[] = [];
        let finishOld: ((value: string) => void) | undefined;
        const commands = {
            run: async (_command: "git" | "stg", _args: string[], opts?: { cwd?: string }) => {
                directories.push(opts?.cwd ?? "");
                return opts?.cwd === "/old"
                    ? new Promise<string>((resolve) => {
                          finishOld = resolve;
                      })
                    : "new result";
            },
            runCommand: async () => ({ stdout: "", stderr: "", ecode: 0 }),
        };
        const gate = new LatestLoad();
        const oldReader = new RepoReader({ topLevelDir: "/old" }, commands);
        const old = gate.run(
            () => oldReader.run("git", ["status"]),
            (result) => shown.push(result),
            unexpectedError,
        );
        gate.invalidate();
        const newReader = new RepoReader({ topLevelDir: "/new" }, commands);
        await gate.run(
            () => newReader.run("git", ["status"]),
            (result) => shown.push(result),
            unexpectedError,
        );
        finishOld!("old result");
        await old;
        assert.deepStrictEqual(directories, ["/old", "/new"]);
        assert.deepStrictEqual(shown, ["new result"]);
    });
});
