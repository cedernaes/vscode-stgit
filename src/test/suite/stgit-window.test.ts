import * as assert from "assert";
import { execFileSync } from "child_process";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import * as vscode from "vscode";
import type { TestApi } from "@/extension";
import { messageScheme } from "@/message-editor";
import { templateMessage } from "@/patch-template";
import type { StGitViewState } from "@/stgit-webview";

type Selection = StGitViewState["selected"];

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

// What the StGit window does to a repository of its own, with the commands its keys run
suite("The StGit window", function () {
    this.timeout(30000);
    let dir: string;
    let api: TestApi;
    // Errors include what was printed to stderr, so keep it out of the test output
    const run = (command: string, ...args: string[]) => execFileSync(command, args, { cwd: dir, encoding: "utf8", stdio: "pipe" });
    const view = () => api.stgitWindow.viewState();

    // Moves the cursor to a row, or a file of a row, once the window lists it
    async function moveCursor(selection: Selection) {
        const listed = () =>
            view()?.rows.some((row) => row.id === selection.patchId && (selection.path === undefined || row.files.some((file) => file.path === selection.path))) ?? false;
        await vscode.commands.executeCommand("stgit.reload");
        // Until then, it can still list a row of the same name that a test before this one had
        await until("the window has reloaded", () => view()?.loading === false);
        await until(`the window lists ${JSON.stringify(selection)}`, listed);
        api.stgitWindow.moveCursor(selection);
        await until(`the cursor is on ${JSON.stringify(selection)}`, () => view()?.selected.patchId === selection.patchId && view()?.selected.path === selection.path);
    }

    // Runs a command, answering the modal questions it asks, which a test can't click, and returns the questions
    async function answering(answer: string | undefined | ((question: string) => string | undefined), command: string): Promise<string[]> {
        const window = vscode.window as { showWarningMessage: (message: string, ...rest: unknown[]) => Thenable<unknown> };
        const showWarningMessage = window.showWarningMessage;
        const asked: string[] = [];
        window.showWarningMessage = async (message) => {
            asked.push(message);
            return typeof answer === "function" ? answer(message) : answer;
        };
        try {
            await vscode.commands.executeCommand(command);
        } finally {
            window.showWarningMessage = showWarningMessage;
        }
        return asked;
    }

    // Runs a command, picking from the quick pick it shows as a test can't, and returns the items it offered
    async function picking<T = string>(pick: (items: T[]) => T | T[] | undefined, command: string | (() => Thenable<unknown>)): Promise<T[]> {
        const window = vscode.window as { showQuickPick: (items: unknown, ...rest: unknown[]) => Thenable<unknown> };
        const showQuickPick = window.showQuickPick;
        let offered: T[] = [];
        window.showQuickPick = async (items) => {
            offered = (await items) as T[];
            return pick(offered);
        };
        try {
            await (typeof command === "string" ? vscode.commands.executeCommand(command) : command());
        } finally {
            window.showQuickPick = showQuickPick;
        }
        return offered;
    }

    // Runs a command, typing in the input box it shows as a test can't, and returns the options it showed the box with
    async function typing(type: (options: vscode.InputBoxOptions) => string | undefined, command: string): Promise<vscode.InputBoxOptions | undefined> {
        const window = vscode.window as { showInputBox: (options?: vscode.InputBoxOptions) => Thenable<string | undefined> };
        const showInputBox = window.showInputBox;
        let shown: vscode.InputBoxOptions | undefined;
        window.showInputBox = async (options) => {
            shown = options;
            return type(options ?? {});
        };
        try {
            await vscode.commands.executeCommand(command);
        } finally {
            window.showInputBox = showInputBox;
        }
        return shown;
    }

    suiteSetup(async () => {
        await vscode.commands.executeCommand("workbench.action.closeAllEditors");
        await vscode.commands.executeCommand("vscode.setEditorLayout", { orientation: 0, groups: [{}] });
        dir = await fs.mkdtemp(path.join(os.tmpdir(), "stgit-window-"));
        run("git", "init", "-q");
        run("git", "config", "user.name", "Test");
        run("git", "config", "user.email", "test@example.org");
        await fs.writeFile(path.join(dir, "file.txt"), "content\n");
        run("git", "add", ".");
        run("git", "commit", "-qm", "initial");
        run("stg", "init");
        api = await vscode.extensions.getExtension<TestApi>("cedernaes.stgit-revived")!.activate();
        // The pane opens on the repository of the active file
        await vscode.window.showTextDocument(vscode.Uri.file(path.join(dir, "file.txt")));
        await vscode.commands.executeCommand("stgit.open");
        await until("the StGit pane opens", () => allTabs().some((tab) => tab.input instanceof vscode.TabInputWebview));
    });

    suiteTeardown(async () => {
        await vscode.commands.executeCommand("workbench.action.closeAllEditors");
        await fs.rm(dir, { recursive: true, force: true });
    });

    teardown(() => {
        // Each test starts from a clean work tree
        run("git", "reset", "-q", "--hard");
        run("git", "clean", "-qfd");
    });

    test("moves its cursor to a file of the work tree", async () => {
        await fs.writeFile(path.join(dir, "file.txt"), "changed\n");
        await moveCursor({ patchId: "W:", path: "file.txt" });
        assert.deepStrictEqual(view()?.selected, { patchId: "W:", path: "file.txt" });
    });

    test("reverts nothing of a staged file that has unstaged changes too", async () => {
        const file = path.join(dir, "file.txt");
        await fs.writeFile(file, "staged\n");
        run("git", "add", "file.txt");
        await fs.writeFile(file, "staged, then edited\n");
        await moveCursor({ patchId: "I:", path: "file.txt" });
        await vscode.commands.executeCommand("stgit.revertChanges");
        assert.strictEqual(await fs.readFile(file, "utf8"), "staged, then edited\n");
        assert.strictEqual(run("git", "show", ":file.txt"), "staged\n");
    });

    test("asks before reverting a file, and reverts it only if told to", async () => {
        const file = path.join(dir, "file.txt");
        await fs.writeFile(file, "changed\n");
        await moveCursor({ patchId: "W:", path: "file.txt" });
        assert.deepStrictEqual(await answering(undefined, "stgit.revertChanges"), ["Revert the changes to file.txt?"]);
        assert.strictEqual(await fs.readFile(file, "utf8"), "changed\n");
        assert.deepStrictEqual(await answering("Revert", "stgit.revertChanges"), ["Revert the changes to file.txt?"]);
        assert.strictEqual(await fs.readFile(file, "utf8"), "content\n");
    });

    test("says that reverting a new staged file deletes it", async () => {
        await fs.writeFile(path.join(dir, "new.txt"), "new\n");
        run("git", "add", "new.txt");
        await moveCursor({ patchId: "I:", path: "new.txt" });
        assert.deepStrictEqual(await answering(undefined, "stgit.revertChanges"), ["Revert the staged changes to new.txt? It is a new file, so it will be deleted."]);
        assert.strictEqual(await fs.readFile(path.join(dir, "new.txt"), "utf8"), "new\n");
    });

    test("reverts the whole work tree while untracked files are shown, and leaves them alone", async () => {
        await fs.writeFile(path.join(dir, "file.txt"), "changed\n");
        await fs.writeFile(path.join(dir, "untracked.txt"), "untracked\n");
        await vscode.commands.executeCommand("stgit.toggleShowingUnknown");
        try {
            await moveCursor({ patchId: "W:", path: "untracked.txt" });
            await moveCursor({ patchId: "W:" });
            assert.deepStrictEqual(await answering("Revert", "stgit.revertChanges"), ["Revert all changes in the work tree, to 1 file?"]);
            assert.strictEqual(await fs.readFile(path.join(dir, "file.txt"), "utf8"), "content\n");
            assert.strictEqual(await fs.readFile(path.join(dir, "untracked.txt"), "utf8"), "untracked\n");
        } finally {
            await vscode.commands.executeCommand("stgit.toggleShowingUnknown");
        }
    });

    test("reverts an untracked file by moving it to the trash", async () => {
        const file = path.join(dir, "untracked.txt");
        await fs.writeFile(file, "untracked\n");
        await vscode.commands.executeCommand("stgit.toggleShowingUnknown");
        try {
            await moveCursor({ patchId: "W:", path: "untracked.txt" });
            assert.deepStrictEqual(await answering(undefined, "stgit.revertChanges"), ["Move untracked.txt to the trash?"]);
            assert.strictEqual(await fs.readFile(file, "utf8"), "untracked\n");
            // Where there is no trash, it asks to delete the file for good instead
            await answering((question) => (question.startsWith("Move") ? "Move to Trash" : "Delete"), "stgit.revertChanges");
            await assert.rejects(fs.access(file));
        } finally {
            await vscode.commands.executeCommand("stgit.toggleShowingUnknown");
        }
    });

    test("switches to another branch with the uncommitted changes", async () => {
        const branch = run("git", "branch", "--show-current").trim();
        run("git", "branch", "other");
        try {
            await fs.writeFile(path.join(dir, "file.txt"), "changed\n");
            await moveCursor({ patchId: "W:", path: "file.txt" });
            await picking(() => "other", "stgit.switchBranch");
            assert.strictEqual(run("git", "branch", "--show-current").trim(), "other");
            assert.strictEqual(await fs.readFile(path.join(dir, "file.txt"), "utf8"), "changed\n");
        } finally {
            run("git", "switch", "-q", "--discard-changes", branch);
            run("git", "branch", "-q", "-D", "other");
        }
    });

    test("creates a branch from the list of Shift+B, with the uncommitted changes", async () => {
        const branch = run("git", "branch", "--show-current").trim();
        try {
            await fs.writeFile(path.join(dir, "file.txt"), "changed\n");
            await moveCursor({ patchId: "W:", path: "file.txt" });
            const offered = await picking(
                (items) => items[0],
                () => typing(() => "created", "stgit.switchBranch"),
            );
            assert.match(offered[0], /Create new branch/);
            assert.strictEqual(run("git", "branch", "--show-current").trim(), "created");
            assert.strictEqual(await fs.readFile(path.join(dir, "file.txt"), "utf8"), "changed\n");
            assert.strictEqual(run("stg", "series"), "", "the branch has a stack of its own");
        } finally {
            run("git", "switch", "-q", "--discard-changes", branch);
            run("stg", "branch", "--delete", "--force", "created");
        }
    });

    test("offers to merge uncommitted changes that clash with the other branch", async () => {
        const branch = run("git", "branch", "--show-current").trim();
        const lines = path.join(dir, "lines.txt");
        // Two branches that change different lines of a file
        run("git", "switch", "-q", "-c", "lines");
        await fs.writeFile(lines, "1\n2\n3\n4\n5\n");
        run("git", "add", "lines.txt");
        run("git", "commit", "-qm", "lines");
        run("git", "switch", "-q", "-c", "other");
        await fs.writeFile(lines, "1\n2\n3\n4\nfive\n");
        run("git", "commit", "-qam", "five");
        run("git", "switch", "-q", "lines");
        try {
            await fs.writeFile(lines, "one\n2\n3\n4\n5\n");
            await moveCursor({ patchId: "W:", path: "lines.txt" });
            let asked: string[] = [];
            await picking(
                () => "other",
                async () => (asked = await answering("Switch and Merge", "stgit.switchBranch")),
            );
            assert.deepStrictEqual(asked, ["Your uncommitted changes clash with other. Switch and merge them into it?"]);
            assert.strictEqual(run("git", "branch", "--show-current").trim(), "other");
            assert.strictEqual(await fs.readFile(lines, "utf8"), "one\n2\n3\n4\nfive\n");
        } finally {
            run("git", "switch", "-q", "--discard-changes", branch);
            run("git", "branch", "-q", "-D", "lines", "other");
        }
    });

    test("opens a file as a patch has it", async () => {
        run("stg", "new", "-m", "In a patch", "in-a-patch");
        try {
            await fs.writeFile(path.join(dir, "file.txt"), "in the patch\n");
            run("stg", "refresh");
            await fs.writeFile(path.join(dir, "file.txt"), "in the work tree\n");
            await moveCursor({ patchId: "P:in-a-patch" });
            await vscode.commands.executeCommand("stgit.toggleExpand");
            await moveCursor({ patchId: "P:in-a-patch", path: "file.txt" });
            await vscode.commands.executeCommand("stgit.openFileInPatch");
            await until("the file opens", () => vscode.window.activeTextEditor?.document.uri.scheme === "stgit-blob");
            const document = vscode.window.activeTextEditor!.document;
            assert.strictEqual(document.getText(), "in the patch\n");
            assert.strictEqual(path.basename(document.uri.path), "file.txt");
            await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
        } finally {
            run("git", "reset", "-q", "--hard");
            run("stg", "delete", "--", "in-a-patch");
        }
    });

    test("pushes or pops as many patches as picked", async () => {
        type Item = vscode.QuickPickItem;
        run("stg", "new", "-m", "First", "first");
        run("stg", "new", "-m", "Second", "second");
        try {
            await moveCursor({ patchId: "P:second" });
            const offered = await picking<Item>((items) => items[0], "stgit.popPatchCount");
            assert.deepStrictEqual(
                offered.map((item) => [item.label, item.description]),
                [
                    ["All 2 patches", "leaving none applied"],
                    ["1 patch", "leaving first on top"],
                    ["2 patches", "leaving none applied"],
                ],
            );
            assert.strictEqual(run("stg", "series", "--applied", "--noprefix").trim(), "");
            await moveCursor({ patchId: "P:second" });
            await until("the window shows the patches popped", () => view()?.rows.find((row) => row.id === "P:second")?.kind === "-");
            await picking<Item>((items) => items.find((item) => item.label === "1 patch"), "stgit.pushPatchCount");
            assert.strictEqual(run("stg", "series", "--applied", "--noprefix").trim(), "first");
        } finally {
            run("stg", "delete", "--", "first", "second");
        }
    });

    test("shows one diff of a range from the marked patch, or the one at the cursor, to one picked from a list", async () => {
        type Item = vscode.QuickPickItem;
        const diff = () => vscode.window.visibleTextEditors.find((editor) => editor.document.uri.scheme === "stgit-diff")?.document;
        const offer = (items: Item[]) => items.map((item) => [item.label.replace(/^[0-9a-f]+ .*initial$/, "initial"), item.description]);
        for (const name of ["one", "two", "three"]) {
            run("stg", "new", "-m", name, name);
            await fs.writeFile(path.join(dir, `${name}.txt`), `${name}\n`);
            run("git", "add", `${name}.txt`);
            run("stg", "refresh", "--index");
        }
        run("stg", "new", "-m", "unapplied", "unapplied");
        run("stg", "pop", "unapplied");
        const [one, two, three] = ["one", "two", "three"].map((name) => run("stg", "id", name).trim());
        const initial = run("git", "rev-list", "--max-parents=0", "HEAD").trim();
        try {
            await moveCursor({ patchId: "P:one" });
            await vscode.commands.executeCommand("stgit.markPatch");
            await moveCursor({ patchId: "P:three" });
            const offered = await picking<Item>((items) => items[0], "stgit.showDiffRange");
            assert.deepStrictEqual(
                offer(offered),
                [
                    ["three", "three, at the cursor"],
                    ["initial", ""],
                    ["two", "two"],
                ],
                "the patch at the cursor comes first, and neither the marked nor the unapplied patch is offered",
            );
            await until("the diff of the range opens", () => diff()?.uri.fragment === `from=${one},to=${three}`);
            const text = diff()!.getText();
            assert.match(text, /3 files changed, 3 insertions/);
            for (const name of ["one", "two", "three"]) {
                assert.match(text, new RegExp(`^\\+${name}$`, "m"));
            }

            // From the first commit of the repository, which has no parent, to the marked patch
            await moveCursor({ patchId: `H:${initial}` });
            await picking<Item>((items) => items[0], "stgit.showDiffRange");
            await until("the diff from the first commit opens", () => diff()?.uri.fragment === `from=${initial},to=${one}`);
            assert.match(diff()!.getText(), /2 files changed, 2 insertions/);

            // With nothing marked, from the patch at the cursor
            await moveCursor({ patchId: "P:one" });
            await vscode.commands.executeCommand("stgit.unmarkPatch");
            await moveCursor({ patchId: "P:three" });
            const fromCursor = await picking<Item>((items) => items.find((item) => item.label === "two"), "stgit.showDiffRange");
            assert.deepStrictEqual(offer(fromCursor), [
                ["initial", ""],
                ["one", "one"],
                ["two", "two"],
            ]);
            await until("the diff up to the patch at the cursor opens", () => diff()?.uri.fragment === `from=${two},to=${three}`);

            for (const patchId of ["P:one", "P:two"]) {
                await moveCursor({ patchId });
                await vscode.commands.executeCommand("stgit.markPatch");
            }
            await until("both patches are marked", () => view()?.rows.filter((row) => row.marked).length === 2);
            assert.deepStrictEqual(await picking<Item>((items) => items[0], "stgit.showDiffRange"), [], "two marked patches are no range to pick an end for");
        } finally {
            await vscode.commands.executeCommand("workbench.action.closeEditorsInOtherGroups");
            run("stg", "delete", "--", "one", "two", "three", "unapplied");
        }
    });

    test("squashes patches with the messages that stay checked, after editing them", async () => {
        for (const [name, message] of [
            ["one", "Add one\n\nWith a body"],
            ["two", "Add two"],
        ]) {
            run("stg", "new", "-m", message, name);
            await fs.writeFile(path.join(dir, `${name}.txt`), `${name}\n`);
            run("git", "add", `${name}.txt`);
            run("stg", "refresh", "--index");
        }
        try {
            for (const patchId of ["P:one", "P:two"]) {
                await moveCursor({ patchId });
                await vscode.commands.executeCommand("stgit.markPatch");
            }
            await until("both patches are marked", () => view()?.rows.filter((row) => row.marked).length === 2);
            const offered = await picking<vscode.QuickPickItem>((items) => [items[0]], "stgit.squashPatches");
            assert.deepStrictEqual(
                offered.map((item) => [item.label, item.description, item.picked]),
                [
                    ["Add one […]", "one", true],
                    ["Add two", "two", true],
                ],
            );
            await until("the message editor opens", () => vscode.window.activeTextEditor?.document.uri.scheme === messageScheme);
            assert.strictEqual(templateMessage(vscode.window.activeTextEditor!.document.getText()), "Add one\n\nWith a body");
            assert.strictEqual(view()?.editing?.kind, "squash");
            await vscode.commands.executeCommand("stgit.submitComment");
            assert.strictEqual(run("stg", "series", "--noprefix").trim(), "add-one");
            assert.strictEqual(run("git", "log", "-1", "--format=%B").trim(), "Add one\n\nWith a body");
            assert.deepStrictEqual(run("git", "diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD").trim().split("\n"), ["one.txt", "two.txt"]);
        } finally {
            run(
                "stg",
                "delete",
                "--",
                ...run("stg", "series", "--noprefix")
                    .trim()
                    .split("\n")
                    .filter((name) => name),
            );
        }
    });

    test("runs a StGit command that starts with the name of the patch at the cursor", async () => {
        run("stg", "new", "-m", "Old name", "old-name");
        try {
            await moveCursor({ patchId: "P:old-name" });
            const shown = await typing((options) => options.value!.replace("stg ", "stg rename ") + " new-name", "stgit.runStGitCommand");
            assert.strictEqual(shown?.value, "stg old-name");
            assert.deepStrictEqual(shown?.valueSelection, [4, 4]);
            assert.strictEqual(run("stg", "series", "--noprefix").trim(), "new-name");
        } finally {
            run("stg", "delete", "--", run("stg", "series", "--noprefix").trim());
        }
    });

    test("starts a Git command with the commit ID of the patch, and reports a command that fails", async () => {
        run("stg", "new", "-m", "A patch", "a-patch");
        const window = vscode.window as { showErrorMessage: (message: string, ...rest: unknown[]) => Thenable<unknown> };
        const showErrorMessage = window.showErrorMessage;
        const errors: string[] = [];
        window.showErrorMessage = async (message) => {
            errors.push(message);
            return undefined;
        };
        try {
            await moveCursor({ patchId: "P:a-patch" });
            const shown = await typing(() => undefined, "stgit.runGitCommand");
            assert.strictEqual(shown?.value, `git ${run("stg", "id", "a-patch").trim()}`);
            await typing(() => "stg no-such-command", "stgit.runStGitCommand");
            assert.strictEqual(errors.length, 1);
            assert.match(errors[0], /^error: .*no-such-command/);
        } finally {
            window.showErrorMessage = showErrorMessage;
            run("stg", "delete", "--", "a-patch");
        }
    });

    test("sends the names of patches, and toggles showing them", async () => {
        run("stg", "new", "-m", "A patch", "a-patch");
        try {
            await moveCursor({ patchId: "P:a-patch" });
            assert.strictEqual(view()?.rows.find((row) => row.id === "P:a-patch")?.name, "a-patch");
            assert.strictEqual(view()?.rows.find((row) => row.id === "W:")?.name, undefined);
            assert.strictEqual(view()?.view?.patchNames, false);
            await vscode.commands.executeCommand("stgit.toggleShowingPatchNames");
            assert.strictEqual(view()?.view?.patchNames, true);
            await vscode.commands.executeCommand("stgit.toggleShowingPatchNames");
            assert.strictEqual(view()?.view?.patchNames, false);
        } finally {
            run("stg", "delete", "--", "a-patch");
        }
    });

    test("lists ignored files while they are shown, and stages one with i", async () => {
        await fs.writeFile(path.join(dir, ".gitignore"), "*.log\nbuild/\n");
        await fs.writeFile(path.join(dir, "debug.log"), "ignored\n");
        await fs.mkdir(path.join(dir, "build"));
        await fs.writeFile(path.join(dir, "build", "output.txt"), "ignored\n");
        const ignored = () =>
            view()
                ?.rows.find((row) => row.id === "W:")
                ?.files.filter((file) => file.kind === "I")
                .map((file) => file.path);
        try {
            await moveCursor({ patchId: "W:" });
            assert.deepStrictEqual(ignored(), []);
            await vscode.commands.executeCommand("stgit.toggleShowingIgnored");
            await moveCursor({ patchId: "W:", path: "debug.log" });
            assert.deepStrictEqual(ignored(), ["build/", "debug.log"]);
            await vscode.commands.executeCommand("stgit.toggleChanges");
            assert.strictEqual(run("git", "diff", "--cached", "--name-only").trim(), "debug.log");
        } finally {
            if (view()?.view?.ignoredFiles) {
                await vscode.commands.executeCommand("stgit.toggleShowingIgnored");
            }
            run("git", "reset", "-q");
            await fs.rm(path.join(dir, "debug.log"));
            await fs.rm(path.join(dir, "build"), { recursive: true });
        }
    });

    test("moves the Index and Work Tree above the patches, below them, and back between them", async () => {
        run("stg", "new", "-m", "Applied", "applied");
        run("stg", "new", "-m", "Unapplied", "unapplied");
        run("stg", "pop");
        const order = () =>
            view()
                ?.rows.filter((row) => row.kind !== "H")
                .map((row) => row.id);
        try {
            await moveCursor({ patchId: "P:unapplied" });
            assert.deepStrictEqual(order(), ["P:applied", "I:", "W:", "P:unapplied"]);
            await vscode.commands.executeCommand("stgit.cycleIndexPosition");
            assert.deepStrictEqual(order(), ["P:applied", "P:unapplied", "I:", "W:"]);
            assert.strictEqual(view()?.view?.indexPosition, "bottom");
            await vscode.commands.executeCommand("stgit.cycleIndexPosition");
            assert.deepStrictEqual(order(), ["I:", "W:", "P:applied", "P:unapplied"]);
            await vscode.commands.executeCommand("stgit.cycleIndexPosition");
            assert.deepStrictEqual(order(), ["P:applied", "I:", "W:", "P:unapplied"]);
        } finally {
            run("stg", "delete", "--", "applied", "unapplied");
        }
    });

    test("opens the user guide in a panel of its own, once", async () => {
        const guides = () => allTabs().filter((tab) => tab.input instanceof vscode.TabInputWebview && tab.input.viewType.endsWith("stgitGuide"));
        await vscode.commands.executeCommand("stgit.openGuide");
        await until("the guide opens", () => guides().length === 1);
        assert.strictEqual(guides()[0].label, "StGit Guide");
        await vscode.commands.executeCommand("stgit.openGuide");
        assert.strictEqual(guides().length, 1, "opening it again shows the same panel");
        await vscode.window.tabGroups.close(guides());
    });

    test("opens Keyboard Shortcuts on a command, as a key of the guide asks", async () => {
        const shortcuts = () => allTabs().filter((tab) => tab.label === "Keyboard Shortcuts");
        await api.guide.openKeyboardShortcuts("stgit.refresh");
        await until("Keyboard Shortcuts opens", () => shortcuts().length === 1);
        await vscode.window.tabGroups.close(shortcuts());
    });
});
