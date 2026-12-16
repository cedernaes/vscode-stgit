import * as assert from "assert";
import { execFileSync } from "child_process";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import { messageScheme } from "@/message-editor";

// Up to 20 seconds: the webview of the StGit pane can take that long to load on a busy machine
async function until(what: string, condition: () => boolean) {
    for (let attempt = 0; attempt < 400; attempt++) {
        if (condition()) {
            return;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.fail(`timed out waiting until ${what}`);
}

const allTabs = () => vscode.window.tabGroups.all.flatMap((group) => group.tabs);
const describeGroups = () => vscode.window.tabGroups.all.map((group) => `${group.viewColumn}: ${group.tabs.map((tab) => tab.label).join(", ")}`).join(" | ");
const messageTabs = () => allTabs().filter((tab) => tab.input instanceof vscode.TabInputText && tab.input.uri.scheme === messageScheme);

suite("Writing commit messages", function () {
    this.timeout(30000);
    let dir: string;
    let groups: number;
    // Errors include what was printed to stderr, so keep it out of the test output
    const run = (command: string, ...args: string[]) => execFileSync(command, args, { cwd: dir, encoding: "utf8", stdio: "pipe" });
    const topSubject = () => run("git", "log", "-1", "--format=%s").trim();

    suiteSetup(async () => {
        await vscode.commands.executeCommand("workbench.action.closeAllEditors");
        // Empty groups survive closing all editors, and VS Code keeps the layout from the last run
        await vscode.commands.executeCommand("vscode.setEditorLayout", { orientation: 0, groups: [{}] });
        dir = await fs.mkdtemp(path.join(os.tmpdir(), "stgit-message-"));
        run("git", "init", "-q");
        run("git", "config", "user.name", "Test");
        run("git", "config", "user.email", "test@example.org");
        await fs.writeFile(path.join(dir, "file.txt"), "content\n");
        run("git", "add", ".");
        run("git", "commit", "-qm", "initial");
        run("stg", "init");
        // The pane opens on the repository of the active file
        await vscode.window.showTextDocument(vscode.Uri.file(path.join(dir, "file.txt")));
        await vscode.commands.executeCommand("stgit.open");
        await until("the StGit pane opens", () => allTabs().some((tab) => tab.input instanceof vscode.TabInputWebview));
        groups = vscode.window.tabGroups.all.length;
    });

    suiteTeardown(async () => {
        await vscode.commands.executeCommand("workbench.action.closeAllEditors");
        await fs.rm(dir, { recursive: true, force: true });
    });

    async function writeMessage(text: string): Promise<vscode.TextEditor> {
        await vscode.commands.executeCommand("stgit.createPatch");
        await until("the message editor opens", () => vscode.window.activeTextEditor?.document.uri.scheme === messageScheme);
        const editor = vscode.window.activeTextEditor!;
        assert.strictEqual(editor.document.languageId, "stgit-message");
        assert.strictEqual(vscode.window.tabGroups.all.length, groups + 1, `it opens in a group of its own: ${describeGroups()}`);
        // The template of `stg new`: the patch name, author and date, then room for the message, then help
        const lines = editor.document.getText().split("\n");
        assert.deepStrictEqual(lines.slice(0, 2), ["Patch:  ", "Author: Test <test@example.org>"]);
        assert.match(lines[2], /^Date: {3}\d{4}-\d\d-\d\d \d\d:\d\d:\d\d [+-]\d{4}$/);
        assert.match(lines[6], /^# Please enter the message for your patch/);
        assert.deepStrictEqual(editor.selection.active, new vscode.Position(4, 0), "the cursor starts where the message goes");
        await editor.edit((edit) => edit.insert(editor.selection.active, text));
        return editor;
    }

    test("Review mode follows the StGit selection in a side preview without taking focus", async () => {
        const toggleReview = () => vscode.commands.executeCommand("stgit.toggleReviewMode");
        const diff = () => vscode.window.visibleTextEditors.find((editor) => editor.document.uri.scheme === "stgit-diff");
        const activeTab = () => vscode.window.tabGroups.activeTabGroup.activeTab;
        const pane = activeTab();
        assert.ok(pane?.input instanceof vscode.TabInputWebview);
        run("stg", "new", "-m", "Review sample\n\nFull message body", "review-sample");
        const file = path.join(dir, "file.txt");
        let reviewing = false;
        try {
            await fs.writeFile(file, "reviewed contents\n");
            run("stg", "refresh");
            const sha = run("git", "rev-parse", "HEAD").trim();
            await fs.writeFile(file, "staged contents\n");
            run("git", "add", "file.txt");
            await vscode.commands.executeCommand("stgit.reload");

            await toggleReview();
            reviewing = true;
            await until("the staged diff opens", () => diff()?.document.getText().includes("+staged contents") === true);
            const side = diff()?.viewColumn;
            assert.notStrictEqual(side, pane.group.viewColumn);
            assert.strictEqual(activeTab(), pane);

            // Mark always advances; from the index the only patch is the next stop after wrapping.
            await vscode.commands.executeCommand("stgit.markPatch");
            await until("the commit diff replaces the staged diff", () => diff()?.document.uri.fragment === `sha=${sha}`);
            assert.match(diff()!.document.getText(), /\+reviewed contents/);
            assert.strictEqual(diff()?.viewColumn, side);
            assert.strictEqual(activeTab(), pane);
            assert.strictEqual(allTabs().filter((tab) => tab.input instanceof vscode.TabInputText && tab.input.uri.scheme === "stgit-diff").length, 1);
        } finally {
            if (reviewing) {
                await toggleReview();
            }
            const side = vscode.window.tabGroups.all.find((group) => group.viewColumn === diff()?.viewColumn);
            if (side && side !== pane.group) {
                await vscode.window.tabGroups.close(side, true);
            }
            run("git", "restore", "--staged", "--worktree", "file.txt");
            run("stg", "delete", "--", "review-sample");
        }
    });

    test("leaving Review mode closes its diff, and the group that it opened for it", async () => {
        const diffTabs = () => allTabs().filter((tab) => tab.input instanceof vscode.TabInputText && tab.input.uri.scheme === "stgit-diff");
        const pane = vscode.window.tabGroups.activeTabGroup.activeTab;
        assert.ok(pane?.input instanceof vscode.TabInputWebview);
        const before = vscode.window.tabGroups.all.length;
        let reviewing = false;
        try {
            await vscode.commands.executeCommand("stgit.toggleReviewMode");
            reviewing = true;
            await until("Review mode opens a diff", () => diffTabs().length === 1);
            assert.strictEqual(vscode.window.tabGroups.all.length, before + 1, `the diff opens in a group of its own: ${describeGroups()}`);

            await vscode.commands.executeCommand("stgit.toggleReviewMode");
            reviewing = false;
            assert.deepStrictEqual(diffTabs(), [], describeGroups());
            assert.strictEqual(vscode.window.tabGroups.all.length, before, describeGroups());
            assert.strictEqual(vscode.window.tabGroups.activeTabGroup.activeTab, pane, "the StGit pane keeps the focus");
        } finally {
            if (reviewing) {
                await vscode.commands.executeCommand("stgit.toggleReviewMode");
            }
            await vscode.window.tabGroups.close(diffTabs(), true);
        }
    });

    test("moves the cursor as a command asked while the webview of the pane was loading", async () => {
        const diff = () => vscode.window.visibleTextEditors.find((editor) => editor.document.uri.scheme === "stgit-diff");
        const pane = vscode.window.tabGroups.activeTabGroup;
        run("stg", "new", "-m", "Marked while loading", "marked-while-loading");
        let reviewing = false;
        try {
            await fs.writeFile(path.join(dir, "file.txt"), "marked contents\n");
            run("stg", "refresh");
            const sha = run("git", "rev-parse", "HEAD").trim();
            await vscode.commands.executeCommand("stgit.reload");
            await vscode.commands.executeCommand("stgit.toggleReviewMode");
            reviewing = true;
            await until("Review mode opens a diff", () => diff() !== undefined);
            // As when the pane moves to another group, VS Code loads its webview anew, and the mark comes before it has loaded
            await vscode.commands.executeCommand("workbench.action.webview.reloadWebviewAction");
            await vscode.commands.executeCommand("stgit.markPatch");
            await until("the diff of the marked patch opens", () => diff()?.document.uri.fragment === `sha=${sha}`);
        } finally {
            if (reviewing) {
                await vscode.commands.executeCommand("stgit.toggleReviewMode");
            }
            const side = vscode.window.tabGroups.all.find((group) => group.viewColumn === diff()?.viewColumn);
            if (side && side !== pane) {
                await vscode.window.tabGroups.close(side, true);
            }
            run("stg", "delete", "--", "marked-while-loading");
        }
    });

    test("takes the patch name and author from the template", async () => {
        const editor = await writeMessage("Named by hand");
        await editor.edit((edit) => {
            edit.insert(new vscode.Position(0, "Patch:  ".length), "my-name");
            edit.replace(editor.document.lineAt(1).range, "Author: Someone Else <else@example.org>");
        });
        await vscode.commands.executeCommand("stgit.submitComment");
        await until("the patch is created", () => topSubject() === "Named by hand");
        assert.strictEqual(run("stg", "top").trim(), "my-name");
        assert.strictEqual(run("git", "log", "-1", "--format=%an <%ae>").trim(), "Someone Else <else@example.org>");
        assert.strictEqual(run("git", "log", "-1", "--format=%B").trim(), "Named by hand", "the help is left out");
        await until("the message editor is gone", () => !messageTabs().length);
    });

    test("closes without creating a patch when there is no message, like stg new", async () => {
        const top = run("stg", "top").trim();
        await writeMessage("");
        await vscode.commands.executeCommand("stgit.submitComment");
        await until("the message editor is gone", () => !messageTabs().length);
        await new Promise((resolve) => setTimeout(resolve, 1000));
        assert.strictEqual(run("stg", "top").trim(), top);
    });

    test("closes when StGit fails, leaving the work tree alone", async () => {
        const series = run("stg", "series");
        await fs.writeFile(path.join(dir, "file.txt"), "changed\n");
        const editor = await writeMessage("Invalid name");
        await editor.edit((edit) => edit.insert(new vscode.Position(0, "Patch:  ".length), "bad..name"));
        await vscode.commands.executeCommand("stgit.submitComment");
        await until("the message editor is gone", () => !messageTabs().length);
        await new Promise((resolve) => setTimeout(resolve, 1000));
        assert.strictEqual(run("stg", "series"), series);
        // Refreshing after a failed `stg new` would have put the change in the previous patch
        assert.strictEqual(run("git", "diff", "--name-only").trim(), "file.txt");
        run("git", "checkout", "file.txt");
    });

    test("commits the message written in the editor, saved or not", async () => {
        await writeMessage("Written in a text editor\n\nWith a body");
        await vscode.commands.executeCommand("stgit.submitComment");
        await until("the patch is created", () => topSubject() === "Written in a text editor");
        assert.strictEqual(run("git", "log", "-1", "--format=%b").trim(), "With a body");
        await until("the message editor and its group are gone", () => !messageTabs().length && vscode.window.tabGroups.all.length === groups);
    });

    test("commits a saved message when its editor is closed, like git commit", async () => {
        const editor = await writeMessage("Saved and closed");
        await editor.document.save();
        await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
        await until("the patch is created", () => topSubject() === "Saved and closed");
        await until("the group is gone", () => vscode.window.tabGroups.all.length === groups);
    });

    test("cancels when the editor is closed without saving", async () => {
        await writeMessage("Never saved");
        await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
        await until("the message editor and its group are gone", () => !messageTabs().length && vscode.window.tabGroups.all.length === groups);
        // Long enough for a patch that was going to be created
        await new Promise((resolve) => setTimeout(resolve, 1000));
        // The series is not compared as a whole: the refresh after the previous patch may still show its temporary patch
        assert.doesNotMatch(run("stg", "series"), /never-saved/);
        assert.strictEqual(topSubject(), "Saved and closed");
    });

    test("asks before discarding a changed message, and keeps it unless told to discard it", async () => {
        // The question is modal, so it is answered by a stand-in
        const window = vscode.window as { showWarningMessage: (message: string, ...rest: unknown[]) => Thenable<unknown> };
        const showWarningMessage = window.showWarningMessage;
        const asked: string[] = [];
        let answer: string | undefined;
        window.showWarningMessage = async (message) => {
            asked.push(message);
            return answer;
        };
        try {
            await vscode.commands.executeCommand("stgit.createPatch");
            await until("the message editor opens", () => vscode.window.activeTextEditor?.document.uri.scheme === messageScheme);
            await vscode.commands.executeCommand("stgit.cancel");
            await until("the unchanged message editor is gone", () => !messageTabs().length);
            assert.deepStrictEqual(asked, [], "an unchanged message closes without asking");

            await writeMessage("Changed and cancelled");
            await vscode.commands.executeCommand("stgit.cancel");
            assert.deepStrictEqual(asked, ["Close the commit message editor? Unsaved changes may be lost."]);
            assert.strictEqual(messageTabs().length, 1, "dismissing the question keeps the message");

            answer = "Discard and Close";
            await vscode.commands.executeCommand("stgit.cancel");
            assert.strictEqual(asked.length, 2);
            await until("the discarded message editor and its group are gone", () => !messageTabs().length && vscode.window.tabGroups.all.length === groups);
        } finally {
            window.showWarningMessage = showWarningMessage;
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
        assert.doesNotMatch(run("stg", "series"), /changed-and-cancelled/);
    });

    test("opens in the configured group and refocuses an existing pane in place", async () => {
        const config = vscode.workspace.getConfiguration("stgit");
        const previous = config.inspect<string>("openLocation")?.globalValue;
        const file = vscode.Uri.file(path.join(dir, "file.txt"));
        const paneTabs = () => allTabs().filter((tab) => tab.input instanceof vscode.TabInputWebview && tab.label === "StGit");
        try {
            for (const [location, expected, groups] of [
                [undefined, 2, 2],
                ["current", 2, 2],
                ["group1", 1, 2],
                ["group2", 2, 2],
                ["group3", 3, 3],
                ["group4", 4, 4],
                ["group5", 5, 5],
                ["group6", 6, 6],
                ["group7", 7, 7],
                ["group8", 8, 8],
                ["group9", 9, 9],
                ["group4", 3, 2],
                ["beside", 3, 2],
                ["leftmost", 1, 2],
                ["rightmost", 2, 2],
            ] as const) {
                await vscode.commands.executeCommand("workbench.action.closeAllEditors");
                await vscode.commands.executeCommand("vscode.setEditorLayout", { orientation: 0, groups: Array.from({ length: groups }, () => ({})) });
                await vscode.window.showTextDocument(file, { viewColumn: vscode.ViewColumn.Two, preview: false });
                await config.update("openLocation", location, vscode.ConfigurationTarget.Global);
                await vscode.commands.executeCommand("stgit.open");
                await until(`${location} pane opens`, () => paneTabs().length === 1);
                assert.strictEqual(paneTabs()[0].group.viewColumn, expected, location);

                await config.update("openLocation", "group1", vscode.ConfigurationTarget.Global);
                await vscode.window.showTextDocument(file, { viewColumn: vscode.ViewColumn.One, preview: false });
                await vscode.commands.executeCommand("stgit.open");
                await until(`${location} pane is focused`, () => paneTabs()[0]?.isActive);
                assert.strictEqual(paneTabs().length, 1, location);
                assert.strictEqual(paneTabs()[0].group.viewColumn, expected, location);
            }
        } finally {
            await config.update("openLocation", previous, vscode.ConfigurationTarget.Global);
        }
    });
});
