import * as assert from "assert";
import { RepoDisplayLoads, RepoReader } from "../../repo-reader";

function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<T>((done, fail) => {
        resolve = done;
        reject = fail;
    });
    return { promise, resolve, reject };
}

suite("Repository display loads", () => {
    test("publishes rows before prefetching with two workers and shares demand reads", async () => {
        const shas = ["a", "b", "a", "c"].map((letter) => letter.repeat(40));
        const pending = new Map(shas.map((sha) => [sha, deferred<string>()]));
        const events: string[] = [];
        const loading: boolean[] = [];
        const failures: unknown[] = [];
        const loads = new RepoDisplayLoads(
            { topLevelDir: "/repo" },
            {
                run: async () => "",
                runCommand: async (_command, args) => {
                    const sha = args[args.length - 1];
                    events.push(sha);
                    return { stdout: await pending.get(sha)!.promise, stderr: "", ecode: 0 };
                },
            },
            (_kind, error) => failures.push(error),
            (busy) => loading.push(busy),
        );
        await loads.loadSeries(
            async () => shas,
            () => events.push("published"),
            (value) => value,
        );
        assert.deepStrictEqual(events, ["published"]);
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.deepStrictEqual(events, ["published", shas[0], shas[1]]);
        assert.deepStrictEqual(loading, [true, false]);

        const demand = loads.currentReader.readCommitFiles(shas[0]);
        pending.get(shas[0])!.resolve("files-a");
        assert.strictEqual(await demand, "files-a");
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.deepStrictEqual(events, ["published", shas[0], shas[1], shas[3]]);
        pending.get(shas[1])!.resolve("files-b");
        pending.get(shas[3])!.resolve("files-c");
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.strictEqual(await loads.currentReader.readCommitFiles(shas[3]), "files-c");
        assert.deepStrictEqual(failures, []);
        assert.deepStrictEqual(loading, [true, false]);
        loads.dispose();
    });

    test("cancels scheduled and remaining prefetch on pause, disposal, repo switch and replacement loads", async () => {
        for (const action of ["pause", "dispose", "switch", "reload"]) {
            for (const started of [false, true]) {
                const shas = ["a", "b", "c"].map((letter) => letter.repeat(40));
                const pending = new Map(shas.map((sha) => [sha, deferred<string>()]));
                const reads: string[] = [];
                const loads = new RepoDisplayLoads(
                    { topLevelDir: "/old" },
                    {
                        run: async () => "",
                        runCommand: async (_command, args) => {
                            const sha = args[args.length - 1];
                            reads.push(sha);
                            return { stdout: await pending.get(sha)!.promise, stderr: "", ecode: 0 };
                        },
                    },
                    (_kind, error) => assert.fail(String(error)),
                );
                await loads.loadSeries(
                    async () => shas,
                    () => undefined,
                    (value) => value,
                );
                if (started) {
                    await new Promise<void>((resolve) => setImmediate(resolve));
                    assert.strictEqual(reads.length, 2);
                }
                if (action === "pause") {
                    loads.pause();
                } else if (action === "dispose") {
                    loads.dispose();
                } else if (action === "switch") {
                    loads.switchRepository({ topLevelDir: "/new" });
                } else {
                    await loads.loadSeries(
                        async () => [],
                        () => undefined,
                    );
                }
                for (const read of pending.values()) {
                    read.resolve("files");
                }
                await new Promise<void>((resolve) => setImmediate(resolve));
                assert.deepStrictEqual(reads, started ? shas.slice(0, 2) : [], `${action}, started=${started}`);
                loads.dispose();
            }
        }
    });

    test("keeps the two-worker limit across repository switches with old reads still running", async () => {
        const oldShas = ["a", "b", "c"].map((letter) => letter.repeat(40));
        const newShas = ["d", "e"].map((letter) => letter.repeat(40));
        const pending = new Map([...oldShas, ...newShas].map((sha) => [sha, deferred<string>()]));
        const reads: string[] = [];
        let running = 0;
        let maximumRunning = 0;
        const loads = new RepoDisplayLoads(
            { topLevelDir: "/old" },
            {
                run: async () => "",
                runCommand: async (_command, args, opts) => {
                    const sha = args[args.length - 1];
                    reads.push(`${opts?.cwd}:${sha}`);
                    maximumRunning = Math.max(maximumRunning, ++running);
                    try {
                        return { stdout: await pending.get(sha)!.promise, stderr: "", ecode: 0 };
                    } finally {
                        running--;
                    }
                },
            },
            (_kind, error) => assert.fail(String(error)),
        );
        await loads.loadSeries(
            async () => oldShas,
            () => undefined,
            (value) => value,
        );
        await new Promise<void>((resolve) => setImmediate(resolve));
        loads.switchRepository({ topLevelDir: "/new" });
        await loads.loadSeries(
            async () => newShas,
            () => undefined,
            (value) => value,
        );
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.strictEqual(reads.length, 2);
        pending.get(oldShas[0])!.resolve("old-a");
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.strictEqual(reads.length, 3);
        pending.get(oldShas[1])!.resolve("old-b");
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.deepStrictEqual(reads, [`/old:${oldShas[0]}`, `/old:${oldShas[1]}`, `/new:${newShas[0]}`, `/new:${newShas[1]}`]);
        pending.get(newShas[0])!.resolve("new-d");
        pending.get(newShas[1])!.resolve("new-e");
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.strictEqual(maximumRunning, 2);
        assert.strictEqual(await loads.currentReader.readCommitFiles(newShas[0]), "new-d");
        assert.strictEqual(reads.length, 4);
        loads.dispose();
    });

    test("limits each prefetch batch to the cache capacity and reuses it on reload", async () => {
        const shas = Array.from({ length: 501 }, (_unused, index) => index.toString(16).padStart(40, "0"));
        const reads: string[] = [];
        const loads = new RepoDisplayLoads(
            { topLevelDir: "/repo" },
            {
                run: async () => "",
                runCommand: async (_command, args) => {
                    reads.push(args[args.length - 1]);
                    return { stdout: "files", stderr: "", ecode: 0 };
                },
            },
            (_kind, error) => assert.fail(String(error)),
        );
        for (let reload = 0; reload < 2; reload++) {
            await loads.loadSeries(
                async () => shas,
                () => undefined,
                (value) => value,
            );
            await new Promise<void>((resolve) => setImmediate(resolve));
            assert.deepStrictEqual(reads, shas.slice(0, 500));
        }
        loads.dispose();
    });

    test("ignores speculative failures and lets demand reads retry", async () => {
        const sha = "f".repeat(40);
        let attempts = 0;
        const errors: unknown[] = [];
        const loads = new RepoDisplayLoads(
            { topLevelDir: "/repo" },
            {
                run: async () => "",
                runCommand: async () => {
                    if (++attempts === 1) {
                        return { stdout: "", stderr: "prefetch failed", ecode: 1 };
                    }
                    return { stdout: "files", stderr: "", ecode: 0 };
                },
            },
            (_kind, error) => errors.push(error),
        );
        await loads.loadSeries(
            async () => [sha],
            () => undefined,
            (value) => value,
        );
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.deepStrictEqual(errors, []);
        assert.strictEqual(await loads.currentReader.readCommitFiles(sha), "files");
        assert.strictEqual(attempts, 2);
        loads.dispose();
    });

    test("reports once when a prefetch batch has been read, but not when the batch was cancelled", async () => {
        const shas = ["a", "b", "c"].map((letter) => letter.repeat(40));
        const pending = new Map(shas.map((sha) => [sha, deferred<string>()]));
        const events: string[] = [];
        const loads = new RepoDisplayLoads(
            { topLevelDir: "/repo" },
            {
                run: async () => "",
                runCommand: async (_command, args) => ({ stdout: await pending.get(args[args.length - 1])!.promise, stderr: "", ecode: 0 }),
            },
            (_kind, error) => assert.fail(String(error)),
        );
        const load = (label: string) =>
            loads.loadSeries(
                async () => shas,
                () => events.push(`${label} published`),
                (value) => value,
                () => events.push(`${label} prefetched`),
            );
        const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

        await load("first");
        await tick();
        pending.get(shas[0])!.resolve("files-a");
        await tick();
        await load("second");
        await tick();
        assert.deepStrictEqual(events, ["first published", "second published"]);
        pending.get(shas[1])!.resolve("files-b");
        pending.get(shas[2])!.resolve("files-c");
        await tick();
        assert.deepStrictEqual(events, ["first published", "second published", "second prefetched"]);

        await load("cached");
        await tick();
        assert.deepStrictEqual(events.slice(3), ["cached published", "cached prefetched"]);
        loads.dispose();
    });

    test("reports only current series and change reads as loading", async () => {
        const oldSeries = deferred<string>();
        const currentSeries = deferred<string>();
        const changes = deferred<string>();
        const loading: boolean[] = [];
        const failures: string[] = [];
        const loads = new RepoDisplayLoads(
            { topLevelDir: "/repo" },
            { run: async () => "", runCommand: async () => ({ stdout: "", stderr: "", ecode: 0 }) },
            (_kind, error) => failures.push(String(error)),
            (busy) => loading.push(busy),
        );
        const stale = loads.loadSeries(
            () => oldSeries.promise,
            () => undefined,
        );
        const files = loads.loadChanges(
            () => changes.promise,
            () => undefined,
        );
        const current = loads.loadSeries(
            () => currentSeries.promise,
            () => undefined,
        );
        assert.deepStrictEqual(loading, [true]);
        oldSeries.resolve("stale");
        await stale;
        assert.deepStrictEqual(loading, [true]);
        changes.resolve("files");
        await files;
        assert.deepStrictEqual(loading, [true]);
        currentSeries.resolve("series");
        await current;
        assert.deepStrictEqual(loading, [true, false]);

        const abandoned = deferred<string>();
        const pending = loads.loadChanges(
            () => abandoned.promise,
            () => undefined,
        );
        loads.pause();
        abandoned.resolve("ignored");
        await pending;
        assert.deepStrictEqual(loading, [true, false, true, false]);
        loads.resume();
        await loads.loadSeries(
            async () => {
                throw new Error("read failed");
            },
            () => undefined,
        );
        assert.deepStrictEqual(loading, [true, false, true, false, true, false]);
        assert.deepStrictEqual(failures, ["Error: read failed"]);
        loads.dispose();
    });

    test("invalidates in-flight results and skips loads during a mutation", async () => {
        const oldSeries = deferred<string>();
        const oldChanges = deferred<string>();
        const shown: string[] = [];
        const errors: unknown[] = [];
        let readsDuringPause = 0;
        const loads = new RepoDisplayLoads({ topLevelDir: "/repo" }, { run: async () => "", runCommand: async () => ({ stdout: "", stderr: "", ecode: 0 }) }, (_kind, error) =>
            errors.push(error),
        );
        const series = loads.loadSeries(
            () => oldSeries.promise,
            (value) => shown.push(value),
        );
        const changes = loads.loadChanges(
            () => oldChanges.promise,
            (value) => shown.push(value),
        );
        loads.pause();
        await loads.loadSeries(
            async () => {
                readsDuringPause++;
                return "partial series";
            },
            (value) => shown.push(value),
        );
        await loads.loadChanges(
            async () => {
                readsDuringPause++;
                return "partial changes";
            },
            (value) => shown.push(value),
        );
        loads.resume();
        oldSeries.resolve("old series");
        oldChanges.reject(new Error("old failure"));
        await Promise.all([series, changes]);
        assert.strictEqual(readsDuringPause, 0);
        assert.strictEqual(shown.length, 0);
        assert.deepStrictEqual(errors, []);
        await loads.loadSeries(
            async () => "current series",
            (value) => shown.push(value),
        );
        await loads.loadChanges(
            async () => "current changes",
            (value) => shown.push(value),
        );
        assert.deepStrictEqual(shown, ["current series", "current changes"]);
        loads.dispose();
    });

    test("keeps old reads in their repo without publishing them", async () => {
        const oldSeries = deferred<string>();
        const oldIndex = deferred<string>();
        const calls: string[] = [];
        const commands = {
            run: async (_command: "git" | "stg", args: string[], opts?: { cwd?: string }) => {
                const key = `${opts?.cwd}:${args[0]}`;
                calls.push(key);
                if (key === "/old:branch") {
                    return oldSeries.promise;
                }
                if (key === "/old:index") {
                    return oldIndex.promise;
                }
                return key;
            },
            runCommand: async () => ({ stdout: "", stderr: "", ecode: 0 }),
        };
        const errors: unknown[] = [];
        const loads = new RepoDisplayLoads({ topLevelDir: "/old" }, commands, (_kind, error) => errors.push(error));
        const displayed: { series?: string[]; changes?: string[] } = {};
        const readSeries = (reader: RepoReader) => Promise.all([reader.run("git", ["branch"]), reader.run("git", ["patch"]), reader.run("git", ["history"])]);
        const readChanges = (reader: RepoReader) => Promise.all([reader.run("git", ["index"]), reader.run("git", ["worktree"])]);
        const old = loads.loadSeries(readSeries, (result) => {
            displayed.series = result;
        });
        const oldChanges = loads.loadChanges(readChanges, (result) => {
            displayed.changes = result;
        });
        loads.switchRepository({ topLevelDir: "/new" });
        await Promise.all([
            loads.loadSeries(readSeries, (result) => {
                displayed.series = result;
            }),
            loads.loadChanges(readChanges, (result) => {
                displayed.changes = result;
            }),
        ]);
        oldSeries.resolve("/old:branch");
        oldIndex.resolve("/old:index");
        await Promise.all([old, oldChanges]);
        assert.deepStrictEqual(displayed, {
            series: ["/new:branch", "/new:patch", "/new:history"],
            changes: ["/new:index", "/new:worktree"],
        });
        assert.deepStrictEqual(errors, []);
        assert.strictEqual(calls.filter((call) => call.startsWith("/old:")).length, 5);
        assert.strictEqual(calls.filter((call) => call.startsWith("/new:")).length, 5);
        loads.dispose();
    });

    test("ignores older results from the same repository", async () => {
        const firstSeries = deferred<string>();
        const firstChanges = deferred<string>();
        const errors: unknown[] = [];
        const loads = new RepoDisplayLoads(
            { topLevelDir: "/repo" },
            {
                run: async () => "",
                runCommand: async () => ({ stdout: "", stderr: "", ecode: 0 }),
            },
            (_kind, error) => errors.push(error),
        );
        const shown: string[] = [];
        const oldSeries = loads.loadSeries(
            () => firstSeries.promise,
            (result) => shown.push(result),
        );
        const oldChanges = loads.loadChanges(
            () => firstChanges.promise,
            (result) => shown.push(result),
        );
        await loads.loadSeries(
            async () => "new series",
            (result) => shown.push(result),
        );
        await loads.loadChanges(
            async () => "new changes",
            (result) => shown.push(result),
        );
        firstSeries.resolve("old series");
        firstChanges.resolve("old changes");
        await Promise.all([oldSeries, oldChanges]);
        assert.deepStrictEqual(shown, ["new series", "new changes"]);
        assert.deepStrictEqual(errors, []);
        loads.dispose();
    });

    test("reports current failures, ignores stale failures and recovers", async () => {
        const oldFailure = deferred<string>();
        const failures: string[] = [];
        const loads = new RepoDisplayLoads(
            { topLevelDir: "/old" },
            {
                run: async () => "",
                runCommand: async () => ({
                    stdout: "",
                    stderr: "",
                    ecode: 0,
                }),
            },
            (kind, error) => failures.push(`${kind}: ${error}`),
        );
        const shown: string[] = [];
        const old = loads.loadSeries(
            () => oldFailure.promise,
            (result) => shown.push(result),
        );
        loads.switchRepository({ topLevelDir: "/new" });
        oldFailure.reject(new Error("old failure"));
        await old;
        await loads.loadChanges(
            async (): Promise<string> => {
                throw new Error("new failure");
            },
            (result) => shown.push(result),
        );
        assert.deepStrictEqual(failures, ["changes: Error: new failure"]);
        assert.strictEqual(shown.length, 0);
        await loads.loadChanges(
            async () => "recovered",
            (result) => shown.push(result),
        );
        assert.deepStrictEqual(shown, ["recovered"]);
        loads.dispose();
    });

    test("discards completed and failed reads after disposal", async () => {
        const series = deferred<string>();
        const changes = deferred<string>();
        const failures: unknown[] = [];
        const shown: string[] = [];
        const loads = new RepoDisplayLoads(
            { topLevelDir: "/repo" },
            {
                run: async () => "",
                runCommand: async () => ({
                    stdout: "",
                    stderr: "",
                    ecode: 0,
                }),
            },
            (_kind, error) => failures.push(error),
        );
        const pendingSeries = loads.loadSeries(
            () => series.promise,
            (result) => shown.push(result),
        );
        const pendingChanges = loads.loadChanges(
            () => changes.promise,
            (result) => shown.push(result),
        );
        loads.dispose();
        series.resolve("late series");
        changes.reject(new Error("late failure"));
        await Promise.all([pendingSeries, pendingChanges]);
        assert.strictEqual(shown.length, 0);
        assert.deepStrictEqual(failures, []);
        let readsAfterDispose = 0;
        loads.resume();
        await loads.loadSeries(
            async () => {
                readsAfterDispose++;
                return "late series";
            },
            (result) => shown.push(result),
        );
        await loads.loadChanges(
            async () => {
                readsAfterDispose++;
                return "late changes";
            },
            (result) => shown.push(result),
        );
        assert.strictEqual(readsAfterDispose, 0);
        assert.strictEqual(shown.length, 0);
    });

    test("reports no loading change when it is disposed during a read", async () => {
        const series = deferred<string>();
        const loading: boolean[] = [];
        const loads = new RepoDisplayLoads(
            { topLevelDir: "/repo" },
            { run: async () => "", runCommand: async () => ({ stdout: "", stderr: "", ecode: 0 }) },
            (_kind, error) => assert.fail(String(error)),
            (busy) => loading.push(busy),
        );
        const pending = loads.loadSeries(
            () => series.promise,
            () => assert.fail("published after disposal"),
        );
        assert.deepStrictEqual(loading, [true]);
        loads.dispose();
        series.resolve("late series");
        await pending;
        assert.deepStrictEqual(loading, [true]);
    });
});
