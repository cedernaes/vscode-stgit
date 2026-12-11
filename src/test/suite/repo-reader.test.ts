import * as assert from "assert";
import { LatestLoad, parseSeriesLine, RepoReader, SeriesEntry } from "../../repo-reader";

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
        let calls = 0;
        let finish!: (files: string) => void;
        const reader = new RepoReader(
            { topLevelDir: "/repo" },
            {
                run: async () => "",
                runCommand: async () => {
                    calls++;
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
        assert.strictEqual(calls, 1);
        finish("");
        assert.strictEqual(await first, "");
        assert.strictEqual(await reader.readCommitFiles(sha), "");
        assert.strictEqual(calls, 1);
    });

    test("parses each field of a stg series line", () => {
        const sha = "a".repeat(40);
        // SHA-256 repositories have 64-character commit ids
        const sha256 = "c".repeat(64);
        const cases: [string, SeriesEntry][] = [
            [` > ${sha} fix-bug # Fix #123 and #456`, { empty: false, status: ">", sha, name: "fix-bug", description: "Fix #123 and #456" }],
            // Patch names cannot contain whitespace, but can contain `#`
            [` - ${sha} a#b     # Hash in the name`, { empty: false, status: "-", sha, name: "a#b", description: "Hash in the name" }],
            // A patch with an empty commit message
            [`*+ ${sha} renamed         #`, { empty: true, status: "+", sha, name: "renamed", description: "" }],
            // StGit 2.2 and later mark an empty patch with *, older versions with 0
            [`0! ${sha} hidden # Hidden`, { empty: true, status: "!", sha, name: "hidden", description: "Hidden" }],
            [` + ${sha256} sha256-patch # SHA-256 patch`, { empty: false, status: "+", sha: sha256, name: "sha256-patch", description: "SHA-256 patch" }],
        ];
        for (const [line, entry] of cases) {
            assert.deepStrictEqual(parseSeriesLine(line), entry, line);
        }
        assert.throws(() => parseSeriesLine(`${sha} no-markers # No markers`), /Unexpected stg series line/);
    });

    test("needs repair only when the top patch's commit is not HEAD", async () => {
        const head = "a".repeat(40);
        const other = "b".repeat(40);
        const needRepair = async (series: string, gitHead = head) => {
            const reader = new RepoReader(
                { topLevelDir: "/repo" },
                {
                    run: async () => gitHead,
                    runCommand: async () => ({ stdout: series, stderr: "", ecode: 0 }),
                },
            );
            return (await reader.readPatchSeries()).needRepair;
        };
        assert.strictEqual(await needRepair(` + ${other} below # Below\n > ${head} top # Top\n`), false);
        // `*` in the first column marks an empty patch; the top marker stays in the second.
        assert.strictEqual(await needRepair(` + ${head} below # Below\n*> ${other} top # Top\n`), true);
        assert.strictEqual(await needRepair(` - ${other} popped # Popped\n`), false, "nothing is applied");
        const sha256Head = "c".repeat(64);
        assert.strictEqual(await needRepair(` > ${sha256Head} top # Top\n`, sha256Head), false, "SHA-256 commit ids are compared in full");
    });

    test("Keeps commit files available when optional Review statistics are invalid", async () => {
        const files = ":100644 100644 abc123 def456 M\0file.txt\0";
        const reader = new RepoReader(
            { topLevelDir: "/repo" },
            {
                run: async () => "",
                runCommand: async (_command, args) => ({ stdout: args.includes("--numstat") ? "invalid statistics\0" : files, stderr: "", ecode: 0 }),
            },
        );
        const sha = "a".repeat(40);
        await assert.rejects(reader.readCommitTotals(sha), /Invalid Git numstat record/);
        assert.strictEqual(await reader.readCommitFiles(sha), files);
    });

    test("Reads Review totals even when the commit file list fails", async () => {
        const reader = new RepoReader(
            { topLevelDir: "/repo" },
            {
                run: async () => "",
                runCommand: async (_command, args) =>
                    args.includes("--numstat")
                        ? { stdout: "3\t2\ttext.txt\0-\t-\tbinary.dat\0", stderr: "", ecode: 0 }
                        : { stdout: "", stderr: "could not read the commit file list", ecode: 1 },
            },
        );
        const sha = "a".repeat(40);
        await assert.rejects(reader.readCommitFiles(sha), /could not read the commit file list/);
        assert.deepStrictEqual(await reader.readCommitTotals(sha), { files: 2, addedLines: 3, deletedLines: 2 });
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
