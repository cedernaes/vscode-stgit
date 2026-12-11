import type { run, runCommand } from "./util";
import type { StGitChangeTotals } from "./stgit-webview";

const COMMIT_FILE_CACHE_LIMIT = 500;

// The file list and the diff of a commit use the same comparison: a merge commit against its first parent,
// a root commit against the empty tree.
export function commitDiffArgs(sha: string, ...options: string[]): string[] {
    return ["diff-tree", "--no-commit-id", "-r", "--root", "--diff-merges=first-parent", "--find-renames", ...options, sha];
}

// Adds up `git diff --numstat -z` output. A binary file counts as a changed file without lines.
export function numstatTotals(output: string): StGitChangeTotals {
    const totals = { files: 0, addedLines: 0, deletedLines: 0 };
    const fields = output.split("\0");
    for (let i = 0; fields[i];) {
        const match = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(fields[i++]);
        if (!match) {
            throw new Error("Invalid Git numstat record");
        }
        const [, added, deleted, path] = match;
        // With -z, renames put the old and new names after an empty path field.
        if (!path && (!fields[i++] || !fields[i++])) {
            throw new Error("Incomplete rename in Git numstat");
        }
        totals.files++;
        if (added !== "-" && deleted !== "-") {
            totals.addedLines += Number(added);
            totals.deletedLines += Number(deleted);
        }
    }
    return totals;
}

export interface SeriesEntry {
    empty: boolean;
    // + applied, > topmost applied, - unapplied, ! hidden
    status: "+" | ">" | "-" | "!";
    sha: string;
    name: string;
    description: string;
}

// `stg series -ae --commit-id=full --description` prints the empty marker (`*`, or `0` before StGit 2.2), the
// status, the commit id, which is as long as the repository's hash algorithm makes it, and the patch name, which
// cannot contain whitespace but can contain `#`. The name is padded with spaces up to the `#` of the description.
const SERIES_LINE = /^([ *0])([-+>!]) (\S+) (\S+) +#(.*)$/;

export function parseSeriesLine(line: string): SeriesEntry {
    const match = SERIES_LINE.exec(line);
    if (!match) {
        throw new Error(`Unexpected stg series line: ${line}`);
    }
    const [, empty, status, sha, name, description] = match;
    return { empty: empty !== " ", status: status as SeriesEntry["status"], sha, name, description: description.trim() };
}

export class RepoReader {
    readonly cwd: string;
    private readonly commitFiles = new Map<string, string>();
    private readonly commitFileReads = new Map<string, Promise<string>>();

    constructor(
        repo: { topLevelDir: string },
        private readonly commands: {
            run: typeof run;
            runCommand: typeof runCommand;
        },
    ) {
        this.cwd = repo.topLevelDir;
    }

    run(command: Parameters<typeof run>[0], args: string[], opts?: Parameters<typeof run>[2]) {
        return this.commands.run(command, args, { ...opts, env: { GIT_OPTIONAL_LOCKS: "0", ...opts?.env }, cwd: this.cwd });
    }

    runCommand(command: Parameters<typeof runCommand>[0], args: string[], opts?: Parameters<typeof runCommand>[2]) {
        return this.commands.runCommand(command, args, { ...opts, env: { GIT_OPTIONAL_LOCKS: "0", ...opts?.env }, cwd: this.cwd });
    }

    async readPatchSeries() {
        const [series, gitHead] = await Promise.all([this.runCommand("stg", ["series", "-ae", "--commit-id=full", "--description"]), this.run("git", ["rev-parse", "HEAD"])]);
        const entries = series.ecode === 0 ? series.stdout.split("\n").filter(Boolean).map(parseSeriesLine) : [];
        const top = entries.find((entry) => entry.status === ">");
        return { series, entries, gitHead, needRepair: !!top && top.sha !== gitHead };
    }

    cachedCommitFiles(sha: string): string | undefined {
        return this.commitFiles.get(sha);
    }

    async readDiff(args: string[]): Promise<string> {
        const result = await this.runCommand("git", args);
        if (result.ecode !== 0) {
            throw new Error(result.stderr || `git ${args[0]} failed with exit code ${result.ecode}`);
        }
        return result.stdout;
    }

    async readCommitTotals(sha: string): Promise<StGitChangeTotals> {
        return numstatTotals(await this.readDiff(commitDiffArgs(sha, "--numstat", "-z")));
    }

    readCommitFiles(sha: string): Promise<string> {
        const cached = this.commitFiles.get(sha);
        if (cached !== undefined) {
            this.commitFiles.delete(sha);
            this.commitFiles.set(sha, cached);
            return Promise.resolve(cached);
        }
        const pending = this.commitFileReads.get(sha);
        if (pending) {
            return pending;
        }
        const read = this.runCommand("git", commitDiffArgs(sha, "-z"))
            .then((result) => {
                if (result.ecode !== 0) {
                    throw new Error(result.stderr || `git diff-tree failed with exit code ${result.ecode}`);
                }
                const files = result.stdout;
                this.commitFiles.set(sha, files);
                if (this.commitFiles.size > COMMIT_FILE_CACHE_LIMIT) {
                    const oldest = this.commitFiles.keys().next().value;
                    if (oldest !== undefined) {
                        this.commitFiles.delete(oldest);
                    }
                }
                return files;
            })
            .finally(() => this.commitFileReads.delete(sha));
        this.commitFileReads.set(sha, read);
        return read;
    }
}

export class LatestLoad {
    private version = 0;
    private loading = false;

    constructor(private readonly onLoadingChange: (loading: boolean) => void = () => undefined) {}

    private setLoading(loading: boolean) {
        if (this.loading !== loading) {
            this.loading = loading;
            this.onLoadingChange(loading);
        }
    }

    invalidate() {
        this.version++;
        this.setLoading(false);
    }

    async run<T>(read: () => Promise<T>, publish: (value: T) => void, onError: (error: unknown) => void) {
        const version = ++this.version;
        this.setLoading(true);
        try {
            const value = await read();
            if (version === this.version) {
                publish(value);
            }
        } catch (error) {
            if (version === this.version) {
                onError(error);
            }
        } finally {
            if (version === this.version) {
                this.setLoading(false);
            }
        }
    }
}

export class RepoDisplayLoads {
    private reader: RepoReader;
    private readonly series = new LatestLoad((loading) => this.updateLoading("series", loading));
    private readonly changes = new LatestLoad((loading) => this.updateLoading("changes", loading));
    private paused = false;
    private disposed = false;
    private seriesLoading = false;
    private changesLoading = false;
    private prefetchQueue: string[] = [];
    private prefetchTimer: NodeJS.Immediate | undefined;
    private prefetchRunning = 0;
    private prefetched: (() => void) | undefined;

    constructor(
        repo: { topLevelDir: string },
        private readonly commands: {
            run: typeof run;
            runCommand: typeof runCommand;
        },
        private readonly onError: (kind: "series" | "changes", error: unknown) => void,
        private readonly onLoadingChange: (loading: boolean) => void = () => undefined,
    ) {
        this.reader = new RepoReader(repo, commands);
    }

    private updateLoading(kind: "series" | "changes", loading: boolean) {
        const wasLoading = this.seriesLoading || this.changesLoading;
        if (kind === "series") {
            this.seriesLoading = loading;
        } else {
            this.changesLoading = loading;
        }
        const isLoading = this.seriesLoading || this.changesLoading;
        if (wasLoading !== isLoading && !this.disposed) {
            this.onLoadingChange(isLoading);
        }
    }

    get currentReader() {
        return this.reader;
    }

    pause() {
        this.paused = true;
        this.cancelPrefetch();
        this.series.invalidate();
        this.changes.invalidate();
    }

    resume() {
        if (this.disposed) {
            return;
        }
        this.paused = false;
    }

    switchRepository(repo: { topLevelDir: string }) {
        this.cancelPrefetch();
        this.series.invalidate();
        this.changes.invalidate();
        this.reader = new RepoReader(repo, this.commands);
    }

    // `prefetched` is called once when every commit selected by `prefetch` has been read, unless the batch is cancelled first
    loadSeries<T>(read: (reader: RepoReader) => Promise<T>, publish: (value: T) => void, prefetch?: (value: T) => string[], prefetched?: () => void) {
        if (this.paused || this.disposed) {
            return Promise.resolve();
        }
        this.cancelPrefetch();
        const reader = this.reader;
        return this.series.run(
            () => read(reader),
            (value) => {
                publish(value);
                if (prefetch && reader === this.reader && !this.paused && !this.disposed) {
                    this.prefetchQueue = [...new Set(prefetch(value))].slice(0, COMMIT_FILE_CACHE_LIMIT);
                    this.prefetched = prefetched;
                    this.prefetchTimer = setImmediate(() => {
                        this.prefetchTimer = undefined;
                        this.drainPrefetch();
                    });
                }
            },
            (error) => this.onError("series", error),
        );
    }

    private cancelPrefetch() {
        this.prefetchQueue = [];
        this.prefetched = undefined;
        if (this.prefetchTimer) {
            clearImmediate(this.prefetchTimer);
            this.prefetchTimer = undefined;
        }
    }

    private drainPrefetch() {
        if (this.paused || this.disposed || this.prefetchTimer) {
            return;
        }
        while (this.prefetchRunning < 2 && this.prefetchQueue.length) {
            const sha = this.prefetchQueue.shift()!;
            const reader = this.reader;
            this.prefetchRunning++;
            void reader
                .readCommitFiles(sha)
                .catch(() => undefined)
                .finally(() => {
                    this.prefetchRunning--;
                    this.drainPrefetch();
                });
        }
        if (!this.prefetchRunning) {
            const prefetched = this.prefetched;
            this.prefetched = undefined;
            prefetched?.();
        }
    }

    loadChanges<T>(read: (reader: RepoReader) => Promise<T>, publish: (value: T) => void) {
        if (this.paused || this.disposed) {
            return Promise.resolve();
        }
        const reader = this.reader;
        return this.changes.run(
            () => read(reader),
            publish,
            (error) => this.onError("changes", error),
        );
    }

    dispose() {
        this.disposed = true;
        this.cancelPrefetch();
        this.series.invalidate();
        this.changes.invalidate();
    }
}
