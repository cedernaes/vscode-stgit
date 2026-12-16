import type * as vscode from "vscode";

export interface StGitLineCounts {
    addedLines: number;
    deletedLines: number;
}

// The changed files and lines of a commit, or of the staged or unstaged changes
export interface StGitChangeTotals extends StGitLineCounts {
    files: number;
}

// The status letters of `git diff --raw`, O for an untracked file and X for any other
export const STGIT_CHANGE_KINDS = ["M", "D", "A", "O", "I", "U", "R", "C", "T", "X"] as const;
export type StGitChangeKind = (typeof STGIT_CHANGE_KINDS)[number];

export interface StGitConflictStages {
    base: boolean;
    ours: boolean;
    theirs: boolean;
}

// A changed file as Git reports it; the webview decides how to show it
export interface StGitViewFile {
    path: string;
    kind: StGitChangeKind;
    // Where a renamed or copied file is now, and how similar it is to its source, in percent
    destination?: { path: string; similarity: number };
    srcMode: string;
    destMode: string;
    // Which versions of a conflicted file the index has: the common base (stage 1), ours (stage 2) and theirs (stage 3)
    stages?: StGitConflictStages;
    highlighted: boolean;
}

// A patch, a commit of the history, the Index or the Work Tree, as StGit and Git report it; the webview decides how to show it
export interface StGitViewRow {
    id: string;
    // + or - for an applied or unapplied patch, H for a commit of the history, I for the Index and W for the Work Tree
    kind: "+" | "-" | "H" | "I" | "W";
    // The status that `stg series` reports for a patch: + applied, > the topmost applied, - unapplied, ! hidden
    status?: "+" | ">" | "-" | "!";
    // The first line of the commit message; for a commit of the history, the line that the history format gives
    title: string;
    // The commit message has more lines than its first
    longMessage?: boolean;
    // The Work Tree also lists untracked files
    untracked?: boolean;
    // The Work Tree also lists ignored files
    ignored?: boolean;
    // The name of a patch
    name?: string;
    expanded: boolean;
    marked: boolean;
    empty: boolean;
    highlighted: boolean;
    files: StGitViewFile[];
}

export interface StGitViewState {
    branch: string;
    submodule: string;
    notice: string;
    noticeCommand: StGitWebviewCommand | "";
    rows: StGitViewRow[];
    selected: { patchId: string; path?: string; emptyList?: true };
    selectionVersion: number;
    loading: boolean;
    // The message itself is written in a text editor of its own
    editing: { kind: "create" | "edit" | "squash" } | null;
    review: { patchId: string; text: string; totals?: StGitChangeTotals; totalsUnavailable?: true } | null;
    // Number of files per row id; kept apart from the rows so that a new count does not redraw a row
    fileCounts: Record<string, number>;
    // What the View menu shows as checked
    view?: StGitViewOptions;
}

export interface StGitViewOptions {
    unknownFiles: boolean;
    patchNames: boolean;
    ignoredFiles: boolean;
    // Where the Index and Work Tree are: above the patches, between the applied and unapplied ones, or below all of them
    indexPosition: StGitIndexPosition;
}

export const STGIT_INDEX_POSITIONS = ["top", "middle", "bottom"] as const;
export type StGitIndexPosition = (typeof STGIT_INDEX_POSITIONS)[number];

export interface StGitNavigation {
    type: "navigate";
    target: StGitViewState["selected"] | { path: string };
    selectionVersion: number;
    reveal?: boolean;
}

export type StGitFileMotion = "enter" | "leave" | "next" | "previous";

// The commands that the web view may run
export const STGIT_WEBVIEW_COMMANDS = [
    "stgit.reload",
    "stgit.refresh",
    "stgit.newPatch",
    "stgit.help",
    "stgit.toggleExpand",
    "stgit.markPatch",
    "stgit.unmarkPatch",
    "stgit.initializeBranch",
    "stgit.repair",
    "stgit.toggleShowingUnknown",
    "stgit.toggleShowingPatchNames",
    "stgit.toggleShowingIgnored",
] as const;
export type StGitWebviewCommand = (typeof STGIT_WEBVIEW_COMMANDS)[number];

// The messages that the web view sends to the extension, one type each, so that checking the type narrows a message
export type StGitWebviewMessage =
    | { type: "ready" }
    | { type: "reload" }
    | { type: "cancel" }
    | { type: "submit" }
    | { type: "showMessage" }
    | ({ type: "select"; selectionVersion: number } & StGitViewState["selected"])
    | { type: "setExpanded"; patchId: string; expanded: boolean }
    | { type: "fileMotion"; patchId: string; motion: StGitFileMotion; selectionVersion: number }
    | { type: "setIndexPosition"; position: StGitIndexPosition }
    | { type: "command"; command: StGitWebviewCommand };

function isSelectionVersion(value: unknown): value is number {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function isStGitWebviewMessage(value: unknown): value is StGitWebviewMessage {
    if (!value || typeof value !== "object") {
        return false;
    }
    const message = value as Record<string, unknown>;
    switch (message.type) {
        case "ready":
        case "reload":
        case "cancel":
        case "submit":
        case "showMessage":
            return true;
        case "select":
            return isSelectionVersion(message.selectionVersion) && isStGitSelection(message);
        case "setExpanded":
            return typeof message.patchId === "string" && typeof message.expanded === "boolean";
        case "fileMotion":
            return (
                typeof message.patchId === "string" &&
                (message.motion === "enter" || message.motion === "leave" || message.motion === "next" || message.motion === "previous") &&
                isSelectionVersion(message.selectionVersion)
            );
        case "setIndexPosition":
            return STGIT_INDEX_POSITIONS.includes(message.position as StGitIndexPosition);
        case "command":
            return STGIT_WEBVIEW_COMMANDS.includes(message.command as StGitWebviewCommand);
        default:
            return false;
    }
}

// View state that lives in the webview; saved with setState() because VS Code recreates the webview when it is hidden or moved
export interface StGitWebviewState {
    cursor?: Pick<StGitViewState, "selected" | "selectionVersion">;
    scrollY?: number;
    // The height in pixels that the Review mode details were dragged to, if they were
    reviewHeight?: number;
}

export function isStGitSelection(value: unknown): value is StGitViewState["selected"] {
    if (!value || typeof value !== "object") {
        return false;
    }
    const { patchId, path, emptyList } = value as Record<string, unknown>;
    return typeof patchId === "string" && (emptyList === true ? path === undefined : emptyList === undefined && (path === undefined || typeof path === "string"));
}

// Saved state may come from another version of the webview, so each field is kept only if it has the expected shape
export function parseStGitWebviewState(raw: unknown): StGitWebviewState {
    const { cursor, scrollY, reviewHeight } = (raw && typeof raw === "object" ? raw : {}) as Record<keyof StGitWebviewState, any>;
    const state: StGitWebviewState = {};
    if (isStGitSelection(cursor?.selected) && Number.isSafeInteger(cursor.selectionVersion)) {
        state.cursor = cursor;
    }
    if (typeof scrollY === "number") {
        state.scrollY = scrollY;
    }
    if (typeof reviewHeight === "number" && reviewHeight >= 0 && Number.isFinite(reviewHeight)) {
        state.reviewHeight = reviewHeight;
    }
    return state;
}

export function nextMarkablePatchId(rows: readonly { rowId: string; kind: string }[], selectedId: string): string | undefined {
    const start = rows.findIndex((row) => row.rowId === selectedId) + 1;
    for (let offset = 0; offset < rows.length; offset++) {
        const row = rows[(start + offset) % rows.length];
        if (row.kind === "+" || row.kind === "-") {
            return row.rowId;
        }
    }
}

export function reconcileStGitSelection(selected: StGitViewState["selected"], previous: StGitViewRow[], rows: StGitViewRow[]): StGitViewState["selected"] {
    const patch = rows.find((row) => row.id === selected.patchId);
    const oldPatch = previous.find((row) => row.id === selected.patchId);
    if (patch) {
        if (!selected.emptyList && selected.path === undefined) {
            return selected;
        }
        if (!patch.expanded) {
            return { patchId: patch.id };
        }
        if (!patch.files.length) {
            return selected.emptyList ? selected : { patchId: patch.id, emptyList: true };
        }
        if (selected.emptyList) {
            return { patchId: patch.id, path: patch.files[0].path };
        }
        if (patch.files.some((file) => file.path === selected.path)) {
            return selected;
        }
        const oldFiles = oldPatch?.files ?? [];
        const index = oldFiles.findIndex((file) => file.path === selected.path);
        const candidates = [...oldFiles.slice(index + 1), ...oldFiles.slice(0, Math.max(0, index)).reverse()];
        const nearest = candidates.find((candidate) => patch.files.some((file) => file.path === candidate.path)) ?? patch.files[0];
        return { patchId: patch.id, path: nearest.path };
    }
    const index = previous.findIndex((row) => row.id === selected.patchId);
    const candidates = [...previous.slice(index + 1), ...previous.slice(0, Math.max(0, index)).reverse()];
    const nearest = candidates.find((candidate) => rows.some((row) => row.id === candidate.id)) ?? rows.find((row) => row.kind === "I") ?? rows[0];
    return nearest ? { patchId: nearest.id } : selected;
}

function reuseUnchanged<T extends object>(previous: T | undefined, incoming: T): T {
    const fields = Object.keys(incoming) as (keyof T)[];
    return previous &&
        fields.length === Object.keys(previous).length &&
        fields.every((field) => Object.prototype.hasOwnProperty.call(previous, field) && previous[field] === incoming[field])
        ? previous
        : incoming;
}

// A new snapshot has new objects in the fields of a file, which are the same as before if their own fields are
function reconcileFile(previous: StGitViewFile | undefined, file: StGitViewFile): StGitViewFile {
    if (!previous) {
        return file;
    }
    const destination = file.destination && reuseUnchanged(previous.destination, file.destination);
    const stages = file.stages && reuseUnchanged(previous.stages, file.stages);
    const unchanged = reuseUnchanged(previous, { ...file, ...(destination && { destination }), ...(stages && { stages }) }) === previous;
    return unchanged ? previous : file;
}

function reconcileItems<T extends object>(previous: T[], incoming: T[], key: (item: T) => string, reconcile: (previous: T | undefined, incoming: T) => T = reuseUnchanged): T[] {
    const byKey = new Map(previous.map((item) => [key(item), item]));
    const items = incoming.map((item) => reconcile(byKey.get(key(item)), item));
    return items.length === previous.length && items.every((item, index) => item === previous[index]) ? previous : items;
}

export function reconcileStGitViewState(previous: StGitViewState | null, incoming: StGitViewState): StGitViewState {
    if (!previous) {
        return incoming;
    }
    const rows = reconcileItems(
        previous.rows,
        incoming.rows,
        (row) => row.id,
        (oldRow, row) => {
            if (!oldRow) {
                return row;
            }
            const files = reconcileItems(oldRow.files, row.files, (file) => file.path, reconcileFile);
            return reuseUnchanged(oldRow, { ...row, files });
        },
    );
    const selected = reuseUnchanged(previous.selected, incoming.selected);
    const editing = previous.editing && incoming.editing ? reuseUnchanged(previous.editing, incoming.editing) : incoming.editing;
    const totals = incoming.review?.totals && reuseUnchanged(previous.review?.totals, incoming.review.totals);
    const review = previous.review && incoming.review ? reuseUnchanged(previous.review, { ...incoming.review, ...(totals && { totals }) }) : incoming.review;
    const fileCounts = reuseUnchanged(previous.fileCounts, incoming.fileCounts);
    const view = incoming.view && reuseUnchanged(previous.view, incoming.view);
    return reuseUnchanged(previous, { ...incoming, rows, selected, editing, review, fileCounts, ...(view && { view }) });
}

export function stgitWebviewHtml(webview: vscode.Webview, assets: { script: vscode.Uri; style: vscode.Uri }): string {
    const style = webview.asWebviewUri(assets.style);
    const script = webview.asWebviewUri(assets.script);
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src ${webview.cspSource};">
    <title>StGit</title>
    <link rel="stylesheet" href="${style}">
    <script defer src="${script}"></script>
</head>
<body>
    <div id="root"></div>
</body>
</html>`;
}

// The page in the Extension Development Host, which loads the webview from the Vite dev server so that changes
// apply in place. Vite adds the styles in <style> elements, with the nonce of the csp-nonce element.
export function stgitWebviewDevServerHtml(server: string, nonce: string): string {
    const { origin, host } = new URL(server);
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src ${origin}; connect-src ${origin} ws://${host};">
    <meta property="csp-nonce" nonce="${nonce}">
    <title>StGit</title>
    <script type="module" src="${origin}/src/webview/dev.ts"></script>
</head>
<body>
    <div id="root"></div>
</body>
</html>`;
}
