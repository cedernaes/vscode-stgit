import type * as vscode from "vscode";

export interface StGitViewRow {
    id: string;
    kind: string;
    symbol: string;
    description: string;
    expanded: boolean;
    marked: boolean;
    empty: boolean;
    highlighted: boolean;
    files: { path: string; name: string; status: string; kind: string; highlighted: boolean; submodule?: boolean }[];
}

export interface StGitViewState {
    branch: string;
    submodule: string;
    notice: string;
    noticeCommand: string;
    rows: StGitViewRow[];
    selected: { patchId: string; path?: string };
    selectionVersion: number;
    loading: boolean;
    editing: { kind: "create" | "edit"; body: string } | null;
    // Number of files per row id; kept apart from the rows so that a new count does not redraw a row
    fileCounts: Record<string, number>;
}

export interface StGitNavigation {
    type: "navigate";
    target: StGitViewState["selected"] | { path: string };
    selectionVersion: number;
}

// View state that lives in the webview; saved with setState() because VS Code recreates the webview when it is hidden or moved
export interface StGitWebviewState {
    cursor?: Pick<StGitViewState, "selected" | "selectionVersion">;
    scrollY?: number;
    composer?: { selectionStart: number; selectionEnd: number; height: string };
}

// Saved state may come from another version of the webview, so each field is kept only if it has the expected shape
export function parseStGitWebviewState(raw: unknown): StGitWebviewState {
    const { cursor, scrollY, composer } = (raw && typeof raw === "object" ? raw : {}) as Record<keyof StGitWebviewState, any>;
    const state: StGitWebviewState = {};
    if (typeof cursor?.selected?.patchId === "string" && ["string", "undefined"].includes(typeof cursor.selected.path) && Number.isSafeInteger(cursor.selectionVersion)) {
        state.cursor = cursor;
    }
    if (typeof scrollY === "number") {
        state.scrollY = scrollY;
    }
    if (Number.isSafeInteger(composer?.selectionStart) && Number.isSafeInteger(composer?.selectionEnd) && typeof composer.height === "string") {
        state.composer = composer;
    }
    return state;
}

export function reconcileStGitSelection(selected: StGitViewState["selected"], previous: StGitViewRow[], rows: StGitViewRow[]): StGitViewState["selected"] {
    const patch = rows.find((row) => row.id === selected.patchId);
    const oldPatch = previous.find((row) => row.id === selected.patchId);
    if (patch) {
        if (selected.path === undefined || (patch.expanded && patch.files.some((file) => file.path === selected.path))) {
            return selected;
        }
        if (patch.expanded && patch.files.length) {
            const oldFiles = oldPatch?.files ?? [];
            const index = oldFiles.findIndex((file) => file.path === selected.path);
            const candidates = [...oldFiles.slice(index + 1), ...oldFiles.slice(0, Math.max(0, index)).reverse()];
            const nearest = candidates.find((candidate) => patch.files.some((file) => file.path === candidate.path)) ?? patch.files[0];
            return { patchId: patch.id, path: nearest.path };
        }
        return { patchId: patch.id };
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
            const files = reconcileItems(oldRow.files, row.files, (file) => file.path);
            return reuseUnchanged(oldRow, { ...row, files });
        },
    );
    const selected = reuseUnchanged(previous.selected, incoming.selected);
    const editing = previous.editing && incoming.editing ? reuseUnchanged(previous.editing, incoming.editing) : incoming.editing;
    const fileCounts = reuseUnchanged(previous.fileCounts, incoming.fileCounts);
    return reuseUnchanged(previous, { ...incoming, rows, selected, editing, fileCounts });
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
