// Copyright (C) 2022-2023, Samuel Rydh <samuelrydh@gmail.com>
// Copyright (C) 2026, Erasmus Cedernaes
// SPDX-License-Identifier: GPL-3.0-or-later AND BSD-2-Clause

import { randomUUID } from "crypto";
import * as vscode from "vscode";
import { commands, window, workspace } from "vscode";
import { formatUpstream } from "./branch-label";
import { getStGitConfig } from "./config";
import { openAndShowDiffDocument, openDiffDocument, refreshDiff } from "./diff-provider";
import { EditorLayout, addColumnOnRight } from "./editor-layout";
import { errorLine } from "./error-line";
import { getUserConfirmation, info, log, showStatusMessage } from "./extension";
import { getStGitVersion, uncommitFiles } from "./git";
import { MessageEditor, paneViewColumn, registerMessageFileSystem } from "./message-editor";
import { MutationGate } from "./mutation-gate";
import { squashTemplate, templateMessage, templateMessageLine, templatePatchName } from "./patch-template";
import { RepositoryInfo } from "./repo";
import { numstatTotals, RepoDisplayLoads, RepoReader, SeriesEntry } from "./repo-reader";
import { RepositoryFollower } from "./repository-follower";
import { StGitStateMonitor, readRepositoryState } from "./state-monitor";
import * as stg from "./stg-commands";
import {
    isStGitWebviewMessage,
    nextMarkablePatchId,
    STGIT_CHANGE_KINDS,
    STGIT_INDEX_POSITIONS,
    StGitChangeKind,
    StGitChangeTotals,
    StGitConflictStages,
    StGitFileMotion,
    StGitIndexPosition,
    StGitLineCounts,
    StGitNavigation,
    StGitViewState,
    stgitWebviewDevServerHtml,
    stgitWebviewHtml,
} from "./stgit-webview";
import { isOlderThanMinimum, minimumStGitVersion } from "./stgit-version";
import { run, runAndReportErrors, runCommand, runShellCommand, shellQuote } from "./util";

const RENAMEOPTS: readonly string[] = ["--find-renames"];

interface IndexStageInfo {
    stage: number;
}
export class Delta {
    private indexStageInfo: IndexStageInfo[] = [];

    constructor(
        readonly srcMode: string,
        readonly destMode: string,
        readonly srcSha: string,
        readonly destSha: string,
        private readonly status: StGitChangeKind,
        private readonly score: string,
        readonly path: string,
        readonly destPath: string | undefined,
    ) {}

    attachIndexStageInfo(stageInfo: IndexStageInfo[]) {
        this.indexStageInfo = stageInfo;
    }

    get deleted() {
        return this.status.startsWith("D");
    }
    get conflict() {
        return this.status.startsWith("U");
    }
    get isSubmodule() {
        return this.srcMode === "160000" || this.destMode === "160000";
    }
    // Where the file is after the change: a renamed or copied file is at its destination
    get newPath(): string {
        return this.destPath ?? this.path;
    }
    // Which versions of a conflicted file the index has: the common base (stage 1), ours (stage 2) and theirs (stage 3)
    get stages(): StGitConflictStages | undefined {
        if (!this.indexStageInfo.length) {
            return undefined;
        }
        const has = (stage: number) => this.indexStageInfo.some((info) => info.stage === stage);
        return { base: has(1), ours: has(2), theirs: has(3) };
    }
    // How similar a renamed or copied file is to its source, in percent
    get similarity(): number | undefined {
        return this.score ? Number(this.score) : undefined;
    }
    get kind() {
        return this.status;
    }
    static fromDiff(diffOutput: string): Delta[] {
        return Delta.fromRawDiff(diffOutput).deltas;
    }
    // `git diff --raw --numstat -z` prints the numstat records after the raw ones
    static fromDiffWithLineCounts(diffOutput: string): { deltas: Delta[]; lineCounts: StGitLineCounts } {
        const { deltas, numstat } = Delta.fromRawDiff(diffOutput);
        const { addedLines, deletedLines } = numstatTotals(numstat);
        return { deltas, lineCounts: { addedLines, deletedLines } };
    }
    private static fromRawDiff(diffOutput: string): { deltas: Delta[]; numstat: string } {
        const entries: Delta[] = [];
        let s = diffOutput;
        while (s.startsWith(":")) {
            const i0 = s.indexOf("\0");
            const spec = s.slice(1, i0);
            const [sMode, dMode, srcSha, destSha, status] = spec.split(" ");

            const i1 = s.indexOf("\0", i0 + 1);
            if (i1 < 0) {
                break;
            }
            const name = s.slice(i0 + 1, i1);

            let destName = undefined;
            if (status[0] === "R" || status[0] === "C") {
                const i2 = s.indexOf("\0", i1 + 1);
                destName = s.slice(i1 + 1, i2);
                s = s.slice(i2 + 1);
            } else {
                s = s.slice(i1 + 1);
            }
            const score = status.slice(1);
            const kind: StGitChangeKind = (STGIT_CHANGE_KINDS as readonly string[]).includes(status[0]) ? (status[0] as StGitChangeKind) : "X";
            entries.push(new Delta(sMode, dMode, srcSha, destSha, kind, score, name, destName));
        }
        return { deltas: entries, numstat: s };
    }
}

abstract class Patch {
    protected expanded: false | "kept" | "temporary" = false;
    marked = false;
    deltas: Delta[] = [];
    protected sha: string | null = null;
    private detailsFetcher: Promise<void> | null = null;
    private commitMessage: string | null = null;
    private changeLineCounts?: StGitLineCounts;

    constructor(
        protected readonly reader: RepoReader,
        // The first line of the commit message; for a commit of the history, the line that the history format gives
        public readonly title: string,
        public readonly label: string,
        public readonly kind: "+" | "-" | "H" | "I" | "W",
        public readonly empty: boolean,
        // The commit message has more lines than its first
        public readonly longMessage = false,
        // The status that `stg series` reports for a patch
        public readonly seriesStatus?: SeriesEntry["status"],
    ) {}

    get rowId(): string {
        const namespace = this.kind === "+" || this.kind === "-" ? "P" : this.kind;
        return `${namespace}:${this.kind === "H" ? this.sha : this.label}`;
    }

    get commitSha(): string | null {
        return this.sha;
    }

    get lineCounts() {
        return this.changeLineCounts;
    }

    get isExpanded(): boolean {
        return this.expanded !== false;
    }

    // Takes over the view state of the row this patch replaces, which the user may have changed while this patch was loading
    inherit(old: Patch, redraw: () => void) {
        this.marked = old.marked;
        this.expanded = old.expanded;
        if (this.expanded && !this.detailsFetcher) {
            // Keep showing the previous files until this patch's own have been read
            this.deltas = old.deltas;
            void this.fetchDetails().then(redraw, () => undefined);
        }
    }

    // Takes the commit's files from the cache if they were read before, e.g. by the prefetch; tells whether it did
    useCachedFiles(): boolean {
        const files = this.detailsFetcher || !this.sha ? undefined : this.reader.cachedCommitFiles(this.sha);
        if (files === undefined) {
            return false;
        }
        this.deltas = Delta.fromDiff(files);
        this.detailsFetcher = Promise.resolve();
        return true;
    }
    setChanges(deltas: Delta[], lineCounts: StGitLineCounts) {
        this.deltas = deltas;
        this.changeLineCounts = lineCounts;
    }

    // The files of the row's commit; the Index and the Work Tree list their changes instead
    protected async doFetchDetails(): Promise<void> {
        const tree = await this.reader.readCommitFiles(this.sha!);
        this.deltas = Delta.fromDiff(tree);
    }

    setMarked(marked: boolean): boolean {
        if (this.kind !== "+" && this.kind !== "-") {
            return false;
        }
        const changed = this.marked !== marked;
        this.marked = marked;
        return changed;
    }

    fetchDetails(): Promise<void> {
        if (!this.detailsFetcher) {
            this.detailsFetcher = this.doFetchDetails().catch((error) => {
                this.detailsFetcher = null;
                throw error;
            });
        }
        return this.detailsFetcher;
    }

    async getCommitMessage(): Promise<string | null> {
        if (!this.commitMessage) {
            const sha = this.sha;
            if (sha) {
                this.commitMessage = await this.reader.run("git", ["show", "-s", "--format=%B", sha]);
            }
        }
        return this.commitMessage;
    }

    // The state changes at once, so that a reload in between cannot lose it; the promise settles when the files are known
    async toggleExpanded() {
        this.expanded = this.expanded ? false : "kept";
        await this.fetchDetails().catch((error) => {
            this.expanded = false;
            throw error;
        });
    }

    enterFileList() {
        this.expanded = this.expanded ? "kept" : "temporary";
    }

    leaveFileList() {
        if (this.expanded === "temporary") {
            this.expanded = false;
        }
    }
}

export function hasMoreLines(commitMessage: string): boolean {
    return commitMessage
        .split(/\r?\n/)
        .slice(1)
        .some((line) => line.trim() !== "");
}

export class StGitPatch extends Patch {
    static fromSeries(entry: SeriesEntry, commitMessage: string, reader: RepoReader): Patch {
        // StGit applies no hidden patch, so it is listed with the unapplied ones
        const kind = entry.status === "+" || entry.status === ">" ? "+" : "-";
        const patch = new this(reader, entry.description, entry.name, kind, entry.empty, hasMoreLines(commitMessage), entry.status);
        patch.sha = entry.sha;
        return patch;
    }
}

export class WorkTree extends Patch {
    constructor(
        reader: RepoReader,
        readonly unknownFilesVisible: boolean,
        readonly ignoredFilesVisible = false,
    ) {
        super(reader, "", "", "W", false);
        this.expanded = "kept";
    }
    private async fetchUnknownFiles(): Promise<string> {
        const [unknownFiles, ignoredFiles] = await Promise.all([
            this.unknownFilesVisible ? this.reader.run("git", ["ls-files", "--exclude-standard", "-o", "-z"]) : "",
            // A folder that is ignored as a whole is one entry, with a `/` at the end: it can have very many files
            this.ignoredFilesVisible ? this.reader.run("git", ["ls-files", "--exclude-standard", "-o", "-i", "--directory", "-z"]) : "",
        ]);
        const entries = (files: string, kind: "O" | "I") =>
            files
                .split("\0")
                .filter((name) => name)
                .map((name) => ":000000 000000" + " 0000000000000000000000000000000000000000" + " 0000000000000000000000000000000000000000" + ` ${kind}\0${name}\0`);
        return [...entries(unknownFiles, "O"), ...entries(ignoredFiles, "I")].join("");
    }
    protected async doFetchDetails(): Promise<void> {
        const [tracked, untracked] = await Promise.all([this.reader.readDiff(["diff", "--raw", "--numstat", "--no-renames", "-z"]), this.fetchUnknownFiles()]);
        const { deltas, lineCounts } = Delta.fromDiffWithLineCounts(tracked);
        const byPath = new Map<string, Delta>();
        for (const delta of [...deltas, ...Delta.fromDiff(untracked)]) {
            if (!byPath.has(delta.path) || delta.conflict) {
                byPath.set(delta.path, delta);
            }
        }
        this.setChanges([...byPath.values()], lineCounts);
    }
}

export class Index extends Patch {
    constructor(reader: RepoReader) {
        super(reader, "", "", "I", false);
        this.expanded = "kept";
    }
    protected async doFetchDetails(): Promise<void> {
        const tree = await this.reader.readDiff(["diff", "--cached", "--raw", "--numstat", "--no-abbrev", ...RENAMEOPTS, "-z"]);
        const { deltas, lineCounts } = Delta.fromDiffWithLineCounts(tree);

        // Fetch information about index stages
        if (deltas.some((x) => x.conflict)) {
            const s = await this.reader.run("git", ["ls-files", "-u", "-z"]);
            const entries = s.split("\0");
            const regexp = /([0-9]*) ([0-9a-f]*) ([1-3]*)\t(.*)/;
            for (const d of deltas.filter((d) => d.conflict)) {
                const indexStageInfo: IndexStageInfo[] = [];
                for (const e of entries) {
                    const m = e.match(regexp);
                    if (m?.[4] === d.path) {
                        indexStageInfo.push({ stage: parseInt(m[3]) });
                    }
                }
                d.attachIndexStageInfo(indexStageInfo);
            }
        }
        this.setChanges(deltas, lineCounts);
    }
}

const DEFAULT_HISTORY_FORMAT = "%h   %s";

async function getHistoryFormat(reader: RepoReader): Promise<string> {
    let pretty = await reader.run("git", ["config", "--get", "format.pretty"], { inhibitLogging: true });
    for (let depth = 0; pretty && depth < 5; depth++) {
        if (pretty.startsWith("format:")) {
            return pretty.slice("format:".length);
        }
        if (pretty.startsWith("tformat:")) {
            return pretty.slice("tformat:".length);
        }
        if (pretty.includes("%")) {
            return pretty;
        }
        if (pretty === "oneline") {
            return "%h %s";
        }
        if (pretty === "reference") {
            return "%h (%s, %as)";
        }
        pretty = await reader.run("git", ["config", "--get", `pretty.${pretty}`], { inhibitLogging: true });
    }
    return DEFAULT_HISTORY_FORMAT;
}

export class History extends Patch {
    protected sha: string;
    constructor(reader: RepoReader, sha: string, title: string, longMessage = false) {
        super(reader, title, "", "H", false, longMessage);
        this.sha = sha;
    }
    static async fromRev(reader: RepoReader, rev: string, limit: number) {
        if (limit === 0) {
            return [];
        }
        const format = await getHistoryFormat(reader);
        const log = await reader.run("git", ["log", "--reverse", "--first-parent", `-n${limit}`, "--color=never", `--format=%H%x00${format}%x00%B%x00`, rev]);
        if (log === "") {
            return [];
        }
        const fields = log.split("\0");
        const history: History[] = [];
        for (let i = 0; i + 2 < fields.length; i += 3) {
            const sha = fields[i].trim();
            const title = fields[i + 1].trim();
            const description = fields[i + 2].trim();
            history.push(new History(reader, sha, title, hasMoreLines(description)));
        }
        return history;
    }
}

// Reverted changes were never in a commit, so neither StGit nor Git can bring them back
async function confirmRevert(question: string): Promise<boolean> {
    return (await window.showWarningMessage(question, { modal: true, detail: "This can't be undone." }, "Revert")) === "Revert";
}

class StGitDoc {
    private readonly mutations = new MutationGate(
        () => {
            this.monitor.pause();
            this.displayLoads.pause();
            this.running = true;
            this.notifyDirty();
        },
        () => {
            if (this.disposed) {
                return;
            }
            this.monitor.resume();
            this.displayLoads.resume();
            this.reload();
            this.running = false;
            this.notifyDirty();
        },
    );
    private running = false;
    private loading = false;
    private disposed = false;
    private unknownFilesVisible = false;
    private patchNamesVisible = false;
    private ignoredFilesVisible = false;
    private indexPosition: StGitIndexPosition = "middle";
    private monitor: StGitStateMonitor;
    private displayLoads: RepoDisplayLoads;

    private history: Patch[] = [];
    private applied: Patch[] = [];
    private popped: Patch[] = [];
    private index: Patch;
    private workTree: Patch;
    private selectedRow: StGitViewState["selected"] = { patchId: "I:" };
    private selectionVersion = 0;
    private needRepair = false;
    private stgMissing = false;
    private branchInitialized = true;
    private warnedAboutMissingStgBinary = false;
    // The version of StGit when it is older than the extension needs
    private oldStGitVersion: string | null = null;
    private warnedAboutOldStGit = false;
    private historySize = 5;
    private loadedHistorySize = 5;
    private branchName: string | null = null;
    private remoteName: string | null = null;
    private remoteBranch: string | null = null;
    private newUpstream = false;

    // Submodule navigation context
    // Stack of parent repos with their relative paths for navigation
    private parentRepoStack: {
        repo: RepositoryInfo;
        submodulePath: string;
    }[] = [];
    private relativePathFromRoot = "";

    // start of history
    private baseSha: string | null = null;

    // The patch to edit, or the names of the patches to squash
    private editing: { kind: "create" | "edit" | "squash"; initialBody: string; patch: Patch | null; squashed: string[]; editor: MessageEditor } | null = null;
    private reviewing = false;
    private changesLoadFailed?: true;
    private reviewDetails: { sha: string; reader: RepoReader; text: string; totals?: StGitChangeTotals; totalsUnavailable?: true } | undefined;
    private reviewPreview: { uri: string; reader: RepoReader } | undefined;
    // The diff that Review mode last showed beside the pane, which leaving Review mode closes
    private reviewShown: vscode.Uri | undefined;

    private get mainViewColumn(): vscode.ViewColumn {
        return paneViewColumn(this.panel) ?? vscode.ViewColumn.One;
    }

    constructor(
        public panel: vscode.WebviewPanel,
        public repo: RepositoryInfo,
        public notifyDirty: () => void,
        private readonly navigate: (target: StGitNavigation["target"], selectionVersion: number, reveal?: boolean) => void,
    ) {
        this.displayLoads = new RepoDisplayLoads(
            repo,
            { run, runCommand },
            (kind, error) => {
                log(`StGit ${kind} reload failed:`, String(error));
                if (kind === "changes") {
                    this.changesLoadFailed = true;
                    this.notifyDirty();
                }
            },
            (loading) => {
                this.loading = loading;
                this.notifyDirty();
            },
        );
        this.index = new Index(this.reader);
        this.workTree = new WorkTree(this.reader, this.unknownFilesVisible, this.ignoredFilesVisible);
        this.configListener = getStGitConfig().onDidChangeConfiguration(() => this.updateConfiguration({ reload: true }));
        this.updateConfiguration({ reload: false });
        this.setupSubmoduleContext(repo);
        this.reload();
        this.monitor = new StGitStateMonitor(repo, {
            readState: (currentRepo) => readRepositoryState(currentRepo, runCommand),
            watchFiles: (currentRepo, changed) => {
                const watcher = workspace.createFileSystemWatcher(new vscode.RelativePattern(currentRepo.topLevelDir, "**/*"));
                const onChange = (uri: vscode.Uri) => changed(uri.fsPath);
                watcher.onDidChange(onChange);
                watcher.onDidCreate(onChange);
                watcher.onDidDelete(onChange);
                return watcher;
            },
            reload: () => this.reload(),
            reloadWorkTree: () => this.reloadIndexAndWorkTree(),
        });
        this.monitor.start();
    }
    private configListener: vscode.Disposable;
    dispose() {
        this.disposed = true;
        this.displayLoads.dispose();
        this.monitor.dispose();
        this.configListener.dispose();
        void this.editing?.editor.close();
        this.editing = null;
        void commands.executeCommand("setContext", "stgitEditing", false);
    }

    private get reader() {
        return this.displayLoads.currentReader;
    }

    runMutation<T>(action: () => T | Promise<T>): Promise<T> {
        return this.mutations.run(action);
    }

    runCommand<T>(name: string, action: () => T | Promise<T>): T | Promise<T> {
        return this.mutations.command(name, action);
    }

    // In the order the window shows them
    private get patches() {
        const changes = [this.index, this.workTree];
        switch (this.indexPosition) {
            case "top":
                return [...this.history, ...changes, ...this.applied, ...this.popped];
            case "bottom":
                return [...this.history, ...this.applied, ...this.popped, ...changes];
            default:
                return [...this.history, ...this.applied, ...changes, ...this.popped];
        }
    }

    selectRow({ patchId, path, emptyList }: StGitViewState["selected"], selectionVersion: number) {
        if (selectionVersion < this.selectionVersion) {
            return;
        }
        this.selectionVersion = selectionVersion;
        const patch = this.patches.find((patch) => patch.rowId === patchId);
        if (!patch || (emptyList ? !patch.isExpanded || patch.deltas.length !== 0 : path !== undefined && !patch.deltas.some((delta) => delta.path === path))) {
            this.notifyDirty();
            return;
        }
        const previous = this.selectedRow;
        const wasInFileList = previous.patchId === patchId && (previous.path !== undefined || previous.emptyList);
        if ((path !== undefined || emptyList) && !wasInFileList && patch.isExpanded) {
            // A webview selection can enter an already open list without a host navigation request.
            patch.enterFileList();
        }
        this.selectedRow = emptyList ? { patchId, emptyList } : { patchId, path };
        if (this.reviewing) {
            void this.updateReview();
            if (previous.patchId !== patchId) {
                this.notifyDirty();
            }
        }
    }

    // Moves the cursor as the web view does when a row is clicked, for the integration tests
    moveCursor(selection: StGitViewState["selected"]) {
        this.selectRow(selection, ++this.selectionVersion);
        this.navigate(selection, this.selectionVersion);
        this.notifyDirty();
    }

    get viewState(): StGitViewState {
        const reviewingChanges = this.selectedRow.patchId === this.index.rowId || this.selectedRow.patchId === this.workTree.rowId;
        return {
            branch: `${this.branchName ?? this.baseSha?.slice(0, 16) ?? "<unknown>"}${this.upstreamString}`,
            submodule: this.relativePathFromRoot,
            notice: this.stgMissing
                ? "StGit is not installed (stg binary missing)"
                : this.oldStGitVersion
                  ? `StGit ${minimumStGitVersion} or later is required (found ${this.oldStGitVersion})`
                  : !this.branchInitialized
                    ? "Initialize this branch for StGit"
                    : this.needRepair
                      ? "StGit repair needed (Ctrl+U G)"
                      : "",
            noticeCommand: this.stgMissing || this.oldStGitVersion ? "" : !this.branchInitialized ? "stgit.initializeBranch" : this.needRepair ? "stgit.repair" : "",
            selected: this.selectedRow,
            selectionVersion: this.selectionVersion,
            loading: this.running || this.loading,
            editing: this.editing && { kind: this.editing.kind },
            review: this.reviewing
                ? {
                      patchId: this.selectedRow.patchId,
                      text: this.reviewText(),
                      totals: this.reviewTotals(),
                      totalsUnavailable: reviewingChanges ? this.changesLoadFailed : this.reviewDetails?.totalsUnavailable,
                  }
                : null,
            rows: this.patches.map((patch) => ({
                id: patch.rowId,
                kind: patch.kind,
                status: patch.seriesStatus,
                title: patch.title,
                longMessage: patch.longMessage,
                untracked: patch instanceof WorkTree ? patch.unknownFilesVisible : undefined,
                ignored: patch instanceof WorkTree ? patch.ignoredFilesVisible : undefined,
                ...(patch.kind === "+" || patch.kind === "-" ? { name: patch.label } : {}),
                expanded: patch.isExpanded,
                marked: patch.marked,
                empty: patch.empty,
                highlighted: this.applied.includes(patch) && patch.deltas.some((delta) => this.highlightPaths?.has(delta.path)),
                // A collapsed row only shows how many files it has
                files: (patch.isExpanded ? patch.deltas : []).map((delta) => ({
                    path: delta.path,
                    kind: delta.kind,
                    destination: delta.destPath === undefined ? undefined : { path: delta.destPath, similarity: delta.similarity ?? 0 },
                    srcMode: delta.srcMode,
                    destMode: delta.destMode,
                    stages: delta.stages,
                    highlighted: this.highlightPaths?.has(delta.path) ?? false,
                })),
            })),
            fileCounts: Object.fromEntries(this.patches.map((patch) => [patch.rowId, patch.deltas.length])),
            view: { unknownFiles: this.unknownFilesVisible, patchNames: this.patchNamesVisible, ignoredFiles: this.ignoredFilesVisible, indexPosition: this.indexPosition },
        };
    }
    private updateConfiguration(opt: { reload: boolean }) {
        const config = getStGitConfig();
        this.unknownFilesVisible = config.showUnknownFiles;
        this.patchNamesVisible = config.showPatchNames;
        this.ignoredFilesVisible = config.showIgnoredFiles;
        this.indexPosition = config.indexPosition;
        if (opt.reload) {
            this.reload();
        }
    }

    async setupSubmoduleContext(repo: RepositoryInfo) {
        const { stack, relativePath } = await RepositoryInfo.buildParentStack(repo);
        if (this.repo !== repo) {
            return;
        }
        this.parentRepoStack = stack;
        this.relativePathFromRoot = relativePath;
        this.notifyDirty();
    }

    switchRepository(repo: RepositoryInfo, context: Awaited<ReturnType<typeof RepositoryInfo.buildParentStack>>) {
        if (this.repo.gitDir === repo.gitDir) {
            return;
        }
        if (this.editing) {
            info("Finish or cancel the commit message before switching repositories.");
            return;
        }
        this.displayLoads.switchRepository(repo);
        this.repo = repo;
        RepositoryInfo.setSelectedRepo(repo);
        this.monitor.setRepository(repo);
        this.parentRepoStack = context.stack;
        this.relativePathFromRoot = context.relativePath;
        this.history = [];
        this.applied = [];
        this.popped = [];
        this.index = new Index(this.reader);
        this.workTree = new WorkTree(this.reader, this.unknownFilesVisible, this.ignoredFilesVisible);
        this.changesLoadFailed = undefined;
        this.selectedRow = { patchId: this.index.rowId };
        this.baseSha = null;
        this.branchName = null;
        this.remoteName = null;
        this.remoteBranch = null;
        this.newUpstream = false;
        this.needRepair = false;
        this.stgMissing = false;
        this.branchInitialized = true;
        this.highlightPaths = null;
        void this.updateReview();
        this.notifyDirty();
        this.navigate({ patchId: this.index.rowId }, this.selectionVersion);
        this.reload();
    }

    reload() {
        if (this.disposed) {
            return;
        }
        void this.displayLoads.loadSeries(
            (reader) => this.readSeries(reader),
            (state) => {
                this.branchName = state.branch || null;
                if (!this.newUpstream) {
                    const slash = state.upstream.indexOf("/");
                    this.remoteName = state.upstream.slice(0, slash) || this.remoteName;
                    this.remoteBranch = state.upstream.slice(slash + 1) || null;
                }
                this.branchInitialized = state.series.ecode === 0;
                this.stgMissing = state.series.ecode < 0;
                if (this.stgMissing) {
                    this.warnAboutMissingStGit();
                }
                this.oldStGitVersion = isOlderThanMinimum(state.stgitVersion) ? state.stgitVersion : null;
                if (this.oldStGitVersion) {
                    this.warnAboutOldStGit(this.oldStGitVersion);
                }
                const shown = new Map(this.patches.map((patch) => [patch.rowId, patch]));
                for (const patch of [...state.patches, ...state.history]) {
                    patch.useCachedFiles();
                    const old = shown.get(patch.rowId);
                    if (old && old !== patch) {
                        patch.inherit(old, this.notifyDirty);
                    }
                }
                this.popped = state.patches.filter((p) => p.kind === "-");
                this.applied = state.patches.filter((p) => p.kind !== "-");
                this.baseSha = state.baseSha;
                this.history = state.history;
                this.loadedHistorySize = state.historySize;
                this.needRepair = state.needRepair;
                void this.updateReview();
                this.notifyDirty();
            },
            (state) => [...state.patches, ...state.history.slice().reverse()].flatMap((patch) => (patch.commitSha ? [patch.commitSha] : [])),
            () => {
                // The file counts of the commits that had to be read appear together, in a single redraw
                if (this.patches.filter((patch) => patch.useCachedFiles()).length) {
                    this.notifyDirty();
                }
            },
        );
        this.reloadIndexAndWorkTree();
    }

    private async readSeries(reader: RepoReader) {
        const [branch, upstream, { series, entries, gitHead, needRepair }, base, stgitVersion] = await Promise.all([
            reader.run("git", ["symbolic-ref", "--short", "HEAD"]),
            reader.run("git", ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"], { inhibitLogging: true }),
            reader.readPatchSeries(),
            reader.run("stg", stg.baseCommit()),
            getStGitVersion(),
        ]);
        const messagesBySha = new Map<string, string>();
        if (entries.length) {
            const output = await reader.run("git", ["show", "-s", "--format=%H%x00%B%x00", ...entries.map((entry) => entry.sha)]);
            const fields = output.split("\0");
            for (let i = 0; i + 1 < fields.length; i += 2) {
                messagesBySha.set(fields[i].trim(), fields[i + 1]);
            }
        }
        const patches = entries.map((entry) => StGitPatch.fromSeries(entry, messagesBySha.get(entry.sha) ?? "", reader));
        // Rows that are expanded are published with their files; the files of other rows are read when they are needed
        const shown = new Map(this.patches.map((patch) => [patch.rowId, patch]));
        await Promise.all(patches.filter((patch) => this.highlightPaths || shown.get(patch.rowId)?.isExpanded).map((patch) => patch.fetchDetails()));
        const baseSha = base || gitHead;
        const historySize = this.historySize;
        const history = baseSha === this.baseSha && historySize === this.loadedHistorySize ? this.history : await History.fromRev(reader, baseSha, historySize);
        return {
            branch,
            upstream,
            series,
            patches,
            baseSha,
            history,
            historySize,
            needRepair,
            stgitVersion: stgitVersion ?? "",
        };
    }

    reloadIndexAndWorkTree() {
        if (this.disposed) {
            return;
        }
        void this.displayLoads.loadChanges(
            async (reader) => {
                const index = new Index(reader);
                const workTree = new WorkTree(reader, this.unknownFilesVisible, this.ignoredFilesVisible);
                await Promise.all([index.fetchDetails(), workTree.fetchDetails()]);
                return { index, workTree };
            },
            (state) => {
                state.index.inherit(this.index, this.notifyDirty);
                state.workTree.inherit(this.workTree, this.notifyDirty);
                this.index = state.index;
                this.workTree = state.workTree;
                this.changesLoadFailed = undefined;
                void this.updateReview(true);
                this.notifyDirty();
            },
        );
    }

    warnAboutMissingStGit() {
        if (!this.warnedAboutMissingStgBinary) {
            this.warnedAboutMissingStgBinary = true;
            window.showErrorMessage("StGit binary (stg) not found");
        }
    }
    warnAboutOldStGit(version: string) {
        if (!this.warnedAboutOldStGit) {
            this.warnedAboutOldStGit = true;
            void window.showErrorMessage(`StGit ${minimumStGitVersion} or later is required, but StGit ${version} is installed`);
        }
    }
    async refresh(patch?: string) {
        if (this.index.deltas.length) {
            this.index.setChanges([], { addedLines: 0, deletedLines: 0 });
            this.notifyDirty();
            await run("stg", stg.refresh({ index: true, patch }));
        } else {
            this.workTree.setChanges([], { addedLines: 0, deletedLines: 0 });
            this.notifyDirty();
            await run("stg", stg.refresh({ patch }));
        }
        this.reload();
    }
    async refreshSpecific() {
        const marked = this.applied.filter((x) => x.marked);
        const popped = this.popped.filter((x) => x.marked);
        if (popped.length) {
            info("Cannot refresh popped patches.");
            return;
        }
        const p = this.curPatch;
        if (!marked.length && p && this.applied.includes(p)) {
            marked.push(p);
        }
        if (marked.length !== 1) {
            info("More than one patch is selected.");
            return;
        }
        await this.refresh(marked[0].label);
    }
    async repair() {
        await run("stg", stg.repair());
        this.reload();
    }
    async initializeBranch() {
        await run("stg", stg.init());
        this.reload();
    }
    async gotoPatch() {
        const p = this.curPatch;
        if (p?.label) {
            await runAndReportErrors("stg", stg.goto(p.label));
        } else if (p?.kind === "H") {
            await runAndReportErrors("stg", stg.popAll());
        } else {
            return;
        }
        this.reload();
    }
    async pushOrPopPatches() {
        const applied = this.applied.filter((p) => p.marked);
        const popped = this.popped.filter((p) => p.marked);
        const p = this.curPatch;
        if (!applied.length && !popped.length && p) {
            if (this.applied.includes(p)) {
                applied.push(p);
            } else if (this.popped.includes(p)) {
                popped.push(p);
            }
        }
        if (!applied.length && !popped.length) {
            return;
        }
        if (applied.length && popped.length) {
            info("Both pushed and popped patches selected.");
            return;
        }
        if (popped.length) {
            const patches = popped.map((p) => p.label);
            await runAndReportErrors("stg", stg.pushPatches(patches));
        } else if (applied.length) {
            const patches = applied.map((p) => p.label);
            await runAndReportErrors("stg", stg.popPatches(patches));
        }
        this.reload();
    }
    async movePatchesTo() {
        const p = this.curPatch;
        const patches = this.patches.filter((p) => p.marked).map((p) => p.label);
        if (!p || !patches.length) {
            return;
        }
        if (this.popped.includes(p)) {
            info("Cannot move patches below unapplied patches.");
            return;
        }
        if ([this.index, this.workTree].includes(p)) {
            await runAndReportErrors("stg", stg.float(patches));
        } else if (this.applied.includes(p)) {
            await runAndReportErrors("stg", stg.sink(p.label, patches));
        }
        this.reload();
    }
    private async openCommentEditor(body: string, kind: "create" | "edit" | "squash", editPatch: Patch | null = null, squashed: string[] = []) {
        if (this.editing && !(await this.confirmDiscardComment())) {
            return;
        }
        await this.editing?.editor.close();
        const onClose = (saved: string) => void this.runMutation(() => this.messageEditorClosed(editor, saved));
        const editor = new MessageEditor(body, this.panel, onClose, templateMessageLine(body));
        this.editing = { kind, initialBody: body, patch: editPatch, squashed, editor };
        this.reviewing = false;
        void this.updateReview();
        void commands.executeCommand("setContext", "stgitEditing", true);
        this.notifyDirty();
        await editor.open();
    }
    async showCommitMessage() {
        await this.editing?.editor.open();
    }
    // Closing the message editor works like closing the editor of `stg new`: a message that was saved commits, anything else cancels
    private async messageEditorClosed(editor: MessageEditor, saved: string) {
        const editing = this.editing;
        if (editing?.editor !== editor) {
            return;
        }
        const normalize = (text: string) => text.replace(/\r\n/g, "\n");
        if (normalize(saved) !== normalize(editing.initialBody)) {
            await this.submitComment(saved);
        } else {
            await this.closeCommentEditor();
        }
    }

    // The message is written in the template that `stg new` and `stg edit` open in an editor, with the patch name,
    // author and date above it, which can be changed too, and help below it
    async createPatch() {
        const template = await runAndReportErrors("stg", stg.newTemplate(), { trim: false });
        if (template.ecode === 0) {
            await this.openCommentEditor(template.stdout, "create");
        }
    }
    async editCommitMessage() {
        const p = this.curPatch;
        if (!p || !["+", "-"].includes(p.kind)) {
            return;
        }
        const template = await runAndReportErrors("stg", stg.editTemplate(p.label), { trim: false });
        if (template.ecode === 0) {
            await this.openCommentEditor(template.stdout, "edit", p);
        }
    }
    async copyCommitSha() {
        const sha = this.curPatch?.commitSha;
        if (!sha) {
            return;
        }
        await vscode.env.clipboard.writeText(sha);
        showStatusMessage(`Copied commit SHA ${sha}`);
    }
    // Takes the message from the message editor unless given one. The editor always closes: should StGit fail, the
    // error offers to bring the message back.
    async submitComment(body?: string) {
        const editing = this.editing;
        if (!editing) {
            return;
        }
        const msg = body ?? editing.editor.text;
        await this.closeCommentEditor();
        if (editing.kind !== "edit" && !templateMessage(msg)) {
            // As in the editor of `stg new`. Given the message with --file, StGit would make a patch without one.
            showStatusMessage(editing.kind === "create" ? "Empty commit message: no patch created" : "Empty commit message: nothing squashed");
            return;
        }
        const result =
            editing.kind === "create"
                ? await runCommand("stg", stg.newFromTemplate(), { stdin: msg })
                : editing.kind === "squash"
                  ? await runCommand("stg", stg.squashFromTemplate(editing.squashed, { name: templatePatchName(msg) }), { stdin: msg })
                  : await runCommand("stg", stg.editFromTemplate(editing.patch?.label ?? ""), { stdin: msg });
        if (result.ecode !== 0) {
            log(result.stderr);
            const action = editing.kind === "create" ? "create the patch" : editing.kind === "squash" ? "squash the patches" : `update ${editing.patch?.label}`;
            const error = result.stderr.split("\n")[0] || `exit code ${result.ecode}`;
            // Not awaited: the notification may stay open long after this mutation should have finished
            void window.showErrorMessage(`StGit could not ${action}: ${error}`, "Edit Message Again").then((choice) => {
                if (choice) {
                    void this.runCommand("createPatch", () => this.openCommentEditor(msg, editing.kind, editing.patch, editing.squashed));
                }
            });
            this.reload();
        } else if (editing.kind === "create") {
            // Takes the staged changes, or else all changes in the work tree, into the new patch
            await this.refresh();
        } else if (editing.kind === "squash") {
            this.patches.filter((p) => editing.squashed.includes(p.label)).forEach((p) => p.setMarked(false));
            this.reload();
        } else {
            this.reload();
        }
    }
    focusWindow() {
        if (!this.disposed) {
            this.panel.reveal();
        }
    }
    async closeAllDiffEditors() {
        const editors = window.visibleTextEditors.filter((e) => e.document.uri.scheme === "stgit-diff");
        for (const e of editors) {
            // workaround for missing 'closeEditor' API:
            const opts: vscode.TextDocumentShowOptions = {
                viewColumn: e.viewColumn,
                preview: true,
                preserveFocus: false,
            };
            await vscode.window.showTextDocument(e.document.uri, opts);
            await commands.executeCommand("workbench.action.closeActiveEditor");
        }
    }
    private async closeCommentEditor() {
        const editor = this.editing?.editor;
        this.editing = null;
        void commands.executeCommand("setContext", "stgitEditing", false);
        this.notifyDirty();
        await editor?.close();
        await this.closeAllDiffEditors();
        this.focusWindow();
    }
    private async confirmDiscardComment(): Promise<boolean> {
        const normalize = (text: string) => text.replace(/\r\n/g, "\n");
        if (!this.editing || normalize(this.editing.editor.text) === normalize(this.editing.initialBody)) {
            return true;
        }
        const choice = await window.showWarningMessage("Close the commit message editor? Unsaved changes may be lost.", { modal: true }, "Discard and Close");
        return choice === "Discard and Close";
    }
    async cancel() {
        if (this.editing?.kind === "create" && !this.editing.editor.text) {
            await this.closeCommentEditor();
            return;
        }
        if (!(await this.confirmDiscardComment())) {
            return;
        }
        await this.closeCommentEditor();
    }
    // Squashes the marked patches into one. Its message starts as the messages of the patches that stay checked in a
    // list, in the message editor, where the name and author of the squashed patch can be changed too.
    async squashPatches() {
        const patches = this.patches.filter((p) => p.marked);
        if (patches.length <= 1) {
            return;
        }
        const labels = patches.map((p) => p.label);
        const items = await Promise.all(
            patches.map(async (p) => ({ label: `${p.title}${p.longMessage ? " […]" : ""}`, description: p.label, picked: true, message: (await p.getCommitMessage()) ?? p.title })),
        );
        const chosen = await window.showQuickPick(items, { canPickMany: true, placeHolder: "The messages for the squashed patch: uncheck those to leave out" });
        if (!chosen) {
            return;
        }
        const template = await runAndReportErrors("stg", stg.squashTemplate(labels), { trim: false });
        if (template.ecode === 0) {
            const messages = items.filter((item) => chosen.includes(item)).map((item) => item.message);
            await this.openCommentEditor(squashTemplate(template.stdout, messages), "squash", null, labels);
        }
    }
    async deletePatches() {
        const patch = this.curPatch;
        const patches = this.patches.filter((p) => p.marked).map((p) => p.label);
        if (patches.length) {
            await run("stg", stg.deletePatches(patches));
            this.reload();
        } else if (patch?.kind === "-" || patch?.kind === "+") {
            await run("stg", stg.deletePatches([patch.label]));
            this.reload();
        }
    }
    private highlightPaths: Set<string> | null = null;
    async highlightFile() {
        const patch = this.curPatch;
        const delta = this.curChange;
        const work = this.applied.map((p) => p.fetchDetails());
        await Promise.all(work);
        if (delta) {
            this.highlightPaths = new Set([delta.path]);
        } else if (patch) {
            this.highlightPaths = new Set(patch.deltas.map((x) => x.path));
        } else {
            this.highlightPaths = null;
        }
        this.notifyDirty();
    }
    cancelHighlighting() {
        this.highlightPaths = null;
        this.notifyDirty();
    }
    async openDiffEditor() {
        const delta = this.curChange;
        if (delta) {
            const s = `stgit-blob:///${delta.path}`;
            const srcUri = vscode.Uri.parse(`${s}#${delta.srcSha}`);
            let dstUri = vscode.Uri.parse(`${s}#${delta.destSha}`);
            const opts: vscode.TextDocumentShowOptions = {
                viewColumn: await this.diffViewColumn(),
                //preserveFocus: true,
                preview: true,
            };
            if (this.workTree.deltas.includes(delta)) {
                dstUri = this.repo.getPathUri(delta.destPath ?? delta.path);
            }
            await vscode.commands.executeCommand("vscode.diff", srcUri, dstUri, `Diff ${delta.path}`, opts);
        }
    }
    // A read-only copy of the file at the cursor as the patch, history commit or index has it. The work tree's is the
    // file itself.
    async openFileInPatch() {
        const patch = this.curPatch;
        const delta = this.curChange;
        if (!patch || !delta || delta.isSubmodule) {
            return;
        }
        if (patch.kind === "W") {
            await this.toggleExpand();
            return;
        }
        if (delta.deleted) {
            info(`${delta.path} is deleted there`);
            return;
        }
        const uri = vscode.Uri.from({ scheme: "stgit-blob", path: `/${delta.newPath}`, fragment: delta.destSha });
        await window.showTextDocument(await workspace.openTextDocument(uri), { viewColumn: await this.diffViewColumn(), preview: true });
    }
    private async selectMergeDiffMode(delta: Delta): Promise<string | null> {
        if (!delta.conflict) {
            return "";
        }
        const modes = [
            { desc: "1 - Incoming Changes (base -> theirs)", mode: "13" },
            { desc: "2 - Local Changes (base -> ours)", mode: "12" },
            { desc: "3 - Our (ours -> work tree)", mode: "2" },
            { desc: "4 - Theirs (theirs -> work tree)", mode: "3" },
        ];
        const labels = modes.map((s) => s.desc);
        const s = await window.showQuickPick(labels, {
            placeHolder: "Select diff type",
        });
        if (!s) {
            return null;
        }
        const mode = modes[labels.indexOf(s)].mode;
        return `,diffmode=${mode}`;
    }
    private diffUri(patch: Patch, delta: Delta | null, mergeMode = ""): vscode.Uri {
        const sha = patch.commitSha;
        const dest = delta?.destPath ? `,dest=${delta.destPath}` : "";
        let spec: string;
        if (sha) {
            const label = `diff-${sha.slice(0, 5)}`;
            spec = delta ? `${label}-${delta.path}#sha=${sha},file=${delta.path}${dest}` : `${label}#sha=${sha}`;
        } else if (patch.kind === "I") {
            spec = delta ? `diff-index-${delta.path}#index,file=${delta.path}${dest}${mergeMode}` : "diff-index#index";
        } else if (patch.kind === "W") {
            spec = delta ? `diff-${delta.path}#file=${delta.path}` : "diff-work-tree";
        } else {
            throw new Error(`Missing commit SHA for ${patch.rowId}`);
        }
        return vscode.Uri.parse(`stgit-diff:///${spec}`);
    }
    async showDiffWithOpts(opts: { preserveFocus: boolean }) {
        const patch = this.curPatch;
        if (!patch) {
            return;
        }
        const delta = this.curChange;
        const sha = patch.commitSha;
        const mergeMode = patch.kind === "I" && delta ? await this.selectMergeDiffMode(delta) : "";
        if (mergeMode === null) {
            return;
        }
        const uri = this.diffUri(patch, delta, mergeMode);
        if (!sha) {
            refreshDiff(uri);
        }
        await openAndShowDiffDocument(uri, {
            viewColumn: await this.diffViewColumn(),
            preserveFocus: opts.preserveFocus,
        });
    }
    showDiff() {
        return this.showDiffWithOpts({ preserveFocus: true });
    }
    // One diff of the changes of a range of patches and commits: from the marked patch, or the one at the cursor, to one
    // picked from a list, which starts with the one at the cursor
    async showDiffRange() {
        const line = [...this.history, ...this.applied];
        const marked = this.patches.filter((p) => p.marked);
        if (marked.length > 1) {
            info("Mark only the patch to start the range from, or none to start from the one at the cursor.");
            return;
        }
        const start = marked[0] ?? this.curPatch;
        if (!start || !line.includes(start)) {
            info("A range can only have applied patches and history commits in it.");
            return;
        }
        const cursor = this.curPatch && this.curPatch !== start && line.includes(this.curPatch) ? this.curPatch : undefined;
        const others = line.filter((p) => p !== start && p !== cursor);
        const items = [...(cursor ? [cursor] : []), ...others].map((p) => ({
            label: p.title,
            description: [p.kind === "H" ? "" : p.label, p === cursor ? "at the cursor" : ""].filter((part) => part).join(", "),
            patch: p,
        }));
        if (!items.length) {
            info("There is no other patch or commit for the range to end at.");
            return;
        }
        const picked = await window.showQuickPick(items, { placeHolder: `The other end of the range from ${start.title}`, matchOnDescription: true });
        if (!picked) {
            return;
        }
        const [first, last] = [start, picked.patch].sort((a, b) => line.indexOf(a) - line.indexOf(b)).map((p) => p.commitSha!);
        const uri = vscode.Uri.parse(`stgit-diff:///diff-${first.slice(0, 5)}..${last.slice(0, 5)}#from=${first},to=${last}`);
        await openAndShowDiffDocument(uri, { viewColumn: await this.diffViewColumn(), preserveFocus: true });
    }
    openDiff() {
        return this.showDiffWithOpts({ preserveFocus: false });
    }
    async toggleReviewMode() {
        if (this.editing) {
            info("Finish or cancel the commit message before entering Review mode.");
            return;
        }
        this.reviewing = !this.reviewing;
        const shown = this.reviewShown;
        const updating = this.updateReview();
        this.notifyDirty();
        await updating;
        if (!this.reviewing && shown) {
            const tabs = window.tabGroups.all.flatMap((group) => group.tabs);
            const diffs = tabs.filter((tab) => tab.input instanceof vscode.TabInputText && tab.input.uri.toString() === shown.toString());
            await window.tabGroups.close(diffs, true);
        }
    }
    private reviewText(): string {
        const patch = this.curPatch;
        if (patch?.kind === "I" || patch?.kind === "W") {
            return `No commit message for ${patch.kind === "I" ? "staged" : "unstaged"} changes.`;
        }
        const details = this.reviewDetails;
        return details && details.sha === patch?.commitSha ? details.text : "Loading commit details...";
    }
    private reviewTotals(): StGitChangeTotals | undefined {
        const patch = this.curPatch;
        if (patch?.kind === "I" || patch?.kind === "W") {
            return patch.lineCounts && { files: patch.deltas.length, ...patch.lineCounts };
        }
        const details = this.reviewDetails;
        return details && details.sha === patch?.commitSha ? details.totals : undefined;
    }
    private async loadReviewDetails(patch: Patch | null) {
        const sha = patch?.commitSha;
        if (!patch || !sha) {
            this.reviewDetails = undefined;
            return;
        }
        const reader = this.reader;
        if (this.reviewDetails?.sha === sha && this.reviewDetails.reader === reader) {
            return;
        }
        const details: NonNullable<typeof this.reviewDetails> = { sha, reader, text: "Loading commit details..." };
        this.reviewDetails = details;
        const isCurrent = () => !this.disposed && this.reviewDetails === details;
        void reader.readCommitTotals(sha).then(
            (totals) => {
                details.totals = totals;
                if (isCurrent()) {
                    this.notifyDirty();
                }
            },
            (error) => {
                log(`StGit could not load review totals for ${sha}:`, String(error));
                details.totalsUnavailable = true;
                if (isCurrent()) {
                    this.notifyDirty();
                }
            },
        );
        void patch.fetchDetails().then(
            () => {
                if (isCurrent()) {
                    // A reload may have replaced the selected row while its files were being read.
                    this.curPatch?.useCachedFiles();
                    this.notifyDirty();
                }
            },
            (error) => log(`StGit could not load review files for ${sha}:`, String(error)),
        );
        try {
            const result = await reader.runCommand("git", ["show", "-s", "--format=fuller", "--no-color", "--no-notes", sha], { trim: false });
            if (result.ecode !== 0) {
                throw new Error(result.stderr || `git show failed with exit code ${result.ecode}`);
            }
            details.text = result.stdout;
        } catch (error) {
            log("StGit could not load commit details:", String(error));
            details.text = "Could not load commit details. See the StGit output for more information.";
        }
        if (isCurrent()) {
            this.notifyDirty();
        }
    }
    async updateReview(refreshChanges = false) {
        const patch = this.reviewing ? this.curPatch : null;
        const sha = patch?.commitSha ?? null;
        if (!this.reviewing) {
            this.reviewShown = undefined;
        }
        void this.loadReviewDetails(patch);
        if (!patch || !this.panel.active) {
            this.reviewPreview = undefined;
            return;
        }
        const path = this.selectedRow.path;
        const delta = patch.deltas.find((change) => change.path === path) ?? null;
        if (path !== undefined && !delta) {
            this.reviewPreview = undefined;
            return;
        }
        // Preview conflicts without opening the quick pick used by the manual diff command.
        const uri = this.diffUri(patch, delta, delta?.conflict ? ",diffmode=2" : "");
        const preview = { uri: uri.toString(), reader: this.reader };
        if (this.reviewPreview?.uri === preview.uri && this.reviewPreview.reader === preview.reader) {
            if (refreshChanges && !sha) {
                refreshDiff(uri);
            }
            return;
        }
        this.reviewPreview = preview;
        const isCurrent = () => !this.disposed && this.reviewPreview === preview && this.panel.active;
        try {
            if (!sha) {
                refreshDiff(uri);
            }
            const document = await openDiffDocument(uri);
            if (!isCurrent()) {
                return;
            }
            const viewColumn = await this.diffViewColumn();
            if (isCurrent()) {
                await window.showTextDocument(document, { viewColumn, preview: true, preserveFocus: true });
                this.reviewShown = uri;
            }
        } catch (error) {
            if (!this.disposed && this.reviewPreview === preview) {
                this.reviewPreview = undefined;
                void window.showErrorMessage(`StGit could not open the review diff: ${error}`);
            }
        }
    }
    async help() {
        await vscode.commands.executeCommand("workbench.action.quickOpen", ">StGit: ");
    }
    async newPatch() {
        await run("stg", stg.newPatch("New patch"));
        this.reload();
    }
    async createBranch() {
        const branch = await window.showInputBox({
            prompt: `Enter branch name`,
        });
        if (!branch) {
            return;
        }
        await runAndReportErrors("stg", stg.createBranch(branch));
        this.newUpstream = false;
        this.reload();
    }
    // Uncommitted changes come along to the other branch. Git refuses to switch if they would be overwritten.
    async switchBranch() {
        const create = "$(plus) Create new branch";
        const branches = await run("git", ["branch"]).then<string[]>((s) => {
            return s.split("\n").map((s) => s.replace(/^[*+]/, "").trim());
        });
        const branch = await window.showQuickPick([create, ...branches], {
            placeHolder: "Select branch to checkout",
        });
        if (!branch) {
            return;
        } else if (branch.includes("Create new branch")) {
            await this.createBranch();
        } else if (branch) {
            // In English, to tell a refusal over uncommitted changes from other errors
            const result = await runCommand("git", ["switch", branch], { env: { LC_ALL: "C" } });
            if (result.ecode !== 0 && result.stderr.includes("would be overwritten by checkout")) {
                const question = `Your uncommitted changes clash with ${branch}. Switch and merge them into it?`;
                const detail = "Where they conflict, the files are left with conflicts to resolve.";
                if ((await window.showWarningMessage(question, { modal: true, detail }, "Switch and Merge")) === "Switch and Merge") {
                    await runAndReportErrors("git", ["switch", "--merge", branch]);
                }
            } else if (result.ecode !== 0) {
                info(errorLine(result.stderr));
                log(result.stderr);
            }
            this.newUpstream = false;
            this.reload();
        }
    }
    private async allBranches() {
        const local = (await run("git", ["branch"])).split("\n");
        const remote = (await run("git", ["branch", "-r"])).split("\n");
        return [...local, ...remote].map((s) => s.replace("*", "").trim()).filter((x) => x);
    }
    async rebase() {
        const base = await window.showQuickPick(this.allBranches(), {
            placeHolder: "Select upstream branch for rebase",
        });
        if (base) {
            const result = await runAndReportErrors("stg", stg.rebase(base));
            this.reload();
            if (result.ecode === 0) {
                showStatusMessage(`Rebased series on top of '${base}'`);
            }
        }
    }

    async selectRemote() {
        const remotes = (await run("git", ["remote"])).split("\n");
        const remote = await window.showQuickPick(remotes, {
            placeHolder: "Select remote",
        });
        if (remote) {
            this.remoteName = remote.trim();
            this.remoteBranch = null;
            this.reload();
        }
    }

    async selectUpstreamBranch() {
        const clear = "$(close) Clear upstream setting";
        const remotes = (await run("git", ["remote"])).split("\n").map((r) => `$(plus) ${r.trim()}: New upstream branch`);
        const branches = (await run("git", ["branch", "-r"]))
            .split("\n")
            .map((b) => b.trim())
            .filter((b) => !b.includes(" "));
        const upstream = await window.showQuickPick([clear, ...remotes, ...branches], { placeHolder: "Select upstream branch" });
        if (!upstream) {
            return;
        } else if (upstream.includes("Clear upstream")) {
            this.remoteBranch = null;
            await run("git", ["branch", "--unset-upstream"]);
        } else if (upstream.includes("$")) {
            const n = upstream.search(":");
            const s = upstream.search(" ");
            const remote = upstream.slice(s + 1, n);
            const branch = await window.showInputBox({
                prompt: `${remote} branch name`,
            });
            if (!branch) {
                return;
            }
            this.remoteName = remote;
            this.remoteBranch = branch;
            this.newUpstream = true;
        } else {
            const n = upstream.search("/");
            const remote = upstream.slice(0, n);
            const branch = upstream.slice(n + 1);
            if (!remote || !branch) {
                return;
            }
            this.remoteName = remote;
            this.remoteBranch = branch;
            this.newUpstream = false;
            await runAndReportErrors("git", ["branch", "--set-upstream-to", `${this.remoteName}/${this.remoteBranch}`]);
        }
        this.reload();
    }

    async gitFetch() {
        if (!this.remoteName) {
            await this.selectRemote();
        }
        if (this.remoteName) {
            const result = await runAndReportErrors("git", ["fetch", this.remoteName]);
            if (result.ecode === 0) {
                log(`git fetch ${this.remoteName}: success`);
            }
        }
        showStatusMessage(`Fetched '${this.remoteName}'`);
    }

    async gitPush(kind: "force" | "fast-forward") {
        if (!this.remoteBranch) {
            await this.selectUpstreamBranch();
        }
        if (!this.remoteBranch || !this.remoteName) {
            return;
        }
        const forcePlus = kind === "force" ? "+" : "";
        const spec = `${forcePlus}HEAD:${this.remoteBranch}`;

        const pushStr = kind == "force" ? "Force-push" : "Push";
        const confirmationMsg = `${pushStr} ${spec} to ${this.remoteName}?`;
        if (!(await getUserConfirmation(confirmationMsg))) {
            return;
        }

        const result = await runAndReportErrors("git", ["push", this.remoteName, spec], { errorMsg: "push failed" });
        if (result.ecode !== 0) {
            return;
        }
        log(`git push ${this.remoteName} ${spec}: success`);
        if (result.stderr.includes("Create a pull request")) {
            const link = result.stderr.split("\n").filter((s) => s.startsWith("remote:") && s.includes("https:"))[0];
            const s = `Create a GitHub pull request for ${this.remoteBranch}?`;
            if (await getUserConfirmation(s)) {
                const n = link.search("https://");
                const url = link.slice(n);
                vscode.env.openExternal(vscode.Uri.parse(url.trim()));
            }
        }
        showStatusMessage(`Pushed '${this.remoteName}/${this.remoteBranch}'`);
    }

    markPatch() {
        if (this.curPatch?.setMarked(true)) {
            this.notifyDirty();
        }
        this.moveCursorToNextPatch();
    }
    unmarkPatch() {
        if (this.curPatch?.setMarked(false)) {
            this.notifyDirty();
        }
        this.moveCursorToNextPatch();
    }
    async setPatchExpanded(patchId: string, expanded: boolean) {
        const patch = this.patches.find((patch) => patch.rowId === patchId);
        if (!patch) {
            this.notifyDirty();
        } else if (patch.isExpanded !== expanded) {
            try {
                await patch.toggleExpanded();
            } finally {
                this.notifyDirty();
            }
        }
    }
    async navigateFiles(patchId: string, motion: StGitFileMotion, selectionVersion: number) {
        if (selectionVersion < this.selectionVersion || this.selectedRow.patchId !== patchId) {
            return;
        }
        this.selectionVersion = selectionVersion;
        const rows = this.patches;
        const index = rows.findIndex((patch) => patch.rowId === patchId);
        const step = motion === "next" ? 1 : motion === "previous" ? -1 : 0;
        let destination = index === -1 ? undefined : rows[index + step];
        if (!destination) {
            return;
        }
        const repo = this.repo;
        const destinationId = destination.rowId;
        if (motion !== "leave") {
            for (;;) {
                await destination.fetchDetails();
                if (this.disposed || repo !== this.repo || selectionVersion !== this.selectionVersion || this.selectedRow.patchId !== patchId) {
                    return;
                }
                // A concurrent refresh may have replaced the row while its files were being read.
                const shown = this.patches.find((patch) => patch.rowId === destinationId);
                if (!shown) {
                    return;
                }
                if (shown === destination) {
                    break;
                }
                destination = shown;
            }
            destination.enterFileList();
        }
        if (motion !== "enter") {
            this.curPatch?.leaveFileList();
        }
        const file = motion === "previous" ? destination.deltas.at(-1) : destination.deltas[0];
        this.selectedRow = motion === "leave" ? { patchId: destinationId } : file ? { patchId: destinationId, path: file.path } : { patchId: destinationId, emptyList: true };
        void this.updateReview();
        this.navigate(this.selectedRow, selectionVersion, true);
        this.notifyDirty();
    }
    async toggleExpand() {
        const patch = this.curPatch;
        const delta = this.curChange;
        if (delta) {
            // Check if the delta is a submodule - if so, navigate into it
            if (delta.isSubmodule) {
                await this.runMutation(() => this.navigateToSubmodule(delta.path));
                return;
            }
            const uri = this.repo.getPathUri(delta.newPath);
            if (!uri) {
                return;
            }
            if (delta.newPath.endsWith("/")) {
                // A folder of ignored files, which can't be opened as a document
                await commands.executeCommand("revealInExplorer", uri);
                return;
            }
            const doc = await workspace.openTextDocument(uri);
            if (doc) {
                await window.showTextDocument(doc, {
                    viewColumn: await this.diffViewColumn(),
                });
            }
        } else if (patch) {
            await this.setPatchExpanded(patch.rowId, !patch.isExpanded);
        }
    }
    async navigateToSubmodule(submodulePath: string) {
        // Construct the full path to the submodule
        const fullPath = this.repo.getPathUri(submodulePath).fsPath;

        // Create a new RepositoryInfo for the submodule
        const submoduleRepo = await RepositoryInfo.createForPath(fullPath);
        if (!submoduleRepo) {
            info(`Failed to open submodule at ${submodulePath}`);
            return;
        }

        const context = await RepositoryInfo.buildParentStack(submoduleRepo);
        this.switchRepository(submoduleRepo, context);
    }
    async navigateToParent() {
        if (this.parentRepoStack.length === 0) {
            info("Already at root repository");
            return;
        }

        const parent = this.parentRepoStack.at(-1)!;
        const context = await RepositoryInfo.buildParentStack(parent.repo);
        this.switchRepository(parent.repo, context);
        this.navigate({ path: parent.submodulePath }, this.selectionVersion);
    }
    async resolveConflict() {
        const change = this.curChange;
        if (change) {
            if (change.conflict) {
                await run("git", ["add", change.path]);
                this.reload();
            } else {
                info("No conflict to resolve");
            }
        }
    }
    async toggleChanges() {
        // Move changes between index and work tree
        const patch = this.curPatch;
        const change = this.curChange;
        const selectionVersion = this.selectionVersion;
        if (change?.conflict) {
            info("Conflicts must be marked as resolved (shift-R).");
            return;
        }
        if (patch?.kind === "W") {
            if (change) {
                if (change.deleted) {
                    await run("git", ["rm", "--", change.path]);
                } else {
                    // An ignored file is only added when forced
                    await run("git", ["add", ...(change.kind === "I" ? ["--force"] : []), "--", change.path, ...(change.destPath ? [change.destPath] : [])]);
                }
                this.navigate({ patchId: patch.rowId, path: patch.deltas[patch.deltas.indexOf(change) + 1]?.path }, selectionVersion);
            } else {
                await run("git", ["add", "-u"]);
            }
            this.reloadIndexAndWorkTree();
        } else if (patch?.kind == "I") {
            if (change) {
                await run("git", ["restore", "-S", "--", change.path, ...(change.destPath ? [change.destPath] : [])]);
                const index = patch.deltas.indexOf(change);
                this.navigate({ patchId: patch.rowId, path: patch.deltas[index > 0 ? index - 1 : 1]?.path }, selectionVersion);
            } else {
                await run("git", ["reset", "HEAD"]);
            }
            this.reloadIndexAndWorkTree();
        } else if (patch && patch === this.applied.at(-1)) {
            if (change) {
                await uncommitFiles([change.path, ...(change.destPath ? [change.destPath] : [])]);
            } else {
                await uncommitFiles();
            }
            this.reload();
        }
    }
    async revertChanges() {
        const patch = this.curPatch;
        const change = this.curChange;
        if (patch?.kind === "I") {
            const files = change ? [change.path] : patch.deltas.map((d) => d.path);
            if (!files.length) {
                return;
            }
            // Restoring the work tree as well would throw away the edits that were never staged
            const edited = (await run("git", ["diff", "--name-only", "-z", "--", ...files])).split("\0").filter((file) => file);
            if (edited.length) {
                const which = edited.length === 1 ? edited[0] : `${edited.length} of the files`;
                info(`Nothing was reverted: ${which} also ${edited.length === 1 ? "has" : "have"} unstaged changes. Revert or stage those first.`);
                return;
            }
            const question = !change
                ? `Revert all staged changes, to ${files.length === 1 ? "1 file" : `${files.length} files`}?`
                : change.kind === "A"
                  ? `Revert the staged changes to ${change.path}? It is a new file, so it will be deleted.`
                  : `Revert the staged changes to ${change.path}?`;
            if (!(await confirmRevert(question))) {
                return;
            }
            await run("git", ["restore", "-WS", "--", ...files]);
        } else if (patch?.kind === "W") {
            if (change?.kind === "O" || change?.kind === "I") {
                // Git has no copy of an untracked file, but the trash does
                const uri = this.repo.getPathUri(change.path);
                const answer = await window.showWarningMessage(`Move ${change.path} to the trash?`, { modal: true, detail: "Git doesn't track it." }, "Move to Trash");
                if (answer !== "Move to Trash") {
                    return;
                }
                try {
                    await workspace.fs.delete(uri, { recursive: true, useTrash: true });
                } catch {
                    // Not every system has a trash, such as WSL without a desktop
                    const question = `${change.path} could not be moved to the trash. Delete it for good?`;
                    if ((await window.showWarningMessage(question, { modal: true, detail: "This can't be undone." }, "Delete")) === "Delete") {
                        await workspace.fs.delete(uri, { recursive: true, useTrash: false }).then(undefined, (error) => {
                            void window.showErrorMessage(`StGit could not delete ${change.path}: ${error}`);
                        });
                    }
                }
            } else if (change) {
                if (change.conflict) {
                    if (!(await confirmRevert(`Merge ${change.path} again? Your changes to its conflicts will be lost.`))) {
                        return;
                    }
                    // Redo index merge
                    await run("git", ["checkout", "-m", change.path]);
                } else {
                    if (!(await confirmRevert(`Revert the changes to ${change.path}?`))) {
                        return;
                    }
                    await run("git", ["restore", "--", change.path]);
                }
            } else {
                // Untracked and ignored files are left alone, as `git restore` would refuse them all
                const files = patch.deltas.filter((d) => d.kind !== "O" && d.kind !== "I").map((d) => d.path);
                if (!files.length || !(await confirmRevert(`Revert all changes in the work tree, to ${files.length === 1 ? "1 file" : `${files.length} files`}?`))) {
                    return;
                }
                await run("git", ["restore", "--", ...files]);
            }
        }
        this.reloadIndexAndWorkTree();
    }
    async undo() {
        await runAndReportErrors("stg", stg.undo());
        this.reload();
    }
    async hardUndo() {
        const msg = "Perform a hard undo?" + " Files not checked in could potentially be overwritten.";
        if (!(await getUserConfirmation(msg))) {
            return;
        }
        await runAndReportErrors("stg", stg.hardUndo());
        this.reload();
    }
    async redo() {
        await runAndReportErrors("stg", stg.redo());
        this.reload();
    }
    async popCurrentPatch() {
        await runAndReportErrors("stg", stg.pop());
        this.reload();
    }
    async pushNextPatch() {
        await runAndReportErrors("stg", stg.push());
        this.reload();
    }
    // Pushes or pops as many patches as picked from a list, in which typing a number picks that many
    async pushOrPopCount(push: boolean) {
        // The patches that would be pushed or popped, in that order
        const patches = push ? this.popped.filter((p) => p.seriesStatus !== "!") : this.applied.slice().reverse();
        if (!patches.length) {
            info(push ? "There are no patches to push." : "There are no patches to pop.");
            return;
        }
        const count = (n: number) => (n === 1 ? "1 patch" : `${n} patches`);
        // What is on top afterwards
        const result = (n: number) => (push ? `up to ${patches[n - 1].label}` : n < patches.length ? `leaving ${patches[n].label} on top` : "leaving none applied");
        const items = patches.map((_, i) => ({ label: count(i + 1), description: result(i + 1), n: i + 1 }));
        if (patches.length > 1) {
            items.unshift({ label: `All ${count(patches.length)}`, description: result(patches.length), n: patches.length });
        }
        const picked = await window.showQuickPick(items, { placeHolder: push ? "How many patches to push?" : "How many patches to pop?" });
        if (!picked) {
            return;
        }
        const all = picked.n === patches.length;
        if (push && all) {
            await runAndReportErrors("stg", stg.pushAll());
        } else if (push) {
            await runAndReportErrors("stg", stg.pushCount(picked.n));
        } else if (all) {
            await runAndReportErrors("stg", stg.popAll());
        } else {
            await runAndReportErrors("stg", stg.popCount(picked.n));
        }
        this.reload();
    }
    // Runs a command line that the user writes, which starts as StGit, or for Git, as git, with the names, or for Git
    // the commit IDs, of the marked patches or the one at the cursor
    async runCommandLine(git: boolean, output: vscode.OutputChannel) {
        const marked = this.patches.filter((p) => p.marked);
        const patches = marked.length ? marked : this.curPatch && ["+", "-", "H"].includes(this.curPatch.kind) ? [this.curPatch] : [];
        const words = patches.map((p) => shellQuote(git || p.kind === "H" ? p.commitSha! : p.label));
        const program = git ? "git" : "stg";
        // As stgit.el does, so that a name that starts with `-` isn't read as an option
        const value = [program, ...(words.some((word) => word.startsWith("-")) ? ["--"] : []), ...words].join(" ") + (words.length ? "" : " ");
        const commandLine = await window.showInputBox({
            prompt: git ? "A Git command to run in the repository" : "A StGit command to run in the repository",
            value,
            valueSelection: [program.length + 1, program.length + 1],
        });
        if (!commandLine?.trim()) {
            return;
        }
        // A leading `stg` or `git` runs the executable that the settings name
        const config = getStGitConfig();
        const resolved = commandLine.replace(/^\s*(stg|git)(?=\s|$)/, (_, name) => shellQuote(name === "git" ? config.gitExecutable : config.stgitExecutable));
        output.appendLine(`$ ${commandLine}`);
        let printed = false;
        const result = await runShellCommand(resolved, this.repo.topLevelDir, (text) => {
            printed = true;
            output.append(text);
        });
        if (result.ecode !== 0) {
            output.appendLine(`[exit code ${result.ecode}]`);
            void window.showErrorMessage(errorLine(result.stderr) || `${commandLine} failed with exit code ${result.ecode}`, "Show Output").then((choice) => {
                if (choice) {
                    output.show(true);
                }
            });
        } else if (printed) {
            output.show(true);
        }
        this.reload();
    }
    async setHistorySize() {
        const numStr = await window.showQuickPick(["0", "1", "5", "10", "15", "20", "25", "30", "35", "40"], {
            placeHolder: "Specify Git history size",
        });
        if (numStr) {
            this.historySize = parseInt(numStr);
            this.reload();
        }
    }
    async commitOrUncommitPatches() {
        const curPatch = this.curPatch;
        if (curPatch?.kind === "H") {
            const n = this.history.length - this.history.indexOf(curPatch);
            await run("stg", stg.uncommit(n));
        } else if (curPatch?.kind === "+") {
            const n = this.applied.indexOf(curPatch) + 1;
            await run("stg", stg.commit({ count: n }));
        } else {
            return;
        }
        this.reload();
    }
    async commitPatch() {
        await runAndReportErrors("stg", stg.commit());
        this.reload();
    }
    async uncommitPatch() {
        await runAndReportErrors("stg", stg.uncommit(1));
        this.reload();
    }
    toggleShowingPatchNames() {
        this.patchNamesVisible = !this.patchNamesVisible;
        this.notifyDirty();
    }
    setIndexPosition(position: StGitIndexPosition) {
        this.indexPosition = position;
        this.notifyDirty();
    }
    // Moves the Index and Work Tree to their next position, from the top down
    cycleIndexPosition() {
        this.setIndexPosition(STGIT_INDEX_POSITIONS[(STGIT_INDEX_POSITIONS.indexOf(this.indexPosition) + 1) % STGIT_INDEX_POSITIONS.length]);
    }
    toggleShowingIgnoredFiles() {
        this.ignoredFilesVisible = !this.ignoredFilesVisible;
        this.reloadIndexAndWorkTree();
    }
    toggleShowingUnknownFiles() {
        this.unknownFilesVisible = !this.unknownFilesVisible;
        this.reloadIndexAndWorkTree();
    }

    private moveCursorToNextPatch() {
        const next = nextMarkablePatchId(this.patches, this.selectedRow.patchId);
        if (next) {
            this.navigate({ patchId: next }, this.selectionVersion, true);
        }
    }
    private get curPatch(): Patch | null {
        return this.patches.find((patch) => patch.rowId === this.selectedRow.patchId) ?? null;
    }
    private get curChange(): Delta | null {
        return this.curPatch?.deltas.find((delta) => delta.path === this.selectedRow.path) ?? null;
    }
    // Next to the StGit pane, but never the commit message editor's group under it
    private async diffViewColumn(): Promise<vscode.ViewColumn> {
        const pane = this.mainViewColumn;
        const message = this.editing?.editor.viewColumn;
        const column = (pane > 1 ? [pane - 1, pane + 1, pane + 2] : [pane + 1, pane + 2]).find((candidate) => candidate !== message) as vscode.ViewColumn;
        if (message === pane + 1 && column === pane + 2 && window.tabGroups.all.length === 2) {
            // VS Code would put the new group beside the message editor, under the pane: give it a column of its own instead
            const layout = await commands.executeCommand<EditorLayout>("vscode.getEditorLayout");
            await commands.executeCommand("vscode.setEditorLayout", addColumnOnRight(layout));
        }
        return column;
    }

    private get upstreamString(): string {
        return formatUpstream(this.branchName, this.remoteName, this.remoteBranch);
    }
}

class StGitMode {
    static instance: StGitMode | null;

    stgit: StGitDoc | null = null;
    // What the commands that the user runs with `!` print
    private readonly commandOutput = window.createOutputChannel("StGit Command");
    // Whether the next "ready" from the webview should pull keyboard focus into it
    private focusWhenReady = true;
    // The Vite dev server that serves the webview in the Extension Development Host, if any
    private readonly webviewDevServer: string | undefined;
    private repositoryFollower = new RepositoryFollower({
        lookup: (directory: string) => RepositoryInfo.createForPath(directory),
        current: () => this.stgit?.repo ?? null,
        loadContext: (repo) => RepositoryInfo.buildParentStack(repo),
        switchTo: (repo, context) => {
            this.stgit?.switchRepository(repo, context);
        },
    });

    constructor(private readonly context: vscode.ExtensionContext) {
        if (context.extensionMode === vscode.ExtensionMode.Development) {
            this.webviewDevServer = process.env.STGIT_WEBVIEW_DEV_SERVER || undefined;
        }
        const cmd = (cmd: string, func: () => void | Promise<unknown>) => {
            return commands.registerCommand(`stgit.${cmd}`, () => {
                const doc = this.stgit;
                return doc ? doc.runCommand(cmd, func) : func();
            });
        };
        context.subscriptions.push(
            this /* self dispose */,
            registerMessageFileSystem(),
            commands.registerCommand("stgit.open", () => this.openStgit()),
            cmd("refresh", () => this.stgit?.refresh()),
            cmd("repair", () => this.stgit?.repair()),
            cmd("initializeBranch", () => this.stgit?.initializeBranch()),
            cmd("refreshSpecific", () => this.stgit?.refreshSpecific()),
            cmd("createBranch", () => this.stgit?.createBranch()),
            cmd("switchBranch", () => this.stgit?.switchBranch()),
            cmd("rebase", () => this.stgit?.rebase()),
            cmd("gitFetch", () => this.stgit?.gitFetch()),
            cmd("gitPush", () => this.stgit?.gitPush("fast-forward")),
            cmd("gitForcePush", () => this.stgit?.gitPush("force")),
            cmd("selectRemote", () => this.stgit?.selectRemote()),
            cmd("selectUpstreamBranch", () => this.stgit?.selectUpstreamBranch()),
            cmd("reload", () => this.stgit?.reload()),
            cmd("resolveConflict", () => this.stgit?.resolveConflict()),
            cmd("gotoPatch", () => this.stgit?.gotoPatch()),
            cmd("markPatch", () => this.stgit?.markPatch()),
            cmd("unmarkPatch", () => this.stgit?.unmarkPatch()),
            cmd("toggleExpand", () => this.stgit?.toggleExpand()),
            cmd("toggleChanges", () => this.stgit?.toggleChanges()),
            cmd("toggleShowingUnknown", () => this.stgit?.toggleShowingUnknownFiles()),
            cmd("toggleShowingPatchNames", () => this.stgit?.toggleShowingPatchNames()),
            cmd("toggleShowingIgnored", () => this.stgit?.toggleShowingIgnoredFiles()),
            cmd("cycleIndexPosition", () => this.stgit?.cycleIndexPosition()),
            cmd("createPatch", () => this.stgit?.createPatch()),
            cmd("newPatch", () => this.stgit?.newPatch()),
            cmd("pushOrPopPatches", () => this.stgit?.pushOrPopPatches()),
            cmd("pushNextPatch", () => this.stgit?.pushNextPatch()),
            cmd("popCurrentPatch", () => this.stgit?.popCurrentPatch()),
            cmd("pushPatchCount", () => this.stgit?.pushOrPopCount(true)),
            cmd("popPatchCount", () => this.stgit?.pushOrPopCount(false)),
            cmd("movePatchesTo", () => this.stgit?.movePatchesTo()),
            cmd("submitComment", () => this.stgit?.submitComment()),
            cmd("cancel", () => this.stgit?.cancel()),
            cmd("discardCommitMessage", () => this.stgit?.cancel()),
            cmd("editCommitMessage", () => this.stgit?.editCommitMessage()),
            cmd("copyCommitSha", () => this.stgit?.copyCommitSha()),
            cmd("squashPatches", () => this.stgit?.squashPatches()),
            cmd("deletePatches", () => this.stgit?.deletePatches()),
            cmd("highlightFile", () => this.stgit?.highlightFile()),
            cmd("cancelHighlighting", () => this.stgit?.cancelHighlighting()),
            cmd("openDiffEditor", () => this.stgit?.openDiffEditor()),
            cmd("openFileInPatch", () => this.stgit?.openFileInPatch()),
            cmd("showDiff", () => this.stgit?.showDiff()),
            cmd("showDiffRange", () => this.stgit?.showDiffRange()),
            cmd("openDiff", () => this.stgit?.openDiff()),
            cmd("toggleReviewMode", () => this.stgit?.toggleReviewMode()),
            cmd("setHistorySize", () => this.stgit?.setHistorySize()),
            cmd("commitOrUncommitPatches", () => this.stgit?.commitOrUncommitPatches()),
            cmd("commitPatch", () => this.stgit?.commitPatch()),
            cmd("uncommitPatch", () => this.stgit?.uncommitPatch()),
            cmd("revertChanges", () => this.stgit?.revertChanges()),
            cmd("undo", () => this.stgit?.undo()),
            cmd("hardUndo", () => this.stgit?.hardUndo()),
            cmd("redo", () => this.stgit?.redo()),
            cmd("help", () => this.stgit?.help()),
            cmd("runStGitCommand", () => this.stgit?.runCommandLine(false, this.commandOutput)),
            cmd("runGitCommand", () => this.stgit?.runCommandLine(true, this.commandOutput)),
            cmd("navigateToParent", () => this.stgit?.navigateToParent()),
            workspace.onDidSaveTextDocument(() => {
                this.stgit?.reloadIndexAndWorkTree();
            }),
            window.onDidChangeActiveTextEditor((editor) => {
                if (editor?.document.uri.scheme === "file" && this.stgit) {
                    void this.repositoryFollower.followFile(editor.document.uri.fsPath);
                }
            }),
        );
    }
    dispose() {
        this.repositoryFollower.cancel();
        this.stgit?.dispose();
        this.stgit = null;
        this.commandOutput.dispose();
        StGitMode.instance = null;
    }
    private async openStgit() {
        if (this.stgit) {
            const scheme = window.activeTextEditor?.document.uri.scheme || "";
            const isInStgitBuffer = this.stgit.panel.active || scheme === "stgit-diff";
            if (!isInStgitBuffer) {
                const repo = await RepositoryInfo.lookup();
                if (!repo) {
                    info("Failed to find a GIT repository");
                    return;
                }
                const context = await RepositoryInfo.buildParentStack(repo);
                this.stgit.switchRepository(repo, context);
            }
            this.stgit.focusWindow();
            this.stgit.reload();
        } else {
            const repo = await RepositoryInfo.lookup();
            if (!repo) {
                info("Failed to find a GIT repository");
                return;
            }
            RepositoryInfo.setSelectedRepo(repo);
            const assetRoot = vscode.Uri.joinPath(this.context.extensionUri, "out", "webview");
            this.focusWhenReady = true;
            const columns = {
                current: vscode.ViewColumn.Active,
                group1: vscode.ViewColumn.One,
                group2: vscode.ViewColumn.Two,
                group3: vscode.ViewColumn.Three,
                group4: vscode.ViewColumn.Four,
                group5: vscode.ViewColumn.Five,
                group6: vscode.ViewColumn.Six,
                group7: vscode.ViewColumn.Seven,
                group8: vscode.ViewColumn.Eight,
                group9: vscode.ViewColumn.Nine,
                beside: vscode.ViewColumn.Beside,
                leftmost: vscode.ViewColumn.One,
            };
            const location = getStGitConfig().openLocation;
            const rightmostColumn = window.tabGroups.all.reduce((rightmost, group) => (group.viewColumn > rightmost ? group.viewColumn : rightmost), vscode.ViewColumn.One);
            const viewColumn = location === "rightmost" ? rightmostColumn : columns[location];
            const panel = window.createWebviewPanel("stgit", "StGit", viewColumn, {
                enableScripts: true,
                localResourceRoots: [assetRoot],
            });
            // The latest request to move the cursor, which a webview that is still loading misses
            let navigation: StGitNavigation | undefined;
            this.stgit = new StGitDoc(
                panel,
                repo,
                () => {
                    if (this.stgit?.panel === panel && panel.visible) {
                        void panel.webview.postMessage({ type: "render", state: this.stgit.viewState });
                    }
                },
                (target, selectionVersion, reveal) => {
                    if (this.stgit?.panel === panel) {
                        navigation = { type: "navigate", target, selectionVersion, reveal };
                        void panel.webview.postMessage(navigation);
                    }
                },
            );
            panel.webview.onDidReceiveMessage((message: unknown) => void this.handleMessage(panel, message, navigation));
            panel.onDidChangeViewState(() => {
                const doc = this.stgit;
                if (doc?.panel === panel) {
                    void doc.updateReview();
                    if (panel.visible) {
                        void panel.webview.postMessage({ type: "render", state: doc.viewState });
                    }
                }
            });
            panel.onDidDispose(() => {
                const doc = this.stgit;
                if (doc?.panel === panel) {
                    // Forgotten first, so that nothing during the teardown can leave a closed panel behind as the current one
                    this.stgit = null;
                    this.repositoryFollower.cancel();
                    doc.dispose();
                }
            });
            this.setWebviewHtml(panel);
        }
    }
    private setWebviewHtml(panel: vscode.WebviewPanel) {
        if (this.webviewDevServer) {
            panel.webview.html = stgitWebviewDevServerHtml(this.webviewDevServer, randomUUID());
            return;
        }
        const assetRoot = vscode.Uri.joinPath(this.context.extensionUri, "out", "webview");
        panel.webview.html = stgitWebviewHtml(panel.webview, {
            script: vscode.Uri.joinPath(assetRoot, "index.js"),
            style: vscode.Uri.joinPath(assetRoot, "index.css"),
        });
    }
    private async handleMessage(panel: vscode.WebviewPanel, message: unknown, navigation?: StGitNavigation) {
        const doc = this.stgit;
        if (!doc || doc.panel !== panel) {
            return;
        }
        if (!isStGitWebviewMessage(message)) {
            log("StGit ignored an invalid message from the web view");
            return;
        }
        if (message.type === "ready") {
            void panel.webview.postMessage({ type: "render", state: doc.viewState });
            // Sent again, in case it came while the webview was loading. The webview ignores it if it is out of date.
            if (navigation) {
                void panel.webview.postMessage(navigation);
            }
            // VS Code recreates the webview when the panel is opened, moved to another
            // group or shown again after being hidden, and focuses the panel before the
            // new content has loaded, so keyboard focus never reaches it. Focus it again
            // now that the content is ready.
            const focus = this.focusWhenReady;
            this.focusWhenReady = true;
            if (focus && panel.active) {
                // In the current column: the panel's viewColumn is out of date once groups before it come or go
                panel.reveal(undefined, false);
            }
        } else if (message.type === "reload" && this.webviewDevServer) {
            // The dev server reloads the webview after changes it cannot apply in place, which VS Code does not
            // support. A new page takes its place instead, which keeps the focus of the webview.
            this.focusWhenReady = false;
            this.setWebviewHtml(panel);
        } else if (message.type === "select") {
            doc.selectRow(message, message.selectionVersion);
        } else if (message.type === "setExpanded") {
            await doc.setPatchExpanded(message.patchId, message.expanded).catch((error) => {
                void window.showErrorMessage(`StGit could not ${message.expanded ? "expand" : "collapse"} the row: ${error}`);
            });
        } else if (message.type === "fileMotion") {
            const { patchId, motion, selectionVersion } = message;
            try {
                await doc.navigateFiles(patchId, motion, selectionVersion);
            } catch (error) {
                void window.showErrorMessage(`StGit could not navigate to the file list: ${error}`);
            } finally {
                if (this.stgit === doc && doc.panel === panel) {
                    void panel.webview.postMessage({ type: "fileMotionFinished", selectionVersion });
                }
            }
        } else if (message.type === "submit") {
            await doc.runMutation(() => doc.submitComment());
        } else if (message.type === "showMessage") {
            await doc.showCommitMessage();
        } else if (message.type === "cancel") {
            await doc.runCommand("cancel", () => doc.cancel());
        } else if (message.type === "setIndexPosition") {
            doc.setIndexPosition(message.position);
        } else if (message.type === "command") {
            await commands.executeCommand(message.command);
        }
    }
}

export function registerStGitMode(context: vscode.ExtensionContext) {
    StGitMode.instance = new StGitMode(context);
}

// What the integration tests see of the StGit window: what it shows, and its cursor, which they move
export const stgitWindow = {
    viewState: (): StGitViewState | null => StGitMode.instance?.stgit?.viewState ?? null,
    moveCursor: (selection: StGitViewState["selected"]) => StGitMode.instance?.stgit?.moveCursor(selection),
};

export function reloadIndexAndWorkTree() {
    StGitMode.instance?.stgit?.reloadIndexAndWorkTree();
}

export function runStGitMutation<T>(action: () => T | Promise<T>): Promise<T> {
    const doc = StGitMode.instance?.stgit;
    return doc ? doc.runMutation(action) : Promise.resolve().then(action);
}
