import * as vscode from "vscode";
import { commands, window, workspace } from "vscode";
import { EditorLayout, isStackedBelow } from "./editor-layout";
import { log } from "./extension";

export const messageScheme = "stgit-message";

// Holds the commit messages being written. Saving a message editor stores its text here.
class MessageFileSystem implements vscode.FileSystemProvider {
    private readonly files = new Map<string, { data: Uint8Array; ctime: number; mtime: number }>();
    private readonly changes = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
    readonly onDidChangeFile = this.changes.event;

    setText(uri: vscode.Uri, text: string) {
        const now = Date.now();
        this.files.set(uri.path, { data: new TextEncoder().encode(text), ctime: now, mtime: now });
    }

    text(uri: vscode.Uri): string {
        const file = this.files.get(uri.path);
        return file ? new TextDecoder().decode(file.data) : "";
    }

    forget(uri: vscode.Uri) {
        this.files.delete(uri.path);
    }

    watch(): vscode.Disposable {
        return new vscode.Disposable(() => undefined);
    }

    stat(uri: vscode.Uri): vscode.FileStat {
        const file = this.lookup(uri);
        return { type: vscode.FileType.File, ctime: file.ctime, mtime: file.mtime, size: file.data.byteLength };
    }

    readFile(uri: vscode.Uri): Uint8Array {
        return this.lookup(uri).data;
    }

    writeFile(uri: vscode.Uri, content: Uint8Array) {
        const file = this.lookup(uri);
        file.data = content;
        // Always newer than before, so that VS Code never takes the save for a change made elsewhere
        file.mtime = Math.max(Date.now(), file.mtime + 1);
    }

    readDirectory(): [string, vscode.FileType][] {
        return [];
    }

    createDirectory(uri: vscode.Uri) {
        throw vscode.FileSystemError.NoPermissions(uri);
    }

    delete(uri: vscode.Uri) {
        throw vscode.FileSystemError.NoPermissions(uri);
    }

    rename(uri: vscode.Uri) {
        throw vscode.FileSystemError.NoPermissions(uri);
    }

    private lookup(uri: vscode.Uri) {
        const file = this.files.get(uri.path);
        if (!file) {
            throw vscode.FileSystemError.FileNotFound(uri);
        }
        return file;
    }
}

const fileSystem = new MessageFileSystem();
let messagesOpened = 0;

export function registerMessageFileSystem(): vscode.Disposable {
    const registration = workspace.registerFileSystemProvider(messageScheme, fileSystem, { isCaseSensitive: true });
    // Message editors that VS Code restored from an earlier session no longer belong to any commit
    const stale = window.tabGroups.all.flatMap((group) => group.tabs).filter((tab) => tab.input instanceof vscode.TabInputText && tab.input.uri.scheme === messageScheme);
    if (stale.length) {
        void window.tabGroups.close(stale, true);
    }
    return registration;
}

function isStGitPane(tab: vscode.Tab): boolean {
    // Tabs report the webview type of an extension's panel with a prefix, as in "mainThreadWebview-stgit"
    return tab.input instanceof vscode.TabInputWebview && /(^|-)stgit$/.test(tab.input.viewType);
}

// The StGit pane's view column. The panel's own viewColumn is not updated when groups before it come or go, so it is
// read from the pane's tab instead. That also makes it comparable with the view columns of other tabs.
export function paneViewColumn(panel: vscode.WebviewPanel): vscode.ViewColumn | undefined {
    return window.tabGroups.all.flatMap((group) => group.tabs).find(isStGitPane)?.group.viewColumn ?? panel.viewColumn;
}

// Resolves to whether the condition came true within the time, checking it whenever one of the events fires
function waitFor(condition: () => boolean, events: vscode.Event<unknown>[], timeout = 1000): Promise<boolean> {
    if (condition()) {
        return Promise.resolve(true);
    }
    return new Promise((resolve) => {
        const finish = (result: boolean) => {
            clearTimeout(timer);
            listeners.forEach((listener) => listener.dispose());
            resolve(result);
        };
        const listeners = events.map((event) => event(() => condition() && finish(true)));
        const timer = setTimeout(() => finish(condition()), timeout);
    });
}

// A commit message written in a real text editor, kept in an editor group of its own right under the StGit pane.
// VS Code lets the person move any editor, so whenever the editor or the pane moves, or another tab covers the
// editor, it is put back in its place.
export class MessageEditor {
    readonly uri: vscode.Uri;
    private closed = false;
    private readonly listeners: vscode.Disposable[];
    // Docking takes several steps, so it runs one at a time
    private queue: Promise<void> = Promise.resolve();
    private checkTimer: ReturnType<typeof setTimeout> | undefined;
    private moves: number[] = [];
    private movedAt = 0;
    // Where the person last had the cursor, for the editor that replaces theirs when it is put back
    private cursor: vscode.Selection | undefined;

    // `onClose` gets the text last saved when the person closes the editor themselves. The cursor starts at the
    // beginning of `cursorLine`.
    constructor(
        text: string,
        private readonly panel: vscode.WebviewPanel,
        private readonly onClose: (saved: string) => void,
        private readonly cursorLine = 0,
    ) {
        this.uri = vscode.Uri.from({ scheme: messageScheme, path: `/${++messagesOpened}/STGIT_EDITMSG` });
        fileSystem.setText(this.uri, text);
        this.listeners = [
            window.tabGroups.onDidChangeTabs(({ closed }) => {
                // A tab moved to another group opens there before it closes here, so the message is still open then
                if (!this.closed && closed.some((tab) => this.isMine(tab)) && !this.tabs().length) {
                    this.onClose(fileSystem.text(this.uri));
                }
                this.scheduleCheck();
            }),
            window.tabGroups.onDidChangeTabGroups(() => this.scheduleCheck()),
            window.onDidChangeTextEditorSelection(({ textEditor, selections, kind }) => {
                // Without a kind, the cursor was set by VS Code, as for an editor that was just moved and starts at the top
                if (kind !== undefined && textEditor.document.uri.toString() === this.uri.toString()) {
                    this.cursor = selections[0];
                }
            }),
            panel.onDidChangeViewState(() => this.scheduleCheck()),
        ];
    }

    // What the editor holds, saved or not
    get text(): string {
        return this.document()?.getText() ?? fileSystem.text(this.uri);
    }

    get viewColumn(): vscode.ViewColumn | undefined {
        return this.tabs()[0]?.group.viewColumn;
    }

    // Shows the editor in its place under the StGit pane, and focuses it
    open(): Promise<void> {
        return this.enqueue(() => this.dock(true));
    }

    async close() {
        if (this.closed) {
            return;
        }
        this.closed = true;
        clearTimeout(this.checkTimer);
        this.listeners.forEach((listener) => listener.dispose());
        await this.queue;
        // Saved first, so that closing does not ask about unsaved changes
        const document = this.document();
        if (document?.isDirty) {
            await document.save();
        }
        await this.closeTabs();
        fileSystem.forget(this.uri);
    }

    private enqueue(action: () => Promise<void>): Promise<void> {
        this.queue = this.queue.then(() => (this.closed ? undefined : action())).catch((error) => log("Commit message editor:", String(error)));
        return this.queue;
    }

    // Moving a tab or a group fires several events, so the editor is put back only once things have settled
    private scheduleCheck() {
        if (this.closed) {
            return;
        }
        clearTimeout(this.checkTimer);
        this.checkTimer = setTimeout(() => {
            void this.enqueue(async () => {
                // Right after a move, the tab groups and the focus that VS Code reports are still catching up
                const settling = this.movedAt + 300 - Date.now();
                if (settling > 0) {
                    await new Promise((resolve) => setTimeout(resolve, settling));
                }
                await this.dock(false);
            });
        }, 100);
    }

    private document(): vscode.TextDocument | undefined {
        return workspace.textDocuments.find((document) => document.uri.toString() === this.uri.toString());
    }

    private isMine(tab: vscode.Tab): boolean {
        return tab.input instanceof vscode.TabInputText && tab.input.uri.toString() === this.uri.toString();
    }

    private tabs(): vscode.Tab[] {
        return window.tabGroups.all.flatMap((group) => group.tabs.filter((tab) => this.isMine(tab)));
    }

    // Opening shows and focuses the editor. Otherwise it is only put back, and keeps the focus if it had it.
    private async dock(opening: boolean) {
        if (!opening && !this.tabs().length) {
            // Closed by the person, which ends the message rather than moving it
            return;
        }
        const document = await workspace.openTextDocument(this.uri);
        const layout = await commands.executeCommand<EditorLayout>("vscode.getEditorLayout");
        // Tab groups are only read after every wait, as VS Code replaces them when groups come and go
        const tabs = this.tabs();
        const pane = paneViewColumn(this.panel);
        if (this.closed || !pane || (!opening && !tabs.length)) {
            return;
        }
        // VS Code goes on reporting the editor as the active one for a moment after the pane took the focus
        const focus = opening || (!this.panel.active && window.activeTextEditor?.document === document);
        const below = (pane + 1) as vscode.ViewColumn;
        const groupBelow = (isStackedBelow(layout, pane - 1) ?? true) ? window.tabGroups.all.find((group) => group.viewColumn === below) : undefined;
        if (groupBelow && tabs.length === 1 && tabs[0].group.viewColumn === below) {
            // In its place: only bring it to the front if another tab covers it
            if (opening || !tabs[0].isActive) {
                await window.showTextDocument(document, { viewColumn: below, preserveFocus: !opening, preview: false });
            }
            return;
        }
        if (!opening && this.movedTooOften()) {
            return;
        }
        if (!groupBelow || !(groupBelow.tabs.length === 0 || groupBelow.tabs.some((tab) => this.isMine(tab)))) {
            if (!(await this.splitBelowPane(pane))) {
                log("Could not open a group under the StGit pane for the commit message editor");
                if (!tabs.length) {
                    await window.showTextDocument(document, { viewColumn: vscode.ViewColumn.Beside, preview: false });
                }
                return;
            }
        }
        // An editor opened in another group starts at the top, so it gets the cursor of the one it replaces. That is
        // remembered rather than read from the moved editor, which reports the top for a moment after a move.
        const cursor = this.cursor ?? new vscode.Range(this.cursorLine, 0, this.cursorLine, 0);
        await window.showTextDocument(document, { viewColumn: below, preview: false, selection: cursor });
        // Keeps other editors from opening in the message editor's group. Locking acts on the active group, so it is
        // skipped should another group have become active meanwhile.
        if (window.tabGroups.activeTabGroup.viewColumn === below) {
            await commands.executeCommand("workbench.action.lockEditorGroup");
        }
        // Showing the message in its place first leaves the document open, so closing the other tabs asks nothing
        await this.closeTabs(() => (paneViewColumn(this.panel) ?? 0) + 1);
        if (!focus) {
            this.panel.reveal(undefined, false);
            await waitFor(() => this.panel.active, [this.panel.onDidChangeViewState], 500);
        } else if (await waitFor(() => this.panel.active, [this.panel.onDidChangeViewState], 500)) {
            // The webview takes the focus a moment after the pane was revealed, by StGit or just before by the
            // splitting, so the message editor takes it back. Focus moved anywhere else is left alone.
            const column = (paneViewColumn(this.panel) ?? 0) + 1;
            await window.showTextDocument(document, { viewColumn: column, preview: false, selection: this.cursor ?? cursor });
        }
        this.movedAt = Date.now();
    }

    // A layout that keeps undoing the move would otherwise make the editor jump back and forth forever
    private movedTooOften(): boolean {
        const now = Date.now();
        this.moves = this.moves.filter((time) => now - time < 5000);
        if (this.moves.length >= 3) {
            log("Stopped moving the commit message editor back under the StGit pane");
            return true;
        }
        this.moves.push(now);
        return false;
    }

    // Opens an empty group right under the pane. Coming right after the pane's group in view column order, it is
    // opened by that column and not as the active group, because the pane's webview can take the activation back.
    private async splitBelowPane(pane: vscode.ViewColumn): Promise<boolean> {
        // A new group can only be split off the active one, and only focusing the pane makes its group active. It is
        // revealed in its current column, as the panel's own viewColumn may be out of date and would move the pane.
        const paneActive = () => window.tabGroups.activeTabGroup.tabs.some(isStGitPane);
        if (!paneActive()) {
            this.panel.reveal(undefined, false);
        }
        if (!(await waitFor(paneActive, [window.tabGroups.onDidChangeTabGroups, window.tabGroups.onDidChangeTabs, this.panel.onDidChangeViewState]))) {
            return false;
        }
        await commands.executeCommand("workbench.action.newGroupBelow");
        const layout = await commands.executeCommand<EditorLayout>("vscode.getEditorLayout");
        const group = window.tabGroups.all.find((candidate) => candidate.viewColumn === pane + 1);
        return paneViewColumn(this.panel) === pane && group?.tabs.length === 0 && (isStackedBelow(layout, pane - 1) ?? true);
    }

    // Closes the message's tabs, along with any group they would leave empty, except the one in the column given.
    // That column is asked for again after every close, as closing a group renumbers the groups after it.
    private async closeTabs(keptColumn?: () => number) {
        for (let attempt = 0; attempt < 5; attempt++) {
            const kept = keptColumn?.();
            const tab = this.tabs().find((candidate) => candidate.group.viewColumn !== kept);
            if (!tab) {
                return;
            }
            if (tab.group.tabs.length === 1) {
                await window.tabGroups.close(tab.group, true);
            } else {
                await window.tabGroups.close(tab, true);
            }
        }
    }
}
