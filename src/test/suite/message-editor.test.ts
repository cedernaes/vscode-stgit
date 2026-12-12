import * as assert from "assert";
import * as vscode from "vscode";
import { EditorLayout, addColumnOnRight, isStackedBelow } from "../../editor-layout";
import type { TestApi } from "../../extension";
import { type MessageEditor, paneViewColumn } from "../../message-editor";

const layout = () => vscode.commands.executeCommand<EditorLayout>("vscode.getEditorLayout");
const allTabs = () => vscode.window.tabGroups.all.flatMap((group) => group.tabs);

// The editor groups and their tabs, to tell what went wrong
async function describe(): Promise<string> {
    const groups = vscode.window.tabGroups.all.map((group) => {
        const tabs = group.tabs.map((tab) => {
            const input = tab.input instanceof vscode.TabInputWebview ? `webview:${tab.input.viewType}` : tab.label;
            return `${input}${tab.isActive ? "*" : ""}`;
        });
        return `${group.viewColumn}${group.isActive ? " (active)" : ""}: ${tabs.join(", ")}`;
    });
    return `${groups.join(" | ")}; layout ${JSON.stringify(await layout())}`;
}

async function until(what: string, condition: () => boolean | Promise<boolean>) {
    for (let attempt = 0; attempt < 100; attempt++) {
        if (await condition()) {
            return;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.fail(`timed out waiting until ${what}: ${await describe()}`);
}

// Documents that close without asking to be saved
const blank = () => vscode.workspace.openTextDocument({ language: "plaintext" });

suite("Commit message editor", function () {
    this.timeout(20000);
    let extension: TestApi;
    let panel: vscode.WebviewPanel;
    let editor: MessageEditor;
    let closes: string[];

    const messageTabs = () => allTabs().filter((tab) => tab.input instanceof vscode.TabInputText && tab.input.uri.toString() === editor.uri.toString());
    // Exactly one message tab, in front, in the group right under the pane
    const docked = async () => {
        const tabs = messageTabs();
        const pane = paneViewColumn(panel)!;
        return tabs.length === 1 && tabs[0].isActive && tabs[0].group.viewColumn === pane + 1 && !!isStackedBelow(await layout(), pane - 1);
    };

    suiteSetup(async () => {
        extension = await vscode.extensions.getExtension<TestApi>("cedernaes.stgit-revived")!.activate();
    });

    setup(async () => {
        await vscode.commands.executeCommand("workbench.action.closeAllEditors");
        // Empty groups survive closing all editors, and VS Code keeps the layout from the last run
        await vscode.commands.executeCommand("vscode.setEditorLayout", { orientation: 0, groups: [{}] });
        closes = [];
        panel = vscode.window.createWebviewPanel("stgit", "StGit", vscode.ViewColumn.One, {});
        // Diffs and files the person opens, to the right of the pane
        await vscode.window.showTextDocument(await blank(), { viewColumn: vscode.ViewColumn.Beside, preview: false });
        panel.reveal(vscode.ViewColumn.One, false);
        await until("the pane is active", () => panel.active);
        // The webview takes the focus a moment after it is revealed
        await new Promise((resolve) => setTimeout(resolve, 300));
        editor = new extension.MessageEditor("Subject\n\nBody\n", panel, (saved) => closes.push(saved), 2);
        await editor.open();
    });

    teardown(async () => {
        await editor.close();
        panel.dispose();
        await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    });

    test("opens as a focused StGit message editor right under the StGit pane", async () => {
        assert.ok(await docked(), await describe());
        assert.strictEqual(vscode.window.activeTextEditor?.document.uri.toString(), editor.uri.toString());
        assert.strictEqual(vscode.window.activeTextEditor?.document.languageId, "stgit-message");
        assert.strictEqual(editor.text, "Subject\n\nBody\n");
        assert.deepStrictEqual(vscode.window.activeTextEditor?.selection.active, new vscode.Position(2, 0), "the cursor starts on the line given");
        assert.strictEqual(vscode.window.tabGroups.all.length, 3);
    });

    test("other editors do not open in the message editor's group", async () => {
        const shown = await vscode.window.showTextDocument(await blank(), { preview: false });
        assert.notStrictEqual(shown.viewColumn, editor.viewColumn, await describe());
        await until("the message editor is still in its place", docked);
    });

    test("comes back under the pane when moved to another group", async () => {
        const cursor = new vscode.Selection(2, 2, 2, 2);
        vscode.window.activeTextEditor!.selection = cursor;
        await vscode.commands.executeCommand("workbench.action.moveEditorToRightGroup");
        await until("the message editor is back under the pane", docked);
        assert.strictEqual(vscode.window.tabGroups.all.length, 3, "no group is left behind");
        assert.deepStrictEqual(closes, [], "moving is not closing");
        // The pane is focused to split it, and its webview takes the focus once more a moment later
        await until("the person can keep typing in it", () => vscode.window.activeTextEditor?.document.uri.toString() === editor.uri.toString());
        assert.deepStrictEqual(vscode.window.activeTextEditor?.selection, cursor, "where they left off");
    });

    test("comes back to the front when another tab covers it", async () => {
        await vscode.window.showTextDocument(await blank(), { viewColumn: editor.viewColumn, preview: false });
        await until("the message tab is in front again", docked);
    });

    test("follows the StGit pane to another group", async () => {
        const other = vscode.window.tabGroups.all.find((group) => group.viewColumn === vscode.ViewColumn.Three)!.tabs[0].label;
        panel.reveal(vscode.ViewColumn.Three, false);
        const paneGroup = () => vscode.window.tabGroups.all.find((group) => group.viewColumn === paneViewColumn(panel));
        await until("the message editor is under the moved pane", async () => !!paneGroup()?.tabs.some((tab) => tab.label === other) && (await docked()));
        // Handing the focus back to the pane is the last step
        await until("the focus is back in the pane that was moved", () => panel.active);
    });

    test("stays under the pane when diffs get a column of their own", async () => {
        // The order of tabGroups.all is not the view column order
        const column = (viewColumn: number) => vscode.window.tabGroups.all.find((group) => group.viewColumn === viewColumn)!;
        await vscode.window.tabGroups.close(column(3));
        await until("only the pane and the message editor are left", async () => vscode.window.tabGroups.all.length === 2 && (await docked()));
        await vscode.commands.executeCommand("vscode.setEditorLayout", addColumnOnRight(await layout()));
        assert.strictEqual(vscode.window.tabGroups.all.length, 3, await describe());
        assert.ok(await docked(), await describe());
        assert.strictEqual(column(3).tabs.length, 0, "the new column is on the right and empty");
    });

    test("closing it reports what was last saved", async () => {
        const text = vscode.window.activeTextEditor!;
        await text.edit((edit) => edit.insert(new vscode.Position(0, 0), "Saved "));
        await text.document.save();
        await text.edit((edit) => edit.insert(new vscode.Position(0, 0), "Unsaved "));
        await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
        await until("the close is reported", () => closes.length > 0);
        assert.deepStrictEqual(closes, ["Saved Subject\n\nBody\n"]);
        assert.strictEqual(vscode.window.tabGroups.all.length, 2, "the message editor's group goes with it");
    });

    test("closes without asking about unsaved changes", async () => {
        const text = vscode.window.activeTextEditor!;
        assert.strictEqual(text?.document.uri.toString(), editor.uri.toString(), await describe());
        await text.edit((edit) => edit.insert(new vscode.Position(0, 0), "Unsaved "));
        assert.strictEqual(editor.text, "Unsaved Subject\n\nBody\n");
        await editor.close();
        assert.strictEqual(messageTabs().length, 0);
        assert.strictEqual(vscode.window.tabGroups.all.length, 2);
        assert.deepStrictEqual(closes, [], "closing it from StGit is not the person closing it");
    });
});
