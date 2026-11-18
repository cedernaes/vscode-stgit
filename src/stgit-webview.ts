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
    files: { path: string; name: string; status: string; kind: string; highlighted: boolean }[];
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
    return reuseUnchanged(previous, { ...incoming, rows, selected, editing });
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
