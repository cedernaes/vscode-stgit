import * as assert from "assert";
import { readFileSync } from "fs";
import * as path from "path";
import * as vm from "vm";
import { buildSync } from "esbuild";
import { JSDOM } from "jsdom";
import * as runtime from "react/jsx-runtime";
import * as ts from "typescript";
import {
    isStGitWebviewMessage,
    nextMarkablePatchId,
    parseStGitWebviewState,
    reconcileStGitSelection,
    reconcileStGitViewState,
    stgitWebviewDevServerHtml,
    stgitWebviewHtml,
} from "@/stgit-webview";
import type { StGitChangeKind, StGitNavigation, StGitViewFile, StGitViewRow, StGitViewState, StGitWebviewMessage, StGitWebviewState } from "@/stgit-webview";
import { fileStatus, rowDescription } from "@/webview/describe";

async function until(condition: () => boolean) {
    for (let attempt = 0; attempt < 30; attempt++) {
        if (condition()) {
            return;
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.ok(condition(), "webview did not update in time");
}

function pressKey(dom: JSDOM, key: string, modifiers: KeyboardEventInit = {}): boolean {
    const target = dom.window.document.activeElement ?? dom.window.document.body;
    return !target.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers }));
}

suite("StGit view snapshots", () => {
    function snapshot(): StGitViewState {
        return {
            branch: "feature/snapshots",
            submodule: "",
            notice: "",
            noticeCommand: "",
            selected: { patchId: "+:patch-a" },
            selectionVersion: 0,
            loading: false,
            editing: { kind: "create" },
            review: null,
            fileCounts: {},
            rows: ["patch-a", "patch-b"].map((name) => ({
                id: `+:${name}`,
                kind: "+",
                status: "+",
                title: name,
                expanded: true,
                marked: false,
                empty: false,
                highlighted: false,
                files: ["first", "second"].map((file) => ({ path: `${name}/${file}.ts`, kind: "M", srcMode: "100644", destMode: "100644", highlighted: false })),
            })),
        };
    }

    test("cycles through applied and popped patches in pane order without stopping on other rows", () => {
        const rows = [
            { rowId: "H:commit", kind: "H" },
            { rowId: "P:first", kind: "+" },
            { rowId: "P:second", kind: "+" },
            { rowId: "I:", kind: "I" },
            { rowId: "W:", kind: "W" },
            { rowId: "P:last", kind: "-" },
        ];
        assert.strictEqual(nextMarkablePatchId(rows, "H:commit"), "P:first");
        assert.strictEqual(nextMarkablePatchId(rows, "P:first"), "P:second");
        assert.strictEqual(nextMarkablePatchId(rows, "P:second"), "P:last");
        assert.strictEqual(nextMarkablePatchId(rows, "W:"), "P:last");
        assert.strictEqual(nextMarkablePatchId(rows, "P:last"), "P:first");
    });

    test("wraps across trailing non-patch rows and does nothing without a patch", () => {
        const patch = { rowId: "P:only", kind: "+" };
        const nonPatches = [
            { rowId: "I:", kind: "I" },
            { rowId: "W:", kind: "W" },
        ];
        assert.strictEqual(nextMarkablePatchId([patch, ...nonPatches], "P:only"), "P:only");
        assert.strictEqual(nextMarkablePatchId(nonPatches, "I:"), undefined);
    });

    test("accepts the initial snapshot and reuses an identical cloned snapshot", () => {
        const previous = snapshot();
        assert.strictEqual(reconcileStGitViewState(null, previous), previous);
        assert.strictEqual(reconcileStGitViewState(previous, snapshot()), previous);
    });

    test("reuses a renamed or conflicted file whose destination and stages are unchanged", () => {
        const withMergeFiles = () => {
            const state = snapshot();
            state.rows[0].files = [
                { path: "old.ts", kind: "R", destination: { path: "new.ts", similarity: 91 }, srcMode: "100644", destMode: "100644", highlighted: false },
                { path: "both.ts", kind: "U", srcMode: "100644", destMode: "100644", stages: { base: false, ours: true, theirs: true }, highlighted: false },
            ];
            return state;
        };
        const previous = withMergeFiles();
        assert.strictEqual(reconcileStGitViewState(previous, withMergeFiles()), previous);

        const incoming = withMergeFiles();
        incoming.rows[0].files[0].destination!.similarity = 100;
        const next = reconcileStGitViewState(previous, incoming);
        assert.strictEqual(next.rows[0].files[0], incoming.rows[0].files[0]);
        assert.strictEqual(next.rows[0].files[1], previous.rows[0].files[1]);
    });

    test("reuses equal Review totals and keeps the rows when the totals change", () => {
        const reviewing = (addedLines: number): StGitViewState => ({
            ...snapshot(),
            review: { patchId: "+:patch-a", text: "Details", totals: { files: 1, addedLines, deletedLines: 0 } },
        });
        const previous = reviewing(4);
        assert.strictEqual(reconcileStGitViewState(previous, reviewing(4)), previous);

        const next = reconcileStGitViewState(previous, reviewing(5));
        assert.deepStrictEqual(next.review?.totals, { files: 1, addedLines: 5, deletedLines: 0 });
        assert.strictEqual(next.rows, previous.rows);
    });

    test("metadata-only updates preserve the table, selection and editing references", () => {
        const previous = snapshot();
        const incoming = { ...snapshot(), loading: true, branch: "feature/updated" };
        const next = reconcileStGitViewState(previous, incoming);
        assert.notStrictEqual(next, previous);
        assert.strictEqual(next.loading, true);
        assert.strictEqual(next.branch, incoming.branch);
        assert.strictEqual(next.rows, previous.rows);
        assert.strictEqual(next.selected, previous.selected);
        assert.strictEqual(next.editing, previous.editing);
    });

    test("a file update replaces only its file and ancestor references without mutating either snapshot", () => {
        const previous = snapshot();
        const incoming = snapshot();
        incoming.rows[0].files[0].kind = "A";
        const next = reconcileStGitViewState(previous, incoming);
        assert.notStrictEqual(next.rows, previous.rows);
        assert.notStrictEqual(next.rows[0], previous.rows[0]);
        assert.notStrictEqual(next.rows[0].files, previous.rows[0].files);
        assert.strictEqual(next.rows[0].files[0], incoming.rows[0].files[0]);
        assert.strictEqual(next.rows[0].files[1], previous.rows[0].files[1]);
        assert.strictEqual(next.rows[1], previous.rows[1]);
        assert.deepStrictEqual(previous, snapshot());
        assert.notStrictEqual(incoming.rows[1], previous.rows[1]);
        assert.deepStrictEqual(next, incoming);
    });

    test("reordering patches preserves their identities and reordering files preserves surviving file identities", () => {
        const previous = snapshot();
        const incoming = snapshot();
        incoming.rows.reverse();
        const reordered = reconcileStGitViewState(previous, incoming);
        assert.strictEqual(reordered.rows[0], previous.rows[1]);
        assert.strictEqual(reordered.rows[1], previous.rows[0]);

        incoming.rows[0].files.reverse();
        const next = reconcileStGitViewState(reordered, incoming);
        assert.strictEqual(next.rows[0].files[0], previous.rows[1].files[1]);
        assert.strictEqual(next.rows[0].files[1], previous.rows[1].files[0]);
        assert.strictEqual(next.rows[1], previous.rows[0]);
    });

    test("insertions and removals retain surviving patches and files", () => {
        const previous = snapshot();
        const incoming = snapshot();
        incoming.rows.unshift({ ...snapshot().rows[0], id: "+:patch-new" });
        incoming.rows[1].files.shift();
        const next = reconcileStGitViewState(previous, incoming);
        assert.strictEqual(next.rows.length, 3);
        assert.strictEqual(next.rows[0], incoming.rows[0]);
        assert.strictEqual(next.rows[1].files.length, 1);
        assert.strictEqual(next.rows[1].files[0], previous.rows[0].files[1]);
        assert.strictEqual(next.rows[2], previous.rows[1]);

        incoming.rows.splice(0, 2);
        const removed = reconcileStGitViewState(next, incoming);
        assert.strictEqual(removed.rows.length, 1);
        assert.strictEqual(removed.rows[0], previous.rows[1]);
    });

    test("selection and editing updates remain visible while rows are reused", () => {
        const previous = snapshot();
        const incoming = snapshot();
        incoming.selected = { patchId: "+:patch-b", path: "patch-b/first.ts" };
        incoming.editing = { kind: "edit" };
        const next = reconcileStGitViewState(previous, incoming);
        assert.strictEqual(next.rows, previous.rows);
        assert.strictEqual(next.selected, incoming.selected);
        assert.strictEqual(next.editing, incoming.editing);
        assert.strictEqual(reconcileStGitViewState(next, { ...incoming, editing: null }).editing, null);
    });

    test("file counts that arrive later replace only the counts", () => {
        const previous = { ...snapshot(), fileCounts: { "+:patch-a": 2 } };
        assert.strictEqual(reconcileStGitViewState(previous, { ...snapshot(), fileCounts: { "+:patch-a": 2 } }), previous);
        const incoming = { ...snapshot(), fileCounts: { "+:patch-a": 2, "+:patch-b": 5 } };
        const next = reconcileStGitViewState(previous, incoming);
        assert.strictEqual(next.fileCounts, incoming.fileCounts);
        assert.strictEqual(next.rows, previous.rows);
        assert.strictEqual(next.selected, previous.selected);
        assert.strictEqual(next.editing, previous.editing);
    });

    test("selection follows surviving row keys, not position or patch kind", () => {
        const previous = snapshot();
        const incoming = snapshot();
        const selected = { patchId: "+:patch-a", path: "patch-a/first.ts" };
        incoming.rows.reverse();
        incoming.rows[1].kind = "-";
        incoming.rows[1].files.reverse();
        assert.strictEqual(reconcileStGitSelection(selected, previous.rows, incoming.rows), selected);
    });

    test("a missing file falls back to a surviving neighbor, empty list or collapsed parent", () => {
        const previous = snapshot();
        const incoming = snapshot();
        const selected = { patchId: "+:patch-a", path: "patch-a/first.ts" };
        incoming.rows[0].files.shift();
        assert.deepStrictEqual(reconcileStGitSelection(selected, previous.rows, incoming.rows), { patchId: "+:patch-a", path: "patch-a/second.ts" });
        const lastRemoved = snapshot();
        lastRemoved.rows[0].files.pop();
        assert.deepStrictEqual(reconcileStGitSelection({ patchId: "+:patch-a", path: "patch-a/second.ts" }, previous.rows, lastRemoved.rows), selected);
        incoming.rows[0].expanded = false;
        assert.deepStrictEqual(reconcileStGitSelection(selected, previous.rows, incoming.rows), { patchId: "+:patch-a" });
        incoming.rows[0].expanded = true;
        incoming.rows[0].files = [];
        const emptyList = { patchId: "+:patch-a", emptyList: true } as const;
        assert.deepStrictEqual(reconcileStGitSelection(selected, previous.rows, incoming.rows), emptyList);
        assert.strictEqual(reconcileStGitSelection(emptyList, incoming.rows, incoming.rows), emptyList);
        assert.deepStrictEqual(reconcileStGitSelection(emptyList, incoming.rows, previous.rows), selected);
    });

    test("a missing patch chooses the next surviving header, then the previous one, with a safe empty view", () => {
        const { rows } = snapshot();
        assert.deepStrictEqual(reconcileStGitSelection({ patchId: rows[0].id, path: "patch-a/first.ts" }, rows, rows.slice(1)), { patchId: rows[1].id });
        assert.deepStrictEqual(reconcileStGitSelection({ patchId: rows[1].id }, rows, rows.slice(0, 1)), { patchId: rows[0].id });
        const selected = { patchId: "missing" };
        assert.strictEqual(reconcileStGitSelection(selected, rows, []), selected);
        assert.deepStrictEqual(reconcileStGitSelection(selected, [], [{ ...rows[0], id: "I:", kind: "I" }]), { patchId: "I:" });
    });

    test("saved webview state survives serialization and loses only the fields that cannot be trusted", () => {
        const saved: Required<StGitWebviewState> = {
            cursor: { selected: { patchId: "P:patch-a", path: "patch-a/first.ts" }, selectionVersion: 4 },
            scrollY: 140,
            reviewHeight: 180,
        };
        const { cursor, scrollY, reviewHeight } = saved;
        const onHeader = { selected: { patchId: "P:patch-a" }, selectionVersion: 4 };
        const onEmptyList = { selected: { patchId: "P:patch-a", emptyList: true }, selectionVersion: 4 };
        assert.deepStrictEqual(parseStGitWebviewState(JSON.parse(JSON.stringify(saved))), saved);
        assert.deepStrictEqual(parseStGitWebviewState({ cursor: onHeader }), { cursor: onHeader });
        assert.deepStrictEqual(parseStGitWebviewState({ cursor: onEmptyList }), { cursor: onEmptyList });
        assert.deepStrictEqual(parseStGitWebviewState({ cursor: { ...onEmptyList, selected: { ...onEmptyList.selected, path: "file.ts" } } }), {});
        assert.deepStrictEqual(parseStGitWebviewState(undefined), {});
        assert.deepStrictEqual(parseStGitWebviewState("scrollY"), {});
        assert.deepStrictEqual(parseStGitWebviewState({ scrollY: 60, filter: "from a newer version" }), { scrollY: 60 });
        assert.deepStrictEqual(parseStGitWebviewState({ ...saved, cursor: { selected: { patchId: 7 }, selectionVersion: 4 } }), { scrollY, reviewHeight });
        assert.deepStrictEqual(parseStGitWebviewState({ ...saved, cursor: { selected: cursor.selected } }), { scrollY, reviewHeight });
        assert.deepStrictEqual(parseStGitWebviewState({ ...saved, scrollY: "140" }), { cursor, reviewHeight });
        assert.deepStrictEqual(parseStGitWebviewState({ ...saved, reviewHeight: "180px" }), { cursor, scrollY });
        assert.deepStrictEqual(parseStGitWebviewState({ ...saved, reviewHeight: -1 }), { cursor, scrollY });
        // The commit message editor of older versions kept its caret and height here
        assert.deepStrictEqual(parseStGitWebviewState({ ...saved, composer: { selectionStart: 3, selectionEnd: 7, height: "260px" } }), saved);
    });

    test("accepts only messages from the web view that have the shape of their type", () => {
        const valid: StGitWebviewMessage[] = [
            { type: "ready" },
            { type: "reload" },
            { type: "cancel" },
            { type: "submit" },
            { type: "showMessage" },
            { type: "select", patchId: "P:patch-a", selectionVersion: 0 },
            { type: "select", patchId: "P:patch-a", path: "patch-a/first.ts", selectionVersion: 3 },
            { type: "select", patchId: "P:patch-a", emptyList: true, selectionVersion: 3 },
            { type: "setExpanded", patchId: "P:patch-a", expanded: false },
            { type: "fileMotion", patchId: "P:patch-a", motion: "previous", selectionVersion: 3 },
            { type: "setIndexPosition", position: "top" },
            { type: "command", command: "stgit.repair" },
        ];
        for (const message of valid) {
            assert.ok(isStGitWebviewMessage(JSON.parse(JSON.stringify(message))), JSON.stringify(message));
        }
        const invalid: unknown[] = [
            undefined,
            "ready",
            {},
            { type: "render" },
            { type: "select", patchId: "P:patch-a" },
            { type: "select", patchId: "P:patch-a", selectionVersion: -1 },
            { type: "select", patchId: "P:patch-a", selectionVersion: 1.5 },
            { type: "select", patchId: "P:patch-a", emptyList: true, path: "patch-a/first.ts", selectionVersion: 3 },
            { type: "setExpanded", patchId: "P:patch-a", expanded: "true" },
            { type: "fileMotion", patchId: "P:patch-a", motion: "up", selectionVersion: 3 },
            { type: "fileMotion", motion: "next", selectionVersion: 3 },
            { type: "setIndexPosition", position: "left" },
            { type: "command", command: "workbench.action.terminal.new" },
            { type: "command" },
        ];
        for (const message of invalid) {
            assert.ok(!isStGitWebviewMessage(message), JSON.stringify(message));
        }
    });
});

suite("StGit webview", () => {
    test("loads the compiled React bundle and stylesheet under a restrictive CSP", () => {
        const assetRoot = path.resolve(__dirname, "../../../out/webview");
        const script = readFileSync(path.join(assetRoot, "index.js"), "utf8");
        assert.doesNotThrow(() => new vm.Script(script));
        assert.ok(readFileSync(path.join(assetRoot, "index.css"), "utf8").includes(".loading"));
        const webview = {
            cspSource: "vscode-resource:",
            asWebviewUri: (uri: { toString(): string }) => uri,
        } as unknown as Parameters<typeof stgitWebviewHtml>[0];
        const assets = {
            script: { toString: () => "vscode-resource:/out/webview/index.js?v=1" },
            style: { toString: () => "vscode-resource:/out/webview/index.css?v=1" },
        } as Parameters<typeof stgitWebviewHtml>[1];
        const html = stgitWebviewHtml(webview, assets);
        assert.match(html, /default-src 'none'/);
        assert.match(html, /script-src vscode-resource:/);
        assert.match(html, /src="vscode-resource:.*index\.js\?v=1"/);
        assert.match(html, /href="vscode-resource:.*index\.css\?v=1"/);
        assert.doesNotMatch(html, /<script>.*<\/script>/s);
    });

    test("loads the webview from the dev server under a CSP that allows only the server and the nonce of its styles", () => {
        const html = stgitWebviewDevServerHtml("http://localhost:5180", "abc123");
        const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]*)"/)?.[1];
        assert.strictEqual(csp, "default-src 'none'; style-src 'nonce-abc123'; script-src http://localhost:5180; connect-src http://localhost:5180 ws://localhost:5180;");
        assert.match(html, /<meta property="csp-nonce" nonce="abc123">/);
        assert.match(html, /<script type="module" src="http:\/\/localhost:5180\/src\/webview\/dev\.ts"><\/script>/);
        assert.doesNotMatch(html, /<script[^>]*>[^<]/);
    });

    test("renders state safely and sends selection, commands and commit message actions", async () => {
        const dom = new JSDOM('<!DOCTYPE html><html><body><div id="root"></div></body></html>', {
            url: "https://stgit.test/",
            runScripts: "outside-only",
            pretendToBeVisual: true,
        });
        const style = dom.window.document.createElement("style");
        style.textContent = readFileSync(path.resolve(__dirname, "../../../out/webview/index.css"), "utf8");
        dom.window.document.head.append(style);
        const vscodeStyle = dom.window.document.createElement("style");
        vscodeStyle.textContent = "body, table, button, textarea { font-family: sans-serif; }";
        dom.window.document.head.append(vscodeStyle);
        const messages: unknown[] = [];
        let persistedScroll = 60;
        const restoredScroll: number[] = [];
        Object.defineProperty(dom.window, "scrollTo", { value: (_x: number, scrollY: number) => restoredScroll.push(scrollY) });
        const webviewApi = {
            postMessage: (message: unknown) => messages.push(JSON.parse(JSON.stringify(message))),
            getState: () => ({ scrollY: persistedScroll }),
            setState: (state: { scrollY: number }) => {
                persistedScroll = state.scrollY;
            },
        };
        (dom.window as unknown as { acquireVsCodeApi: () => typeof webviewApi }).acquireVsCodeApi = () => webviewApi;
        dom.window.HTMLElement.prototype.scrollIntoView = () => undefined;
        // jsdom gives a new document focus, but VS Code has yet to focus the newly opened webview.
        let focused = false;
        dom.window.document.hasFocus = () => focused;
        const script = readFileSync(path.resolve(__dirname, "../../../out/webview/index.js"), "utf8");
        try {
            dom.window.eval(script);
            await until(() => messages.some((message) => (message as { type: string }).type === "ready"));

            const state: StGitViewState = {
                branch: "feature/<branch>",
                submodule: "",
                notice: "",
                noticeCommand: "",
                selected: { patchId: "+:patch" },
                selectionVersion: 0,
                loading: true,
                editing: null,
                review: null,
                fileCounts: {},
                rows: [
                    {
                        id: "+:patch",
                        kind: "+",
                        status: "+",
                        title: "<img src=x onerror=alert(1)>",
                        expanded: true,
                        marked: false,
                        empty: false,
                        highlighted: false,
                        files: [{ path: "file-a", kind: "M", srcMode: "100644", destMode: "100644", highlighted: false }],
                    },
                    {
                        id: "I:",
                        kind: "I",
                        title: "",
                        expanded: true,
                        marked: false,
                        empty: false,
                        highlighted: false,
                        files: [{ path: "old-name", kind: "R", destination: { path: "new-name", similarity: 100 }, srcMode: "100644", destMode: "100644", highlighted: false }],
                    },
                    {
                        id: "W:",
                        kind: "W",
                        title: "",
                        expanded: true,
                        marked: false,
                        empty: false,
                        highlighted: false,
                        files: [{ path: "local-file", kind: "M", srcMode: "100644", destMode: "100644", highlighted: false }],
                    },
                ],
            };
            const render = () => dom.window.dispatchEvent(new dom.window.MessageEvent("message", { data: { type: "render", state: JSON.parse(JSON.stringify(state)) } }));
            render();
            await until(() => !!dom.window.document.querySelector('tr[data-path="file-a"]'));
            assert.deepStrictEqual(restoredScroll, [60]);
            assert.strictEqual(dom.window.document.querySelector("img"), null);
            assert.match(dom.window.document.querySelector(".name")!.textContent!, /<img src=x/);
            const status = () => dom.window.document.querySelector<HTMLElement>('header [role="status"]')!;
            const progressVisibility = () => dom.window.getComputedStyle(status().querySelector(".progress")!).visibility;
            assert.strictEqual(status().textContent, "Running / refreshing...");
            assert.strictEqual(progressVisibility(), "visible");
            // When VS Code focuses the newly opened webview, the selected row takes keyboard focus.
            assert.strictEqual(dom.window.document.activeElement, dom.window.document.body);
            focused = true;
            dom.window.dispatchEvent(new dom.window.FocusEvent("focus"));
            assert.strictEqual(dom.window.document.activeElement?.getAttribute("data-patch-id"), "+:patch");
            assert.strictEqual(dom.window.document.activeElement?.hasAttribute("data-path"), false);
            for (const section of ["I:", "W:"]) {
                const header = dom.window.document.querySelector<HTMLTableRowElement>(`tr[data-patch-id="${section}"]:not(.file)`)!;
                assert.strictEqual(header.querySelector("[aria-expanded]")?.getAttribute("aria-expanded"), "true");
                assert.ok(dom.window.document.querySelector(`tr[data-patch-id="${section}"].file`));
                assert.strictEqual(dom.window.getComputedStyle(header).height, "20px");
            }
            for (const element of ["#root", "table", "button"]) {
                assert.match(dom.window.getComputedStyle(dom.window.document.querySelector(element)!).fontFamily, /monospace/);
            }
            assert.ok(dom.window.document.querySelector('tr[data-kind="R"]'));
            assert.match(style.textContent!, /\.file\[data-kind=(?:"R"|R)\].*--vscode-gitDecoration-deletedResourceForeground/s);

            const file = dom.window.document.querySelector<HTMLTableRowElement>('tr[data-path="file-a"]')!;
            file.click();
            await until(() => messages.some((message) => (message as { type: string }).type === "select"));
            assert.deepStrictEqual(messages.at(-1), { type: "select", patchId: "+:patch", path: "file-a", selectionVersion: 1 });
            file.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
            assert.deepStrictEqual(messages.at(-1), { type: "command", command: "stgit.toggleExpand" });

            for (const patch of state.rows) {
                patch.files = [];
            }
            render();
            await until(() => dom.window.document.querySelectorAll("tr.empty").length === 3);
            assert.deepStrictEqual(
                [...dom.window.document.querySelectorAll("tr.empty .name")].map((cell) => cell.textContent),
                ["No files", "No changes", "No changes"],
            );
            assert.strictEqual(dom.window.document.querySelectorAll("tr[data-row]").length, 6);
            state.rows[1].expanded = false;
            render();
            await until(() => dom.window.document.querySelectorAll("tr.empty").length === 2);
            assert.strictEqual(dom.window.document.querySelector('tr[data-patch-id="I:"] .expand')?.getAttribute("aria-expanded"), "false");

            state.loading = false;
            state.editing = { kind: "create" };
            render();
            await until(() => !!dom.window.document.querySelector(".composer"));
            // The status slot stays in place when loading ends, so the layout does not shift.
            assert.strictEqual(status().textContent, "");
            assert.strictEqual(progressVisibility(), "hidden");
            // The message is written in a text editor of VS Code, so the pane only has the buttons that finish it
            const composer = dom.window.document.querySelector(".composer")!;
            assert.strictEqual(composer.querySelector("textarea, input, [contenteditable]"), null);
            assert.match(dom.window.getComputedStyle(composer.querySelector("button")!).fontFamily, /monospace/);
            const button = (label: string) => [...composer.querySelectorAll("button")].find((element) => element.textContent === label)!;
            button("Writing a commit message below").click();
            assert.deepStrictEqual(messages.at(-1), { type: "showMessage" });
            button("Commit").click();
            assert.deepStrictEqual(messages.at(-1), { type: "submit" });
            button("Cancel").click();
            assert.deepStrictEqual(messages.at(-1), { type: "cancel" });
            const row = dom.window.document.querySelector<HTMLTableRowElement>("tr[data-row].selected")!;
            row.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }));
            assert.deepStrictEqual(messages.at(-1), { type: "submit" });
            row.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
            assert.deepStrictEqual(messages.at(-1), { type: "cancel" });
            state.editing = { kind: "edit" };
            render();
            await until(() => !!button("Update"));
            assert.ok(button("Editing the commit message below"));
            state.editing = { kind: "squash" };
            render();
            await until(() => !!button("Squash"));
            assert.ok(button("Writing the squashed patch's message below"));
        } finally {
            dom.window.close();
        }
    });

    test("keeps newer cursor movement when an older loading snapshot arrives", async () => {
        const dom = new JSDOM('<!DOCTYPE html><html><body><div id="root"></div></body></html>', {
            url: "https://stgit.test/",
            runScripts: "outside-only",
            pretendToBeVisual: true,
        });
        const messages: { type: string; patchId?: string; path?: string; selectionVersion?: number }[] = [];
        const focusCalls: Element[] = [];
        const focus = dom.window.HTMLElement.prototype.focus;
        dom.window.HTMLElement.prototype.focus = function (options) {
            focusCalls.push(this);
            focus.call(this, options);
        };
        Object.assign(dom.window, {
            acquireVsCodeApi: () => ({
                postMessage: (message: (typeof messages)[number]) => messages.push(JSON.parse(JSON.stringify(message))),
                getState: () => undefined,
                setState: () => undefined,
            }),
        });
        dom.window.HTMLElement.prototype.scrollIntoView = () => undefined;
        const state: StGitViewState = {
            branch: "feature/cursor-race",
            submodule: "",
            notice: "",
            noticeCommand: "",
            selected: { patchId: "P:patch-a" },
            selectionVersion: 0,
            loading: true,
            editing: null,
            review: null,
            fileCounts: {},
            rows: [
                {
                    id: "P:patch-a",
                    kind: "+",
                    status: "+",
                    title: "Patch A",
                    expanded: true,
                    marked: false,
                    empty: false,
                    highlighted: false,
                    files: ["file-a.ts", "file-b.ts", "file-c.ts"].map((name) => ({ path: name, kind: "M", srcMode: "100644", destMode: "100644", highlighted: false })),
                },
            ],
        };
        const render = () => dom.window.dispatchEvent(new dom.window.MessageEvent("message", { data: { type: "render", state: JSON.parse(JSON.stringify(state)) } }));
        const navigate = (selectionVersion: number) =>
            dom.window.dispatchEvent(
                new dom.window.MessageEvent("message", {
                    data: { type: "navigate", target: { patchId: "P:patch-a" }, selectionVersion },
                }),
            );
        try {
            dom.window.eval(readFileSync(path.resolve(__dirname, "../../../out/webview/index.js"), "utf8"));
            await until(() => messages.some((message) => message.type === "ready"));
            render();
            await until(() => !!dom.window.document.querySelector('tr[data-path="file-a.ts"]'));
            const header = dom.window.document.querySelector<HTMLTableRowElement>('tr[data-patch-id="P:patch-a"]')!;
            header.focus();
            pressKey(dom, "ArrowRight");
            const file = dom.window.document.querySelector('tr[data-path="file-a.ts"]')!;
            await until(() => file.getAttribute("aria-selected") === "true");
            assert.strictEqual(dom.window.document.activeElement, file);
            assert.deepStrictEqual(messages.at(-1), { type: "select", patchId: "P:patch-a", path: "file-a.ts", selectionVersion: 1 });

            focusCalls.length = 0;
            state.loading = false;
            render();
            await until(() => !dom.window.document.querySelector(".loading.active"));
            assert.strictEqual(file.getAttribute("aria-selected"), "true");
            assert.strictEqual(dom.window.document.activeElement, file);
            assert.strictEqual(focusCalls.length, 0, "background rendering must not refocus a surviving row");

            state.selected = { patchId: "P:patch-a", path: "file-c.ts" };
            state.selectionVersion = 100;
            state.rows[0].title = "Updated patch";
            state.rows[0].files[0].kind = "A";
            render();
            await until(() => file.getAttribute("title")?.startsWith("Added") ?? false);
            assert.strictEqual(dom.window.document.querySelector('tr[data-path="file-a.ts"]'), file);
            assert.strictEqual(file.getAttribute("aria-selected"), "true", "even a newer snapshot is data, not navigation");
            assert.strictEqual(dom.window.document.activeElement, file);
            assert.strictEqual(focusCalls.length, 0, "file and header metadata changes must not refocus surviving rows");
            state.rows[0].files.reverse();
            render();
            await until(() => dom.window.document.querySelector("tr[data-path]") !== file);
            assert.strictEqual(dom.window.document.querySelector('tr[data-path="file-a.ts"]'), file);
            assert.strictEqual(file.getAttribute("aria-selected"), "true");
            assert.strictEqual(dom.window.document.activeElement, file);
            state.rows[0].files.reverse();
            render();
            await until(() => dom.window.document.querySelector("tr[data-path]") === file);

            pressKey(dom, "ArrowDown");
            pressKey(dom, "ArrowDown");
            const lastFile = dom.window.document.querySelector('tr[data-path="file-c.ts"]')!;
            await until(() => lastFile.getAttribute("aria-selected") === "true");
            assert.strictEqual(dom.window.document.activeElement, lastFile);
            assert.strictEqual(messages.at(-1)?.selectionVersion, 3);

            state.selected = { patchId: "P:patch-a", path: "file-a.ts" };
            state.selectionVersion = 1;
            state.loading = true;
            render();
            await until(() => !!dom.window.document.querySelector(".loading.active"));
            assert.strictEqual(lastFile.getAttribute("aria-selected"), "true");
            assert.strictEqual(dom.window.document.activeElement, lastFile);

            state.selected = { patchId: "P:patch-a" };
            state.selectionVersion = 3;
            state.loading = false;
            render();
            navigate(3);
            await until(() => header.getAttribute("aria-selected") === "true");
            assert.strictEqual(dom.window.document.activeElement, header);

            state.selectionVersion = 40;
            state.loading = true;
            render();
            navigate(40);
            await until(() => !!dom.window.document.querySelector(".loading.active"));
            pressKey(dom, "ArrowRight");
            await until(() => file.getAttribute("aria-selected") === "true");
            assert.strictEqual(messages.at(-1)?.selectionVersion, 41);

            state.loading = false;
            render();
            await until(() => !dom.window.document.querySelector(".loading.active"));
            assert.strictEqual(file.getAttribute("aria-selected"), "true");
            assert.strictEqual(dom.window.document.activeElement, file);

            state.selectionVersion = 41;
            state.rows[0].files = [];
            render();
            await until(() => !!dom.window.document.querySelector("tr.empty.selected"));
            assert.strictEqual(dom.window.document.activeElement, dom.window.document.querySelector("tr.empty.selected"));
            assert.deepStrictEqual(messages.at(-1), { type: "select", patchId: "P:patch-a", emptyList: true, selectionVersion: 41 });
        } finally {
            dom.window.close();
        }
    });

    test("mirrors local fallback, preserves control focus and supersedes deferred navigation", async () => {
        const dom = new JSDOM('<!DOCTYPE html><html><body><div id="root"></div></body></html>', {
            url: "https://stgit.test/",
            runScripts: "outside-only",
            pretendToBeVisual: true,
        });
        const messages: { type: string; patchId?: string; path?: string; selectionVersion?: number }[] = [];
        const focusCalls: Element[] = [];
        const focus = dom.window.HTMLElement.prototype.focus;
        dom.window.HTMLElement.prototype.focus = function (options) {
            focusCalls.push(this);
            focus.call(this, options);
        };
        Object.assign(dom.window, {
            acquireVsCodeApi: () => ({
                postMessage: (message: (typeof messages)[number]) => messages.push(JSON.parse(JSON.stringify(message))),
                getState: () => undefined,
                setState: () => undefined,
            }),
        });
        dom.window.HTMLElement.prototype.scrollIntoView = () => undefined;
        const file = (name: string): StGitViewFile => ({ path: name, kind: "M", srcMode: "100644", destMode: "100644", highlighted: false });
        const state: StGitViewState = {
            branch: "feature/selection-ownership",
            submodule: "",
            notice: "",
            noticeCommand: "",
            selected: { patchId: "P:patch-a", path: "missing.ts" },
            selectionVersion: 7,
            loading: false,
            editing: null,
            review: null,
            fileCounts: {},
            rows: ["patch-a", "patch-b", "patch-c"].map((name, index) => ({
                id: `P:${name}`,
                kind: "+",
                status: "+",
                title: name,
                expanded: true,
                marked: false,
                empty: false,
                highlighted: false,
                files: index === 0 ? ["file-a.ts", "file-b.ts", "file-c.ts"].map(file) : [],
            })),
        };
        const render = () => dom.window.dispatchEvent(new dom.window.MessageEvent("message", { data: { type: "render", state: JSON.parse(JSON.stringify(state)) } }));
        const navigate = (target: StGitNavigation["target"], selectionVersion: number) =>
            dom.window.dispatchEvent(
                new dom.window.MessageEvent("message", {
                    data: { type: "navigate", target, selectionVersion },
                }),
            );
        const selected = () => dom.window.document.querySelector<HTMLTableRowElement>('tr[aria-selected="true"]');
        try {
            dom.window.eval(readFileSync(path.resolve(__dirname, "../../../out/webview/index.js"), "utf8"));
            await until(() => messages.some((message) => message.type === "ready"));
            render();
            await until(() => selected()?.dataset.path === "file-a.ts");
            assert.deepStrictEqual(messages.at(-1), { type: "select", patchId: "P:patch-a", path: "file-a.ts", selectionVersion: 7 });

            dom.window.document.querySelector<HTMLTableRowElement>('tr[data-path="file-b.ts"]')!.click();
            await until(() => selected()?.dataset.path === "file-b.ts");
            focusCalls.length = 0;
            state.rows[0].files.splice(1, 1);
            render();
            await until(() => selected()?.dataset.path === "file-c.ts");
            assert.strictEqual(dom.window.document.activeElement, selected());
            assert.deepStrictEqual(focusCalls, [selected()]);
            assert.deepStrictEqual(messages.at(-1), { type: "select", patchId: "P:patch-a", path: "file-c.ts", selectionVersion: 8 });

            const toolbar = dom.window.document.querySelector<HTMLButtonElement>('[aria-label="Reload status"]')!;
            toolbar.focus();
            focusCalls.length = 0;
            state.rows[0].files.pop();
            render();
            await until(() => selected()?.dataset.path === "file-a.ts");
            assert.strictEqual(dom.window.document.activeElement, toolbar);
            assert.strictEqual(focusCalls.length, 0);

            state.rows.shift();
            render();
            await until(() => selected()?.dataset.patchId === "P:patch-b");
            assert.strictEqual(selected()?.dataset.path, undefined);
            assert.deepStrictEqual(messages.at(-1), { type: "select", patchId: "P:patch-b", selectionVersion: 8 });
            assert.strictEqual(dom.window.document.activeElement, toolbar);
            assert.strictEqual(focusCalls.length, 0);

            state.editing = { kind: "create" };
            render();
            await until(() => !!dom.window.document.querySelector(".composer"));
            const commit = dom.window.document.querySelector<HTMLButtonElement>(".composer .primary")!;
            commit.focus();
            focusCalls.length = 0;
            state.rows.shift();
            render();
            await until(() => selected()?.dataset.patchId === "P:patch-c");
            assert.strictEqual(dom.window.document.activeElement, commit);
            assert.strictEqual(focusCalls.length, 0);

            // Finishing the message from the pane hands the keyboard back to the cursor
            state.editing = null;
            render();
            await until(() => !dom.window.document.querySelector(".composer"));
            assert.strictEqual(dom.window.document.activeElement, selected());
            assert.deepStrictEqual(focusCalls, [selected()]);

            navigate({ path: "later.ts" }, 8);
            pressKey(dom, "Home");
            assert.strictEqual(messages.at(-1)?.selectionVersion, 9);
            focusCalls.length = 0;
            state.rows[0].files.push(file("later.ts"));
            render();
            await until(() => !!dom.window.document.querySelector('tr[data-path="later.ts"]'));
            assert.strictEqual(selected()?.dataset.path, undefined, "new user movement cancels deferred navigation");
            assert.strictEqual(dom.window.document.activeElement, selected());
            assert.strictEqual(focusCalls.length, 0);

            navigate({ path: "pending.ts" }, 9);
            navigate({ patchId: "P:patch-c" }, 8);
            state.rows[0].files.push(file("pending.ts"));
            render();
            await until(() => selected()?.dataset.path === "pending.ts");
            assert.strictEqual(dom.window.document.activeElement, selected());
            assert.deepStrictEqual(focusCalls, [selected()]);
            assert.deepStrictEqual(messages.at(-1), { type: "select", patchId: "P:patch-c", path: "pending.ts", selectionVersion: 9 });

            navigate({ patchId: "P:patch-c" }, 8);
            state.loading = true;
            render();
            await until(() => !!dom.window.document.querySelector(".loading.active"));
            assert.strictEqual(selected()?.dataset.path, "pending.ts", "late navigation cannot undo newer movement");

            state.rows[0].files.pop();
            render();
            toolbar.focus();
            focusCalls.length = 0;
            await until(() => selected()?.dataset.path === "later.ts");
            assert.strictEqual(dom.window.document.activeElement, toolbar, "focus moved after the snapshot must not be stolen at commit");
            assert.strictEqual(focusCalls.length, 0);
        } finally {
            dom.window.close();
        }
    });

    test("only renders changed sections, files, selections and page regions", async () => {
        const dom = new JSDOM('<!DOCTYPE html><html><body><div id="root"></div></body></html>', {
            url: "https://stgit.test/",
            runScripts: "outside-only",
            pretendToBeVisual: true,
        });
        const messages: { type: string }[] = [];
        const renderedRows: string[] = [];
        const renderedRegions: string[] = [];
        const track = (create: typeof runtime.jsx) => (type: Parameters<typeof runtime.jsx>[0], props: Record<string, unknown>, key?: string) => {
            if (type === "tr" && props["data-patch-id"]) {
                renderedRows.push(`${props["data-patch-id"]}:${props["data-path"] ?? ""}`);
            }
            if (type === "header" || type === "thead" || type === "table") {
                renderedRegions.push(type);
            }
            if (type === "div" && props.className === "composer") {
                renderedRegions.push("composer");
            }
            return create(type, props, key);
        };
        Object.assign(dom.window, {
            acquireVsCodeApi: () => ({
                postMessage: (message: { type: string }) => messages.push(JSON.parse(JSON.stringify(message))),
                getState: () => undefined,
                setState: () => undefined,
            }),
            require: (id: string) => {
                assert.strictEqual(id, "react/jsx-runtime");
                return { ...runtime, jsx: track(runtime.jsx), jsxs: track(runtime.jsxs) };
            },
        });
        const script = buildSync({
            absWorkingDir: path.resolve(__dirname, "../../.."),
            entryPoints: ["src/webview/index.tsx"],
            bundle: true,
            format: "iife",
            jsx: "automatic",
            define: { "process.env.NODE_ENV": '"production"' },
            external: ["react/jsx-runtime"],
            loader: { ".css": "empty" },
            write: false,
        }).outputFiles[0].text;
        try {
            dom.window.eval(script);
            await until(() => messages.some((message) => message.type === "ready"));
            const state: StGitViewState = {
                branch: "feature/incremental-rendering",
                submodule: "",
                notice: "",
                noticeCommand: "",
                selected: { patchId: "+:patch-a" },
                selectionVersion: 0,
                loading: false,
                editing: null,
                review: null,
                fileCounts: {},
                rows: ["patch-a", "patch-b"].map((name) => ({
                    id: `+:${name}`,
                    kind: "+",
                    status: "+",
                    title: name,
                    expanded: true,
                    marked: false,
                    empty: false,
                    highlighted: false,
                    files: [{ path: `${name}.ts`, kind: "M", srcMode: "100644", destMode: "100644", highlighted: false }],
                })),
            };
            const render = () => dom.window.dispatchEvent(new dom.window.MessageEvent("message", { data: { type: "render", state: JSON.parse(JSON.stringify(state)) } }));
            render();
            await until(() => dom.window.document.querySelectorAll("tr[data-row]").length === 4);
            const unrelated = dom.window.document.querySelector('tr[data-path="patch-b.ts"]');
            renderedRows.length = 0;
            renderedRegions.length = 0;

            state.rows[0].expanded = false;
            render();
            await until(() => dom.window.document.querySelectorAll("tr[data-row]").length === 3);
            assert.deepStrictEqual(renderedRows, ["+:patch-a:"]);
            assert.deepStrictEqual(renderedRegions, ["table"]);
            assert.strictEqual(dom.window.document.querySelector('tr[data-path="patch-b.ts"]'), unrelated);

            renderedRows.length = 0;
            state.rows[0].expanded = true;
            render();
            await until(() => dom.window.document.querySelectorAll("tr[data-row]").length === 4);
            assert.deepStrictEqual(renderedRows, ["+:patch-a:", "+:patch-a:patch-a.ts"]);

            renderedRows.length = 0;
            state.rows[0].marked = true;
            render();
            await until(() => !!dom.window.document.querySelector('[aria-label="Unmark patch"]'));
            assert.deepStrictEqual(renderedRows, ["+:patch-a:"]);
            dom.window.document.querySelector<HTMLButtonElement>('[aria-label="Unmark patch"]')!.click();
            assert.deepStrictEqual(messages.at(-1), { type: "command", command: "stgit.unmarkPatch" });

            renderedRows.length = 0;
            state.rows[0].files[0].kind = "A";
            render();
            await until(() => dom.window.document.querySelector<HTMLElement>('tr[data-path="patch-a.ts"]')?.title.startsWith("Added") ?? false);
            assert.deepStrictEqual(renderedRows, ["+:patch-a:patch-a.ts"]);

            renderedRows.length = 0;
            unrelated!.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
            await until(() => unrelated!.getAttribute("aria-selected") === "true");
            assert.deepStrictEqual(renderedRows, ["+:patch-a:", "+:patch-b:patch-b.ts"]);
            assert.strictEqual(dom.window.document.activeElement, unrelated);

            renderedRows.length = 0;
            renderedRegions.length = 0;
            state.selected = { patchId: "+:patch-b", path: "patch-b.ts" };
            state.loading = true;
            render();
            await until(() => !!dom.window.document.querySelector(".loading.active"));
            assert.deepStrictEqual(renderedRows, []);
            assert.deepStrictEqual(renderedRegions, ["header"]);
            assert.strictEqual(dom.window.document.activeElement, unrelated);

            renderedRows.length = 0;
            renderedRegions.length = 0;
            state.editing = { kind: "create" };
            render();
            await until(() => !!dom.window.document.querySelector(".composer"));
            const composer = dom.window.document.querySelector(".composer");
            assert.deepStrictEqual(renderedRows, []);
            assert.deepStrictEqual(renderedRegions, ["composer"]);

            renderedRows.length = 0;
            renderedRegions.length = 0;
            state.rows[0].expanded = false;
            render();
            await until(() => dom.window.document.querySelectorAll("tr[data-row]").length === 3);
            assert.deepStrictEqual(renderedRows, ["+:patch-a:"]);
            assert.deepStrictEqual(renderedRegions, ["table"]);
            assert.strictEqual(dom.window.document.querySelector(".composer"), composer);
            assert.strictEqual(dom.window.document.activeElement, unrelated);

            renderedRows.length = 0;
            state.rows.reverse();
            render();
            await until(() => dom.window.document.querySelector("tbody tr[data-row]")?.getAttribute("data-patch-id") === "+:patch-b");
            assert.deepStrictEqual(renderedRows, []);
            assert.strictEqual(dom.window.document.querySelector('tr[data-path="patch-b.ts"]'), unrelated);
            assert.strictEqual(dom.window.document.querySelector(".composer"), composer);

            const stablePatch = { ...state.rows[0], id: "P:stable-patch", title: "Stable patch" };
            state.rows.unshift(stablePatch);
            render();
            await until(() => !!dom.window.document.querySelector('tr[data-patch-id="P:stable-patch"].file'));
            const patchHeader = dom.window.document.querySelector('tr[data-patch-id="P:stable-patch"]');
            const patchFile = dom.window.document.querySelector('tr[data-patch-id="P:stable-patch"].file');
            for (const [kind, section] of [
                ["-", "popped"],
                ["+", "applied"],
            ] as const) {
                renderedRows.length = 0;
                stablePatch.kind = kind;
                stablePatch.status = kind;
                const others = state.rows.filter((row) => row.id !== stablePatch.id);
                state.rows = kind === "-" ? [...others, stablePatch] : [stablePatch, ...others];
                render();
                await until(() => !!dom.window.document.querySelector(`tr[data-patch-id="P:stable-patch"].${section}`));
                assert.deepStrictEqual(renderedRows, ["P:stable-patch:"]);
                assert.strictEqual(dom.window.document.querySelector('tr[data-patch-id="P:stable-patch"]'), patchHeader);
                assert.strictEqual(dom.window.document.querySelector('tr[data-patch-id="P:stable-patch"].file'), patchFile);
                assert.strictEqual(dom.window.document.querySelector(".composer"), composer);
            }

            // File counts arrive after the rows and are shown without rendering any row or page region again.
            const fileCount = (patchId: string) => dom.window.document.querySelector(`tr[data-patch-id="${patchId}"]:not(.file)`)!.lastElementChild!.textContent;
            renderedRows.length = 0;
            renderedRegions.length = 0;
            state.fileCounts = { "P:stable-patch": 3, "+:patch-a": 1 };
            render();
            await until(() => fileCount("P:stable-patch") === "3");
            assert.strictEqual(fileCount("+:patch-a"), "1");
            assert.strictEqual(fileCount("+:patch-b"), "");
            assert.deepStrictEqual(renderedRows, []);
            assert.deepStrictEqual(renderedRegions, []);
        } finally {
            dom.window.close();
        }
    });

    test("scopes patch shortcuts to the webview outside commit editing, and submitting to the message editor", () => {
        const manifest = JSON.parse(readFileSync(path.resolve(__dirname, "../../../package.json"), "utf8"));
        const shortcuts: { key: string; command: string; when: string }[] = manifest.contributes.keybindings;
        const inMessageEditor = (binding: (typeof shortcuts)[number]) => binding.when.includes("resourceScheme == stgit-message");
        // The same keys as in the pane, but leaving them to the editor where it needs them
        const messageShortcuts = Object.fromEntries(shortcuts.filter(inMessageEditor).map((binding) => [binding.key, binding]));
        // Escape is not among them: vim needs it to leave insert mode and more
        assert.deepStrictEqual(Object.keys(messageShortcuts), ["ctrl+enter", "ctrl+c ctrl+c"]);
        assert.strictEqual(messageShortcuts["ctrl+enter"].command, "stgit.submitComment");
        assert.strictEqual(messageShortcuts["ctrl+c ctrl+c"].command, "stgit.submitComment");
        for (const binding of Object.values(messageShortcuts)) {
            assert.match(binding.when, /^editorTextFocus && resourceScheme == stgit-message\b/);
        }
        // Ctrl+C still copies a selection
        assert.match(messageShortcuts["ctrl+c ctrl+c"].when, /&& !editorHasSelection$/);
        const patchShortcuts = shortcuts.filter((binding) => binding.command.startsWith("stgit.") && binding.command !== "stgit.open" && !inMessageEditor(binding));
        assert.ok(patchShortcuts.length > 30);
        assert.ok(!patchShortcuts.some((binding) => binding.key === "enter"));
        for (const binding of patchShortcuts) {
            assert.match(binding.when, /activeWebviewPanelId == stgit/);
            assert.doesNotMatch(binding.when, /editorTextFocus|resourceScheme/);
            assert.match(binding.when, /!inQuickOpen && !terminalFocus/);
        }
        assert.strictEqual(
            patchShortcuts.find((binding) => binding.command === "stgit.submitComment")?.when,
            "activeWebviewPanelId == stgit && stgitEditing && !inQuickOpen && !terminalFocus",
        );
        const review = patchShortcuts.find((binding) => binding.command === "stgit.toggleReviewMode");
        assert.strictEqual(review?.key, "ctrl+r");
        assert.match(review.when, /!stgitEditing/);
    });

    test("keeps t for the view options, which follow it as in stgit.el", () => {
        const manifest = JSON.parse(readFileSync(path.resolve(__dirname, "../../../package.json"), "utf8"));
        const shortcuts: { key: string; command: string }[] = manifest.contributes.keybindings;
        const keys = Object.fromEntries(shortcuts.filter((binding) => binding.key.startsWith("t")).map((binding) => [binding.key, binding.command]));
        assert.deepStrictEqual(keys, {
            "t u": "stgit.toggleShowingUnknown",
            "t n": "stgit.toggleShowingPatchNames",
            "t i": "stgit.toggleShowingIgnored",
            "t w": "stgit.cycleIndexPosition",
        });
    });

    test("Escape cancels the webview composer without invoking patch actions", () => {
        const manifest = JSON.parse(readFileSync(path.resolve(__dirname, "../../../package.json"), "utf8"));
        const bindings = manifest.contributes.keybindings.filter((binding: { key: string; command: string; when?: string }) => {
            return binding.key === "escape" && binding.when?.includes("activeWebviewPanelId == stgit");
        });
        assert.deepStrictEqual(bindings, [
            {
                key: "escape",
                command: "stgit.cancel",
                when: "activeWebviewPanelId == stgit && !stgitEditing && !inQuickOpen && !terminalFocus && !inputFocus",
            },
        ]);
    });

    // Starts the compiled bundle the way VS Code does when it creates the webview again: only the saved state is carried over.
    async function openWebview(saved: unknown) {
        const dom = new JSDOM('<!DOCTYPE html><html><body><div id="root"></div></body></html>', {
            url: "https://stgit.test/",
            runScripts: "outside-only",
            pretendToBeVisual: true,
        });
        const messages: { type: string; patchId?: string; path?: string; selectionVersion?: number; body?: string }[] = [];
        const view = { saved, scrollY: 0 };
        Object.defineProperty(dom.window, "scrollY", { get: () => view.scrollY });
        Object.defineProperty(dom.window, "scrollTo", {
            value: (_x: number, scrollY: number) => {
                view.scrollY = scrollY;
                dom.window.dispatchEvent(new dom.window.Event("scroll"));
            },
        });
        Object.assign(dom.window, {
            acquireVsCodeApi: () => ({
                postMessage: (message: (typeof messages)[number]) => messages.push(JSON.parse(JSON.stringify(message))),
                getState: () => view.saved,
                setState: (state: unknown) => {
                    view.saved = JSON.parse(JSON.stringify(state));
                },
            }),
        });
        dom.window.HTMLElement.prototype.scrollIntoView = () => undefined;
        dom.window.Element.prototype.setPointerCapture = () => undefined;
        // jsdom has no layout, so an element only resizes when a test says so with resize()
        const resizeObservers = new Set<() => void>();
        Object.defineProperty(dom.window, "ResizeObserver", {
            value: class {
                private readonly notify: () => void;
                constructor(callback: (entries: [], observer: unknown) => void) {
                    this.notify = () => callback([], this);
                }
                observe() {
                    resizeObservers.add(this.notify);
                }
                disconnect() {
                    resizeObservers.delete(this.notify);
                }
            },
        });
        const resize = () => resizeObservers.forEach((notify) => notify());
        // Drags the top edge of the Review mode details from one height of the pointer to the others
        const dragReviewSash = (...clientYs: number[]) => {
            const sash = dom.window.document.querySelector(".review-sash")!;
            const pointer = (type: string, clientY: number) =>
                sash.dispatchEvent(new dom.window.PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientY }));
            pointer("pointerdown", clientYs[0]);
            clientYs.slice(1).forEach((clientY) => pointer("pointermove", clientY));
            pointer("pointerup", clientYs.at(-1)!);
        };
        dom.window.eval(readFileSync(path.resolve(__dirname, "../../../out/webview/index.js"), "utf8"));
        await until(() => messages.some((message) => message.type === "ready"));
        const render = (state: StGitViewState) => {
            dom.window.dispatchEvent(new dom.window.MessageEvent("message", { data: { type: "render", state: JSON.parse(JSON.stringify(state)) } }));
        };
        const navigate = (target: StGitNavigation["target"], selectionVersion: number) => {
            const message: StGitNavigation = { type: "navigate", target, selectionVersion, reveal: true };
            dom.window.dispatchEvent(new dom.window.MessageEvent("message", { data: message }));
        };
        const finishFileMotion = (selectionVersion: number) => {
            dom.window.dispatchEvent(new dom.window.MessageEvent("message", { data: { type: "fileMotionFinished", selectionVersion } }));
        };
        const selectedRow = () => dom.window.document.querySelector<HTMLTableRowElement>('tr[aria-selected="true"]');
        return { dom, document: dom.window.document, messages, view, render, selectedRow, navigate, finishFileMotion, resize, dragReviewSash };
    }

    test("shows line counts only in the review overview and preserves the totals while navigating files", async () => {
        const webview = await openWebview(undefined);
        const row = { kind: "+" as const, status: "+" as const, expanded: true, marked: false, empty: false, highlighted: false, files: [] };
        const host: StGitViewState = {
            branch: "feature/review",
            submodule: "",
            notice: "",
            noticeCommand: "",
            selected: { patchId: "P:first" },
            selectionVersion: 0,
            loading: false,
            editing: null,
            review: null,
            fileCounts: { "P:first": 2, "I:": 1, "W:": 0 },
            rows: [
                {
                    ...row,
                    id: "P:first",
                    title: "First",
                    files: [
                        { path: "file.txt", kind: "M", srcMode: "100644", destMode: "100644", highlighted: false },
                        { path: "other.txt", kind: "A", srcMode: "100644", destMode: "100644", highlighted: false },
                    ],
                },
                { ...row, id: "I:", kind: "I", title: "" },
                { ...row, id: "W:", kind: "W", title: "" },
            ],
        };
        const footer = () => webview.document.querySelector(".review-details");
        const counts = (row: Element | null | undefined) => [...(row?.querySelectorAll(".lines-added, .lines-deleted") ?? [])].map((count) => count.textContent);
        const details = "Author: Test <test@example.org>\n\nFirst\n\nBody with <b>literal markup</b>\n";
        try {
            webview.render(host);
            await until(() => !!webview.selectedRow());
            const first = webview.selectedRow();
            first?.focus();
            assert.strictEqual(footer(), null);

            const review = { patchId: "P:first", text: details, totals: { files: 2, addedLines: 10, deletedLines: 4 } };
            webview.render({
                ...host,
                review,
                fileCounts: { ...host.fileCounts, "P:first": 0 },
                rows: [{ ...host.rows[0], expanded: false, files: [] }, ...host.rows.slice(1)],
            });
            await until(() => footer()?.querySelector("pre")?.textContent === details);
            assert.match(footer()!.textContent!, /Review mode.*Ctrl\+R to exit/);
            assert.strictEqual(footer()!.querySelector("b"), null);
            assert.strictEqual(webview.document.activeElement, first);
            assert.strictEqual(first?.lastElementChild?.textContent, "", "the patch file list is not available");
            assert.deepStrictEqual(counts(webview.document.querySelector("table")), []);
            const totals = footer()?.querySelector(".review-totals");
            assert.match(totals!.textContent!, /^2 files changed/);
            assert.deepStrictEqual(counts(totals), ["+10", "-4"]);
            assert.strictEqual(totals?.parentElement?.querySelector("pre")?.textContent, details, "totals share the overview with the full message");

            webview.render({ ...host, review });
            await until(() => first?.lastElementChild?.textContent === "2");
            pressKey(webview.dom, "ArrowRight");
            await until(() => webview.selectedRow()?.dataset.path === "file.txt");
            assert.strictEqual(webview.selectedRow()?.querySelector(".symbol")?.textContent, "M");

            pressKey(webview.dom, "ArrowDown");
            await until(() => webview.selectedRow()?.dataset.path === "other.txt");
            assert.strictEqual(webview.selectedRow()?.querySelector(".symbol")?.textContent, "A");
            assert.strictEqual(footer()?.querySelector("pre")?.textContent, details);
            assert.strictEqual(footer()?.querySelector(".review-totals"), totals, "file navigation keeps the owning patch's totals");
            assert.deepStrictEqual(counts(totals), ["+10", "-4"]);

            pressKey(webview.dom, "ArrowDown");
            const motion = webview.messages.at(-1)!;
            assert.strictEqual(motion.type, "fileMotion");
            webview.navigate({ patchId: "I:" }, motion.selectionVersion!);
            await until(() => webview.selectedRow()?.dataset.patchId === "I:");
            assert.doesNotMatch(footer()!.textContent!, /literal markup/);
            webview.render({ ...host, review: { patchId: "I:", text: "No commit message for staged changes.", totals: { files: 1, addedLines: 3, deletedLines: 2 } } });
            await until(() => !!footer()?.textContent?.includes("No commit message for staged changes."));
            assert.match(footer()!.querySelector(".review-totals")!.textContent!, /^1 file changed/);
            assert.deepStrictEqual(counts(footer()), ["+3", "-2"]);
            assert.strictEqual(webview.document.activeElement, webview.selectedRow());

            pressKey(webview.dom, "ArrowDown");
            await until(() => webview.selectedRow()?.dataset.patchId === "W:");
            webview.render({ ...host, review: { patchId: "W:", text: "No commit message for unstaged changes.", totals: { files: 0, addedLines: 0, deletedLines: 0 } } });
            await until(() => !!footer()?.textContent?.includes("No commit message for unstaged changes."));
            assert.match(footer()!.querySelector(".review-totals")!.textContent!, /^0 files changed/);
            assert.deepStrictEqual(counts(footer()), ["+0", "-0"]);
            const workTree = webview.selectedRow();

            webview.render(host);
            await until(() => !footer());
            assert.strictEqual(webview.document.activeElement, workTree);
        } finally {
            webview.dom.window.close();
        }
    });

    test("leaves the key after Ctrl+C to VS Code, which takes Ctrl+C Enter for opening the file as the patch has it", async () => {
        const webview = await openWebview(undefined);
        const file = { path: "file.txt", kind: "M" as const, srcMode: "100644", destMode: "100644", highlighted: false };
        const commands = () => webview.messages.filter((message) => message.type === "command").length;
        try {
            webview.render({
                branch: "feature/chords",
                submodule: "",
                notice: "",
                noticeCommand: "",
                selected: { patchId: "P:first", path: "file.txt" },
                selectionVersion: 0,
                loading: false,
                editing: null,
                review: null,
                fileCounts: {},
                rows: [{ id: "P:first", kind: "+", status: "+", title: "First", expanded: true, marked: false, empty: false, highlighted: false, files: [file] }],
            });
            await until(() => webview.selectedRow()?.dataset.path === "file.txt");
            webview.selectedRow()!.focus();
            pressKey(webview.dom, "Control", { ctrlKey: true });
            pressKey(webview.dom, "c", { ctrlKey: true });
            assert.strictEqual(pressKey(webview.dom, "Enter"), false, "VS Code gets the Enter of Ctrl+C Enter");
            assert.strictEqual(commands(), 0, "the file is not opened as Enter opens it");

            assert.strictEqual(pressKey(webview.dom, "Enter"), true);
            assert.deepStrictEqual(webview.messages.at(-1), { type: "command", command: "stgit.toggleExpand" });
        } finally {
            webview.dom.window.close();
        }
    });

    test("keeps the selected row clear of the Review mode details, however tall their text makes them", async () => {
        const webview = await openWebview(undefined);
        const { document } = webview;
        const host: StGitViewState = {
            branch: "feature/review",
            submodule: "",
            notice: "",
            noticeCommand: "",
            selected: { patchId: "P:first" },
            selectionVersion: 0,
            loading: false,
            editing: null,
            review: null,
            fileCounts: {},
            rows: [{ id: "P:first", kind: "+", status: "+", title: "First", expanded: false, marked: false, empty: false, highlighted: false, files: [] }],
        };
        let detailsHeight = 120;
        const getBoundingClientRect = webview.dom.window.HTMLElement.prototype.getBoundingClientRect;
        webview.dom.window.HTMLElement.prototype.getBoundingClientRect = function () {
            return this.classList.contains("review-details") ? ({ height: detailsHeight } as DOMRect) : getBoundingClientRect.call(this);
        };
        const scrollPadding = () => document.documentElement.style.getPropertyValue("--stgit-review-height");
        try {
            webview.render(host);
            await until(() => !!webview.selectedRow());
            assert.strictEqual(scrollPadding(), "");

            webview.render({ ...host, review: { patchId: "P:first", text: "First" } });
            await until(() => !!document.querySelector(".review-details"));
            assert.strictEqual(scrollPadding(), "120px");

            detailsHeight = 80;
            webview.resize();
            assert.strictEqual(scrollPadding(), "80px", "the padding follows the details when their text changes");

            webview.render(host);
            await until(() => !document.querySelector(".review-details"));
            assert.strictEqual(scrollPadding(), "");
        } finally {
            webview.dom.window.close();
        }
    });

    test("the Review mode details can be dragged taller or shorter, and fit their text again on a double-click", async () => {
        const webview = await openWebview(undefined);
        const { document } = webview;
        const host: StGitViewState = {
            branch: "feature/review",
            submodule: "",
            notice: "",
            noticeCommand: "",
            selected: { patchId: "P:first" },
            selectionVersion: 0,
            loading: false,
            editing: null,
            review: null,
            fileCounts: {},
            rows: [{ id: "P:first", kind: "+", status: "+", title: "First", expanded: false, marked: false, empty: false, highlighted: false, files: [] }],
        };
        const reviewing = { ...host, review: { patchId: "P:first", text: "First" } };
        // A window 500 pixels high, with details that fit their text in 120, under a heading 20 high
        Object.defineProperty(webview.dom.window, "innerHeight", { value: 500 });
        const getBoundingClientRect = webview.dom.window.HTMLElement.prototype.getBoundingClientRect;
        webview.dom.window.HTMLElement.prototype.getBoundingClientRect = function () {
            if (this.classList.contains("review-details")) {
                return { height: parseFloat(this.style.height) || 120 } as DOMRect;
            }
            return this.id === "review-heading" ? ({ height: 20 } as DOMRect) : getBoundingClientRect.call(this);
        };
        const details = () => document.querySelector<HTMLElement>(".review-details");
        try {
            webview.render(reviewing);
            await until(() => !!document.querySelector(".review-sash"));
            const row = webview.selectedRow();
            row?.focus();
            assert.strictEqual(details()!.style.height, "", "the details start out as tall as their text");

            webview.dragReviewSash(300, 250);
            await until(() => details()!.style.height === "170px");
            assert.strictEqual(webview.view.saved && (webview.view.saved as StGitWebviewState).reviewHeight, 170);
            assert.strictEqual(document.activeElement, row, "the selected row keeps the keyboard");

            webview.dragReviewSash(300, 1000);
            await until(() => details()!.style.height === "20px");
            webview.dragReviewSash(300, -1000);
            await until(() => details()!.style.height === "450px");
            assert.strictEqual(details()!.style.maxHeight, "90vh", "the details leave a tenth of the window to the patches");

            const sash = document.querySelector(".review-sash")!;
            sash.dispatchEvent(new webview.dom.window.PointerEvent("pointermove", { bubbles: true, clientY: 200 }));
            await new Promise((resolve) => setTimeout(resolve, 20));
            assert.strictEqual(details()!.style.height, "450px", "moving the pointer after the drag changes nothing");

            webview.render(host);
            await until(() => !details());
            webview.render(reviewing);
            await until(() => !!details());
            assert.strictEqual(details()!.style.height, "450px", "the height is kept when Review mode starts again");

            document.querySelector(".review-sash")!.dispatchEvent(new webview.dom.window.MouseEvent("dblclick", { bubbles: true }));
            await until(() => details()!.style.height === "");
            await until(() => (webview.view.saved as StGitWebviewState).reviewHeight === undefined);
        } finally {
            webview.dom.window.close();
        }
    });

    test("a recreated webview restores the cursor, scroll position and commit message bar", async () => {
        // Required<> keeps a newly added saved field from compiling until this scenario changes it and sees it restored.
        const expected: Required<StGitWebviewState> = {
            cursor: { selected: { patchId: "P:patch-b", path: "patch-b/second.ts" }, selectionVersion: 1 },
            scrollY: 140,
            reviewHeight: 100,
        };
        const file = (name: string): StGitViewFile => ({ path: name, kind: "M", srcMode: "100644", destMode: "100644", highlighted: false });
        const row = { kind: "+" as const, status: "+" as const, expanded: true, marked: false, empty: false, highlighted: false, files: [] };
        const host: StGitViewState = {
            branch: "feature/recreation",
            submodule: "",
            notice: "",
            noticeCommand: "",
            selected: { patchId: "I:" },
            selectionVersion: 0,
            loading: false,
            editing: null,
            review: null,
            fileCounts: { "P:patch-a": 4, "P:patch-b": 2 },
            rows: [
                { ...row, id: "P:patch-a", title: "Patch A", expanded: false, marked: true },
                { ...row, id: "P:patch-b", title: "Patch B", files: ["patch-b/first.ts", "patch-b/second.ts"].map(file) },
                { ...row, id: "I:", kind: "I", title: "" },
            ],
        };
        const webviews: Awaited<ReturnType<typeof openWebview>>[] = [];
        const open = async (saved: unknown, state: StGitViewState) => {
            const webview = await openWebview(saved);
            webviews.push(webview);
            webview.render(state);
            await until(() => !!webview.selectedRow());
            return webview;
        };
        try {
            const first = await open(undefined, host);
            // jsdom has no layout, so the details start out 0 pixels high
            first.render({ ...host, review: { patchId: "I:", text: "" } });
            await until(() => !!first.document.querySelector(".review-sash"));
            first.dragReviewSash(300, 200);
            first.render(host);
            await until(() => !first.document.querySelector(".review-details"));
            first.document.querySelector<HTMLTableRowElement>('tr[data-path="patch-b/second.ts"]')!.click();
            first.dom.window.scrollTo(0, 140);
            host.editing = { kind: "edit" };
            first.render(host);
            await until(() => !!first.document.querySelector(".composer"));
            assert.deepStrictEqual(first.view.saved, expected);

            // The extension host outlives the webview and remembers what it was told.
            for (const message of first.messages) {
                if (message.type === "select") {
                    host.selected = { patchId: message.patchId!, path: message.path };
                    host.selectionVersion = message.selectionVersion!;
                }
            }

            const second = await open(first.view.saved, host);
            assert.strictEqual(second.document.querySelector("table")!.outerHTML, first.document.querySelector("table")!.outerHTML);
            assert.strictEqual(second.document.querySelector(".composer")!.outerHTML, first.document.querySelector(".composer")!.outerHTML);
            assert.strictEqual(second.view.scrollY, 140);
            // The live state is saved again after rendering, so a saved field that was not restored shows up here.
            await until(() => second.view.saved !== first.view.saved);
            assert.deepStrictEqual(second.view.saved, expected);
            assert.ok(!second.messages.some((message) => message.type === "select"), "a host that knows the cursor needs no correction");

            const missedByHost = await open(first.view.saved, { ...host, selected: { patchId: "I:" }, selectionVersion: 0 });
            assert.strictEqual(missedByHost.selectedRow()?.dataset.path, "patch-b/second.ts");
            assert.deepStrictEqual(missedByHost.messages.at(-1), { type: "select", patchId: "P:patch-b", path: "patch-b/second.ts", selectionVersion: 1 });

            const movedByHost = await open(first.view.saved, { ...host, selected: { patchId: "I:" } });
            assert.strictEqual(movedByHost.selectedRow()?.dataset.patchId, "I:", "the host's cursor wins unless the saved one is newer");
            assert.ok(!movedByHost.messages.some((message) => message.type === "select"));
        } finally {
            webviews.forEach((webview) => webview.dom.window.close());
        }
    });

    test("marks patches without a commit message or without changes", async () => {
        const webview = await openWebview(undefined);
        const row = { kind: "+" as const, status: "+" as const, expanded: false, marked: false, empty: false, highlighted: false, files: [] };
        const state: StGitViewState = {
            branch: "feature/messages",
            submodule: "",
            notice: "",
            noticeCommand: "",
            selected: { patchId: "P:described" },
            selectionVersion: 0,
            loading: false,
            editing: null,
            review: null,
            fileCounts: {},
            rows: [
                { ...row, id: "H:0123abc", kind: "H", title: "" },
                { ...row, id: "P:fix-typo", title: "" },
                { ...row, id: "P:placeholder", title: "Not written yet", empty: true },
                { ...row, id: "P:blank", title: "", empty: true },
                { ...row, id: "P:described", title: "Described patch" },
            ],
        };
        const entry = (id: string) => webview.document.querySelector<HTMLTableRowElement>(`tr[data-patch-id="${id}"]`)!;
        const tags = (id: string) => [...entry(id).querySelectorAll(".name .tag")].map((tag) => `${tag.className}: ${tag.textContent}`);
        const text = (id: string) => entry(id).querySelector(".name")!.textContent;
        try {
            webview.render(state);
            await until(() => webview.document.querySelectorAll("tr[data-row]").length === 5);
            // Only the tag, without the patch name
            assert.deepStrictEqual(tags("P:fix-typo"), ["tag no-message: no message"]);
            assert.strictEqual(text("P:fix-typo"), "no message");
            assert.strictEqual(entry("P:fix-typo").title, "No commit message");
            assert.deepStrictEqual(tags("H:0123abc"), ["tag no-message: no message"]);
            assert.deepStrictEqual(tags("P:placeholder"), ["tag empty: empty"]);
            assert.strictEqual(text("P:placeholder"), "emptyNot written yet");
            assert.strictEqual(entry("P:placeholder").title, "Not written yet (empty patch)");
            assert.deepStrictEqual(tags("P:blank"), ["tag empty: empty", "tag no-message: no message"]);
            assert.strictEqual(entry("P:blank").title, "No commit message (empty patch)");
            assert.deepStrictEqual(tags("P:described"), []);
            assert.strictEqual(entry("P:described").title, "Described patch");

            // Giving the patch a message and changes redraws its row
            state.rows[3] = { ...state.rows[3], title: "Fix a typo", empty: false };
            webview.render(state);
            await until(() => text("P:blank") === "Fix a typo");
            assert.deepStrictEqual(tags("P:blank"), []);
        } finally {
            webview.dom.window.close();
        }
    });

    test("keeps the Status column as narrow as its one-character symbols", async () => {
        const webview = await openWebview(undefined);
        const style = webview.document.createElement("style");
        style.textContent = readFileSync(path.resolve(__dirname, "../../../out/webview/index.css"), "utf8");
        webview.document.head.append(style);
        const state: StGitViewState = {
            branch: "feature/columns",
            submodule: "",
            notice: "",
            noticeCommand: "",
            selected: { patchId: "P:patch" },
            selectionVersion: 0,
            loading: false,
            editing: null,
            review: null,
            fileCounts: { "P:patch": 1 },
            rows: [
                {
                    id: "P:patch",
                    kind: "+",
                    status: "+",
                    title: "Patch",
                    expanded: true,
                    marked: false,
                    empty: false,
                    highlighted: false,
                    files: [{ path: "file.txt", kind: "M", srcMode: "100644", destMode: "100644", highlighted: false }],
                },
            ],
        };
        try {
            webview.render(state);
            await until(() => !!webview.document.querySelector('tr[data-path="file.txt"]'));
            assert.deepStrictEqual(
                [...webview.document.querySelectorAll("tbody .symbol")].map((cell) => cell.textContent),
                ["+", "M"],
            );
            const heading = webview.document.querySelectorAll("th")[1];
            // jsdom does not lay out the table, so this reads the width that the stylesheet gives the column
            assert.ok(parseFloat(webview.dom.window.getComputedStyle(heading).width) <= 12, "one character fits in 12 pixels");
            // The heading does not fit, but screen readers still name the column
            assert.strictEqual(heading.querySelector(".visually-hidden")?.textContent, "Status");
        } finally {
            webview.dom.window.close();
        }
    });

    test("shows only the file counts of patches in the Files column", async () => {
        const webview = await openWebview(undefined);
        const style = webview.document.createElement("style");
        style.textContent = readFileSync(path.resolve(__dirname, "../../../out/webview/index.css"), "utf8");
        webview.document.head.append(style);
        const state: StGitViewState = {
            branch: "feature/columns",
            submodule: "",
            notice: "",
            noticeCommand: "",
            selected: { patchId: "P:patch" },
            selectionVersion: 0,
            loading: false,
            editing: null,
            review: null,
            fileCounts: { "P:patch": 1 },
            rows: [
                {
                    id: "P:patch",
                    kind: "+",
                    status: "+",
                    title: "Patch",
                    expanded: true,
                    marked: false,
                    empty: false,
                    highlighted: false,
                    files: [{ path: "old.txt", kind: "R", destination: { path: "new.txt", similarity: 100 }, srcMode: "100644", destMode: "100644", highlighted: false }],
                },
            ],
        };
        try {
            webview.render(state);
            await until(() => !!webview.document.querySelector('tr[data-path="old.txt"]'));
            const patch = webview.document.querySelector<HTMLTableRowElement>('tr[data-patch-id="P:patch"]:not(.file)')!;
            const file = webview.document.querySelector<HTMLTableRowElement>('tr[data-path="old.txt"]')!;
            assert.strictEqual(patch.lastElementChild?.textContent, "1");
            // The letter in the Status column shows the kind of change, and the tooltip spells it out
            assert.strictEqual(file.lastElementChild?.textContent, "");
            assert.strictEqual(file.querySelector(".symbol")?.textContent, "R");
            assert.strictEqual(file.title, "Rename 100%: old.txt → new.txt");
            const heading = webview.document.querySelectorAll("th")[3];
            // jsdom does not lay out the table, so this reads the width that the stylesheet gives the column
            assert.ok(parseFloat(webview.dom.window.getComputedStyle(heading).width) <= 40, "its heading and the counts fit in 40 pixels");
        } finally {
            webview.dom.window.close();
        }
    });

    test("keeps a long branch name on one line and shows all of it in its tooltip", async () => {
        const webview = await openWebview(undefined);
        const style = webview.document.createElement("style");
        style.textContent = readFileSync(path.resolve(__dirname, "../../../out/webview/index.css"), "utf8");
        webview.document.head.append(style);
        const branch = "emaus/660-unable-to-change-product-is-visible <-> upstream/*";
        const state: StGitViewState = {
            branch,
            submodule: "",
            notice: "",
            noticeCommand: "",
            selected: { patchId: "" },
            selectionVersion: 0,
            loading: false,
            editing: null,
            review: null,
            fileCounts: {},
            rows: [],
        };
        try {
            webview.render(state);
            await until(() => webview.document.querySelector(".branch")?.textContent === branch);
            const name = webview.document.querySelector<HTMLElement>(".branch")!;
            const { whiteSpace, overflow, textOverflow } = webview.dom.window.getComputedStyle(name);
            assert.deepStrictEqual({ whiteSpace, overflow, textOverflow }, { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" });
            assert.strictEqual(name.title, branch);
        } finally {
            webview.dom.window.close();
        }
    });

    test("shows loading as a line along the bottom of the header, without room of its own", async () => {
        const webview = await openWebview(undefined);
        const { dom, document } = webview;
        const style = document.createElement("style");
        style.textContent = readFileSync(path.resolve(__dirname, "../../../out/webview/index.css"), "utf8");
        document.head.append(style);
        const state: StGitViewState = {
            branch: "feature/loading",
            submodule: "",
            notice: "",
            noticeCommand: "",
            selected: { patchId: "" },
            selectionVersion: 0,
            loading: true,
            editing: null,
            review: null,
            fileCounts: {},
            rows: [],
        };
        try {
            webview.render(state);
            await until(() => !!document.querySelector(".loading.active"));
            const line = document.querySelector<HTMLElement>(".loading")!;
            assert.strictEqual(line.closest(".heading"), null, "the branch name and the buttons keep all of their row");
            assert.strictEqual(line.parentElement, document.querySelector("header"));
            assert.strictEqual(dom.window.getComputedStyle(line.parentElement!).position, "relative");
            const { position, bottom, height } = dom.window.getComputedStyle(line);
            assert.deepStrictEqual({ position, bottom, height }, { position: "absolute", bottom: "-1px", height: "2px" });
            const progress = line.querySelector<HTMLElement>(".progress")!;
            assert.strictEqual(dom.window.getComputedStyle(progress).width, "30%");
            // With reduced motion, a line across the whole header stands still
            document.body.classList.add("vscode-reduce-motion");
            assert.strictEqual(dom.window.getComputedStyle(progress).width, "100%");
            assert.strictEqual(dom.window.getComputedStyle(progress).animationName, "none");

            webview.render({ ...state, loading: false });
            await until(() => !document.querySelector(".loading.active"));
            assert.strictEqual(dom.window.getComputedStyle(progress).visibility, "hidden");
        } finally {
            dom.window.close();
        }
    });

    test("leaves the branch name room in a narrow pane by hiding the buttons that have keys", async () => {
        const webview = await openWebview(undefined);
        const { dom, document } = webview;
        const style = document.createElement("style");
        style.textContent = readFileSync(path.resolve(__dirname, "../../../out/webview/index.css"), "utf8");
        document.head.append(style);
        // jsdom does not apply media queries, so this applies those of the form (max-width: ...px) for a pane as wide as given
        const hiddenButtons = (width: number) => {
            const rules = [...style.sheet!.cssRules].flatMap((rule) => {
                const maxWidth = /^\(max-width:\s*(\d+)px\)$/.exec((rule as CSSMediaRule).media?.mediaText ?? "")?.[1];
                return maxWidth !== undefined && width <= Number(maxWidth) ? [...(rule as CSSMediaRule).cssRules] : [];
            });
            return [...document.querySelectorAll("header button")]
                .filter((button) => rules.some((rule) => (rule as CSSStyleRule).style?.display === "none" && button.matches((rule as CSSStyleRule).selectorText)))
                .map((button) => button.getAttribute("aria-label"));
        };
        try {
            webview.render({
                branch: "emaus/660-unable-to-change-product-is-visible <-> upstream/*",
                submodule: "",
                notice: "",
                noticeCommand: "",
                selected: { patchId: "" },
                selectionVersion: 0,
                loading: false,
                editing: null,
                review: null,
                fileCounts: {},
                rows: [],
            });
            await until(() => document.querySelectorAll("header button").length === 5);
            assert.deepStrictEqual(hiddenButtons(600), []);
            assert.deepStrictEqual(hiddenButtons(340), ["Reload status", "Refresh patch", "New patch"]);
        } finally {
            dom.window.close();
        }
    });

    test("the View menu shows the view options, toggles them and closes on Escape", async () => {
        const webview = await openWebview(undefined);
        const { dom, document, messages } = webview;
        const button = () => document.querySelector<HTMLButtonElement>('header button[aria-label="View options"]');
        const menu = () => document.querySelector("[role=menu]");
        try {
            webview.render({
                branch: "feature/view",
                submodule: "",
                notice: "",
                noticeCommand: "",
                selected: { patchId: "" },
                selectionVersion: 0,
                loading: false,
                editing: null,
                review: null,
                fileCounts: {},
                rows: [],
                view: { unknownFiles: true, patchNames: false, ignoredFiles: false, indexPosition: "middle" },
            });
            await until(() => !!button());
            assert.strictEqual(menu(), null);
            button()!.click();
            await until(() => !!menu());
            assert.strictEqual(button()!.getAttribute("aria-expanded"), "true");
            const items = [...document.querySelectorAll<HTMLElement>("[role=menuitemcheckbox]")];
            assert.deepStrictEqual(
                items.map((item) => [item.querySelector(".label")?.textContent, item.querySelector("kbd")?.textContent, item.getAttribute("aria-checked")]),
                [
                    ["Unknown files", "t u", "true"],
                    ["Patch names", "t n", "false"],
                    ["Ignored files", "t i", "false"],
                ],
            );
            const positions = [...document.querySelectorAll<HTMLElement>("[role=menuitemradio]")];
            assert.deepStrictEqual(
                positions.map((item) => [item.querySelector(".label")?.textContent, item.getAttribute("aria-checked")]),
                [
                    ["Above the patches", "false"],
                    ["Between applied and unapplied", "true"],
                    ["Below all patches", "false"],
                ],
            );
            await until(() => document.activeElement === items[0]);
            items[0].click();
            assert.deepStrictEqual(messages.at(-1), { type: "command", command: "stgit.toggleShowingUnknown" });
            assert.ok(menu(), "the menu stays open, for the next option");
            positions[2].click();
            assert.deepStrictEqual(messages.at(-1), { type: "setIndexPosition", position: "bottom" });
            items[0].dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
            assert.strictEqual(document.activeElement, positions[2], "the arrow keys go around the options and the positions");
            items[0].dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
            await until(() => !menu());
            assert.strictEqual(document.activeElement, button());
        } finally {
            dom.window.close();
        }
    });

    test("shows the names of patches before their descriptions while the view option is on", async () => {
        const webview = await openWebview(undefined);
        const { document } = webview;
        const row = { marked: false, empty: false, highlighted: false, expanded: false, files: [] };
        const state = (patchNames: boolean): StGitViewState => ({
            branch: "feature/names",
            submodule: "",
            notice: "",
            noticeCommand: "",
            selected: { patchId: "P:a-patch" },
            selectionVersion: 0,
            loading: false,
            editing: null,
            review: null,
            fileCounts: {},
            rows: [
                { ...row, id: "H:commit", kind: "H", title: "A commit" },
                { ...row, id: "P:a-patch", kind: "+", status: ">", title: "A patch", name: "a-patch" },
                { ...row, id: "W:", kind: "W", title: "" },
            ],
            view: { unknownFiles: false, patchNames, ignoredFiles: false, indexPosition: "middle" },
        });
        const names = () => [...document.querySelectorAll(".patch-name")].map((name) => [name.closest("tr")?.dataset.patchId, name.textContent, name.getAttribute("title")]);
        try {
            webview.render(state(false));
            await until(() => !!webview.selectedRow());
            assert.deepStrictEqual(names(), []);
            webview.render(state(true));
            await until(() => names().length > 0);
            assert.deepStrictEqual(names(), [["P:a-patch", "a-patch", "a-patch"]]);
            assert.strictEqual(document.querySelector('tr[data-patch-id="P:a-patch"] .name')?.textContent, "a-patchA patch");
            webview.render(state(false));
            await until(() => names().length === 0);
        } finally {
            webview.dom.window.close();
        }
    });

    test("says which files the Work Tree lists besides the changed ones, and calls an ignored file ignored", () => {
        const workTree: StGitViewRow = { id: "W:", kind: "W", title: "", expanded: true, marked: false, empty: false, highlighted: false, files: [] };
        assert.strictEqual(rowDescription({ ...workTree }), "Work Tree");
        assert.strictEqual(rowDescription({ ...workTree, untracked: true }), "Work Tree [+untracked]");
        assert.strictEqual(rowDescription({ ...workTree, ignored: true }), "Work Tree [+ignored]");
        assert.strictEqual(rowDescription({ ...workTree, untracked: true, ignored: true }), "Work Tree [+untracked +ignored]");
        assert.strictEqual(fileStatus({ path: "build/", kind: "I", srcMode: "000000", destMode: "000000", highlighted: false }), "Ignored");
    });

    test("describes each changed file from what Git reports about it", async () => {
        const webview = await openWebview(undefined);
        const file = (path: string, kind: StGitChangeKind, fields: Partial<StGitViewFile> = {}): StGitViewFile => ({
            path,
            kind,
            srcMode: "100644",
            destMode: "100644",
            highlighted: false,
            ...fields,
        });
        const files = [
            file("old.txt", "R", { destination: { path: "new.txt", similarity: 91 } }),
            file("copy.txt", "C", { destination: { path: "copied.txt", similarity: 80 } }),
            file("run.sh", "M", { destMode: "100755" }),
            file("data.sh", "M", { srcMode: "100755" }),
            file("added.sh", "A", { srcMode: "000000", destMode: "100755" }),
            file("theirs.txt", "U", { srcMode: "000000", destMode: "100755", stages: { base: true, ours: true, theirs: false } }),
            file("ours.txt", "U", { stages: { base: true, ours: false, theirs: true } }),
            file("both.txt", "U", { stages: { base: false, ours: true, theirs: true } }),
            file("all.txt", "U", { stages: { base: true, ours: true, theirs: true } }),
            file("base.txt", "U", { stages: { base: true, ours: false, theirs: false } }),
            file("vendor/lib", "M", { srcMode: "160000", destMode: "160000" }),
            file("notes.txt", "O", { srcMode: "000000", destMode: "000000" }),
            file("odd.txt", "X"),
        ];
        try {
            webview.render({
                branch: "feature/files",
                submodule: "",
                notice: "",
                noticeCommand: "",
                selected: { patchId: "I:" },
                selectionVersion: 0,
                loading: false,
                editing: null,
                review: null,
                fileCounts: {},
                rows: [{ id: "I:", kind: "I", title: "", expanded: true, marked: false, empty: false, highlighted: false, files }],
            });
            await until(() => webview.document.querySelectorAll("tr.file").length === files.length);
            const rows = [...webview.document.querySelectorAll<HTMLTableRowElement>("tr.file")];
            assert.deepStrictEqual(
                rows.map((row) => row.title),
                [
                    "Rename 91%: old.txt → new.txt",
                    "Copy: copy.txt → copied.txt",
                    "Modified +x: run.sh",
                    "Modified -x: data.sh",
                    "Added +x: added.sh",
                    "Unresolved (deleted by them): theirs.txt",
                    "Unresolved (deleted by us): ours.txt",
                    "Unresolved (added by both): both.txt",
                    "Unresolved: all.txt",
                    "Unresolved (stage 1): base.txt",
                    "Modified: vendor/lib (submodule)",
                    "<unknown>: notes.txt",
                    "X-Unknown: odd.txt",
                ],
            );
            assert.strictEqual(rows[0].querySelector(".name")?.textContent, "91%old.txt → new.txt");
            assert.strictEqual(rows[10].querySelector(".name")?.textContent, "submodulevendor/lib");
        } finally {
            webview.dom.window.close();
        }
    });

    test("shows how similar a renamed file is to its old version before its name", async () => {
        const webview = await openWebview(undefined);
        const file = (path: string, kind: StGitChangeKind, fields: Partial<StGitViewFile> = {}): StGitViewFile => ({
            path,
            kind,
            srcMode: "100644",
            destMode: "100644",
            highlighted: false,
            ...fields,
        });
        const files = [
            file("src/a/very/long/path/to/the/old/name.ts", "R", { destination: { path: "src/a/very/long/path/to/the/new/name.ts", similarity: 91 } }),
            file("copy.txt", "C", { destination: { path: "copied.txt", similarity: 80 } }),
            file("file.txt", "M"),
        ];
        try {
            webview.render({
                branch: "feature/renames",
                submodule: "",
                notice: "",
                noticeCommand: "",
                selected: { patchId: "I:" },
                selectionVersion: 0,
                loading: false,
                editing: null,
                review: null,
                fileCounts: {},
                rows: [{ id: "I:", kind: "I", title: "", expanded: true, marked: false, empty: false, highlighted: false, files }],
            });
            await until(() => webview.document.querySelectorAll("tr.file").length === files.length);
            const tags = [...webview.document.querySelectorAll("tr.file .name")].map((name) => [...name.querySelectorAll(".tag")].map((tag) => tag.textContent));
            assert.deepStrictEqual(tags, [["91%"], [], []]);
            // Before the name, so that a long path never cuts it off
            const name = webview.document.querySelector("tr.file .name")!;
            assert.strictEqual(name.firstElementChild?.className, "tag similarity");
        } finally {
            webview.dom.window.close();
        }
    });

    test("describes each row from what StGit and Git report about it", async () => {
        const webview = await openWebview(undefined);
        const row = { expanded: false, marked: false, empty: false, highlighted: false, files: [] };
        const rows: StGitViewState["rows"] = [
            { ...row, id: "H:0123abc", kind: "H", title: "0123abc Release 1.0", longMessage: true },
            { ...row, id: "P:applied", kind: "+", status: "+", title: "Applied patch" },
            { ...row, id: "P:top", kind: "+", status: ">", title: "Top patch", longMessage: true },
            { ...row, id: "P:hidden", kind: "+", status: "!", title: "Hidden patch" },
            { ...row, id: "P:blank", kind: "+", status: "+", title: "" },
            { ...row, id: "I:", kind: "I", title: "" },
            { ...row, id: "W:", kind: "W", title: "", untracked: true },
            { ...row, id: "P:popped", kind: "-", status: "-", title: "Popped patch" },
        ];
        const state: StGitViewState = {
            branch: "feature/rows",
            submodule: "",
            notice: "",
            noticeCommand: "",
            selected: { patchId: "I:" },
            selectionVersion: 0,
            loading: false,
            editing: null,
            review: null,
            fileCounts: {},
            rows,
        };
        try {
            webview.render(state);
            await until(() => webview.document.querySelectorAll("tr.entry").length === rows.length);
            const shown = [...webview.document.querySelectorAll<HTMLTableRowElement>("tr.entry")].map((entry) => [
                entry.querySelector(".symbol")!.textContent,
                entry.querySelector(".name")!.textContent,
                entry.title,
            ]);
            assert.deepStrictEqual(shown, [
                ["", "0123abc Release 1.0 […]", "0123abc Release 1.0 […]"],
                ["+", "Applied patch", "Applied patch"],
                [">", "Top patch […]", "Top patch […]"],
                ["!", "Hidden patch", "Hidden patch"],
                ["+", "no message", "No commit message"],
                ["", "Index", "Index"],
                ["", "Work Tree [+untracked]", "Work Tree [+untracked]"],
                ["-", "Popped patch", "Popped patch"],
            ]);

            // The Work Tree says whether it lists untracked files
            webview.render({ ...state, rows: rows.map((entry) => (entry.kind === "W" ? { ...entry, untracked: false } : entry)) });
            await until(() => webview.document.querySelector('tr[data-patch-id="W:"] .name')?.textContent === "Work Tree");
        } finally {
            webview.dom.window.close();
        }
    });

    test("uses Left and Right to change level and Space to expand or collapse the focused heading", async () => {
        const webview = await openWebview(undefined);
        const { dom, document, messages } = webview;
        const style = document.createElement("style");
        style.textContent = readFileSync(path.resolve(__dirname, "../../../out/webview/index.css"), "utf8");
        document.head.append(style);
        const selectionBackground = "rgb(5, 40, 90)";
        document.documentElement.style.setProperty("--vscode-list-activeSelectionBackground", selectionBackground);
        document.documentElement.style.setProperty("--vscode-focusBorder", "#93c5fd");
        const outlinedPatches = () =>
            [...document.querySelectorAll("tbody")]
                .filter((section) => dom.window.getComputedStyle(section).outline.includes("solid"))
                .map((section) => section.querySelector("tr")?.dataset.patchId);
        const selectedBackgroundRows = () =>
            [...document.querySelectorAll<HTMLTableRowElement>("tbody tr")]
                .filter((row) => dom.window.getComputedStyle(row).backgroundColor === selectionBackground)
                .map((row) => row.dataset.path ?? row.dataset.patchId);
        const file = (name: string): StGitViewFile => ({ path: name, kind: "M", srcMode: "100644", destMode: "100644", highlighted: false });
        const row = { title: "", expanded: true, marked: false, empty: false, highlighted: false, files: [] };
        const state: StGitViewState = {
            branch: "feature/motions",
            submodule: "",
            notice: "",
            noticeCommand: "",
            selected: { patchId: "P:patch" },
            selectionVersion: 0,
            loading: false,
            editing: null,
            review: null,
            fileCounts: {},
            rows: [
                { ...row, id: "H:commit", kind: "H", files: [file("committed.ts")] },
                { ...row, id: "P:patch", kind: "+", expanded: false, files: [file("shared.ts"), file("other.ts")] },
                { ...row, id: "I:", kind: "I" },
                { ...row, id: "W:", kind: "W", files: [file("shared.ts")] },
            ],
        };
        const cursorAt = async (patchId: string, path?: string) => {
            await until(() => webview.selectedRow()?.dataset.patchId === patchId && webview.selectedRow()?.dataset.path === path);
            assert.strictEqual(document.activeElement, webview.selectedRow());
        };
        try {
            webview.render(state);
            await until(() => !!webview.selectedRow());
            webview.selectedRow()?.focus();

            const beforeExpand = messages.length;
            assert.strictEqual(pressKey(dom, " "), true);
            assert.deepStrictEqual(messages.at(-1), { type: "setExpanded", patchId: "P:patch", expanded: true });
            await cursorAt("P:patch");
            state.rows[1].expanded = true;
            webview.render(state);
            await until(() => !!document.querySelector('tr[data-patch-id="P:patch"][data-path]'));
            assert.strictEqual(pressKey(dom, " ", { repeat: true }), true);
            assert.strictEqual(messages.length, beforeExpand + 1, "holding Space must not undo expansion");
            await cursorAt("P:patch");
            assert.deepStrictEqual(outlinedPatches(), ["P:patch"]);
            assert.deepStrictEqual(selectedBackgroundRows(), ["P:patch"]);

            pressKey(dom, "ArrowDown");
            await cursorAt("I:");
            pressKey(dom, "j");
            await cursorAt("W:");
            pressKey(dom, "Home");
            await cursorAt("H:commit");
            pressKey(dom, "j");
            await cursorAt("P:patch");

            pressKey(dom, "ArrowRight");
            await cursorAt("P:patch", "shared.ts");
            assert.deepStrictEqual(outlinedPatches(), []);
            assert.deepStrictEqual(selectedBackgroundRows(), ["shared.ts"]);
            pressKey(dom, "j");
            await cursorAt("P:patch", "other.ts");
            pressKey(dom, "k");
            await cursorAt("P:patch", "shared.ts");
            pressKey(dom, "End");
            await cursorAt("P:patch", "other.ts");
            pressKey(dom, "Home");
            await cursorAt("P:patch", "shared.ts");
            const beforeFileKeys = messages.length;
            pressKey(dom, "ArrowRight");
            pressKey(dom, " ");
            assert.strictEqual(messages.length, beforeFileKeys, "neither Right nor Space acts on a file");

            pressKey(dom, "ArrowLeft");
            const leave = messages.at(-1)!;
            assert.deepStrictEqual(leave, { type: "fileMotion", patchId: "P:patch", motion: "leave", selectionVersion: leave.selectionVersion });
            webview.navigate({ patchId: "P:patch" }, leave.selectionVersion!);
            webview.finishFileMotion(leave.selectionVersion!);
            await cursorAt("P:patch");
            assert.deepStrictEqual(outlinedPatches(), ["P:patch"]);
            pressKey(dom, "ArrowLeft");
            assert.strictEqual(messages.length, beforeFileKeys + 2, "Left on a heading must not collapse it");
            assert.strictEqual(pressKey(dom, " "), true);
            assert.deepStrictEqual(messages.at(-1), { type: "setExpanded", patchId: "P:patch", expanded: false });
            await cursorAt("P:patch");
            state.rows[1].expanded = false;
            webview.render(state);
            await until(() => !document.querySelector('tr[data-patch-id="P:patch"][data-path]'));
            assert.deepStrictEqual(outlinedPatches(), []);
            pressKey(dom, "End");
            await cursorAt("W:");

            // jsdom doesn't blur the row on a background click as Chromium does.
            const messageCount = messages.length;
            webview.selectedRow()?.blur();
            document.documentElement.click();
            assert.strictEqual(messages.length, messageCount, "clicking the background must not change the selection");
            assert.strictEqual(pressKey(dom, "k"), true);
            await cursorAt("I:");

            const toolbar = document.querySelector<HTMLButtonElement>('[aria-label="Reload status"]')!;
            toolbar.focus();
            toolbar.click();
            assert.strictEqual(pressKey(dom, "j"), false);
            assert.strictEqual(pressKey(dom, "ArrowLeft"), false);
            assert.strictEqual(pressKey(dom, " "), false, "Space on a toolbar button is left to the browser");
            assert.strictEqual(document.activeElement, toolbar);
        } finally {
            dom.window.close();
        }
    });

    test("Right expands and enters a collapsed patch without overriding newer cursor movement", async () => {
        const webview = await openWebview(undefined);
        const { dom, document, messages } = webview;
        const row = { title: "", marked: false, empty: false, highlighted: false, expanded: false, files: [] };
        const state: StGitViewState = {
            branch: "feature/enter-patch",
            submodule: "",
            notice: "",
            noticeCommand: "",
            selected: { patchId: "P:patch" },
            selectionVersion: 0,
            loading: false,
            editing: null,
            review: null,
            fileCounts: {},
            rows: [
                { ...row, id: "P:patch", kind: "+" },
                { ...row, id: "I:", kind: "I" },
            ],
        };
        const files = ["first.ts", "second.ts"].map((path): StGitViewFile => ({ path, kind: "M", srcMode: "100644", destMode: "100644", highlighted: false }));
        const revealed: HTMLElement[] = [];
        dom.window.HTMLElement.prototype.scrollIntoView = function () {
            revealed.push(this);
        };
        try {
            webview.render(state);
            await until(() => !!webview.selectedRow());
            webview.selectedRow()?.focus();
            pressKey(dom, "ArrowRight");
            assert.deepStrictEqual(messages.at(-1), { type: "fileMotion", patchId: "P:patch", motion: "enter", selectionVersion: 1 });
            assert.strictEqual(webview.selectedRow()?.dataset.path, undefined);

            state.rows[0] = { ...state.rows[0], expanded: true, files };
            webview.navigate({ patchId: "P:patch", path: "first.ts" }, 1);
            webview.render(state);
            webview.finishFileMotion(1);
            await until(() => webview.selectedRow()?.dataset.path === "first.ts");
            assert.strictEqual(document.activeElement, webview.selectedRow());
            assert.deepStrictEqual(revealed, [webview.selectedRow()]);
            assert.deepStrictEqual(messages.at(-1), { type: "select", patchId: "P:patch", path: "first.ts", selectionVersion: 1 });

            pressKey(dom, "ArrowLeft");
            assert.deepStrictEqual(messages.at(-1), { type: "fileMotion", patchId: "P:patch", motion: "leave", selectionVersion: 2 });
            state.rows[0] = { ...state.rows[0], expanded: false, files: [] };
            webview.navigate({ patchId: "P:patch" }, 2);
            webview.render(state);
            webview.finishFileMotion(2);
            await until(() => webview.selectedRow()?.dataset.expanded === "false" && !document.querySelector("tr[data-path]"));
            assert.strictEqual(document.activeElement, webview.selectedRow());
            pressKey(dom, "ArrowRight");
            assert.deepStrictEqual(messages.at(-1), { type: "fileMotion", patchId: "P:patch", motion: "enter", selectionVersion: 3 });
            pressKey(dom, "ArrowDown");
            await until(() => webview.selectedRow()?.dataset.patchId === "I:");
            state.rows[0] = { ...state.rows[0], expanded: true, files };
            webview.navigate({ patchId: "P:patch", path: "first.ts" }, 3);
            webview.render(state);
            webview.finishFileMotion(3);
            await until(() => !!document.querySelector("tr[data-path]"));
            assert.strictEqual(webview.selectedRow()?.dataset.patchId, "I:");
            assert.strictEqual(document.activeElement, webview.selectedRow());
        } finally {
            dom.window.close();
        }
    });

    test("Up and Down continue into adjacent sections, including through empty lists", async () => {
        const webview = await openWebview(undefined);
        const { dom, document, messages } = webview;
        const file = (path: string): StGitViewFile => ({ path, kind: "M", srcMode: "100644", destMode: "100644", highlighted: false });
        const row = { title: "", marked: false, empty: false, highlighted: false, expanded: false, files: [] };
        const state: StGitViewState = {
            branch: "feature/file-traversal",
            submodule: "",
            notice: "",
            noticeCommand: "",
            selected: { patchId: "P:a", path: "a.ts" },
            selectionVersion: 0,
            loading: false,
            editing: null,
            review: null,
            fileCounts: {},
            rows: [
                { ...row, id: "H:commit", kind: "H" },
                { ...row, id: "P:a", kind: "+", expanded: true, files: [file("a.ts")] },
                { ...row, id: "P:empty", kind: "+", empty: true },
                { ...row, id: "W:", kind: "W" },
            ],
        };
        try {
            webview.render(state);
            await until(() => !!webview.selectedRow());
            webview.selectedRow()?.focus();
            pressKey(dom, "k");
            assert.deepStrictEqual(messages.at(-1), { type: "fileMotion", patchId: "P:a", motion: "previous", selectionVersion: 1 });
            const pending = messages.length;
            pressKey(dom, "k", { repeat: true });
            assert.strictEqual(messages.length, pending);

            webview.navigate({ patchId: "H:commit", path: "last.ts" }, 1);
            state.rows[0] = { ...state.rows[0], expanded: true, files: [file("first.ts"), file("last.ts")] };
            state.rows[1] = { ...state.rows[1], expanded: false, files: [] };
            webview.render(state);
            webview.finishFileMotion(1);
            await until(() => webview.selectedRow()?.dataset.path === "last.ts");
            assert.strictEqual(document.activeElement, webview.selectedRow());
            assert.deepStrictEqual(messages.slice(pending), [{ type: "select", patchId: "H:commit", path: "last.ts", selectionVersion: 1 }]);

            pressKey(dom, "ArrowDown");
            assert.deepStrictEqual(messages.at(-1), { type: "fileMotion", patchId: "H:commit", motion: "next", selectionVersion: 2 });
            webview.navigate({ patchId: "P:a", path: "a.ts" }, 2);
            state.rows[1] = { ...state.rows[1], expanded: true, files: [file("a.ts")] };
            webview.render(state);
            webview.finishFileMotion(2);
            await until(() => webview.selectedRow()?.dataset.path === "a.ts");

            pressKey(dom, "j");
            assert.deepStrictEqual(messages.at(-1), { type: "fileMotion", patchId: "P:a", motion: "next", selectionVersion: 3 });
            webview.navigate({ patchId: "P:empty", emptyList: true }, 3);
            state.rows[2] = { ...state.rows[2], expanded: true };
            webview.render(state);
            webview.finishFileMotion(3);
            await until(() => webview.selectedRow()?.dataset.emptyList === "true");
            assert.strictEqual(webview.selectedRow()?.textContent, "No files");
            assert.strictEqual(document.activeElement, webview.selectedRow());
            assert.deepStrictEqual(messages.at(-1), { type: "select", patchId: "P:empty", emptyList: true, selectionVersion: 3 });

            pressKey(dom, "ArrowDown");
            assert.deepStrictEqual(messages.at(-1), { type: "fileMotion", patchId: "P:empty", motion: "next", selectionVersion: 4 });
            webview.navigate({ patchId: "W:", path: "work.ts" }, 4);
            state.rows[2] = { ...state.rows[2], expanded: false };
            state.rows[3] = { ...state.rows[3], expanded: true, files: [file("work.ts")] };
            webview.render(state);
            webview.finishFileMotion(4);
            await until(() => webview.selectedRow()?.dataset.path === "work.ts");

            pressKey(dom, "ArrowUp");
            webview.navigate({ patchId: "P:empty", emptyList: true }, 5);
            state.rows[2] = { ...state.rows[2], expanded: true };
            webview.render(state);
            webview.finishFileMotion(5);
            await until(() => webview.selectedRow()?.dataset.emptyList === "true");
            pressKey(dom, "ArrowLeft");
            assert.deepStrictEqual(messages.at(-1), { type: "fileMotion", patchId: "P:empty", motion: "leave", selectionVersion: 6 });
            webview.navigate({ patchId: "P:empty" }, 6);
            webview.finishFileMotion(6);
            await until(() => webview.selectedRow()?.dataset.expanded === "true");
            pressKey(dom, "ArrowRight");
            await until(() => webview.selectedRow()?.dataset.emptyList === "true");
            assert.deepStrictEqual(messages.at(-1), { type: "select", patchId: "P:empty", emptyList: true, selectionVersion: 7 });
        } finally {
            dom.window.close();
        }
    });

    test("{ and } move to the start of the previous and next groups of rows", async () => {
        const webview = await openWebview(undefined);
        const { dom, messages } = webview;
        const row = { title: "", marked: false, empty: false, highlighted: false, expanded: false, files: [] };
        const state: StGitViewState = {
            branch: "feature/groups",
            submodule: "",
            notice: "",
            noticeCommand: "",
            selected: { patchId: "P:b", path: "b.ts" },
            selectionVersion: 0,
            loading: false,
            editing: null,
            review: null,
            fileCounts: {},
            rows: [
                { ...row, id: "H:one", kind: "H" },
                { ...row, id: "H:two", kind: "H" },
                { ...row, id: "P:a", kind: "+", status: "+" },
                { ...row, id: "P:b", kind: "+", status: ">", expanded: true, files: [{ path: "b.ts", kind: "M", srcMode: "100644", destMode: "100644", highlighted: false }] },
                { ...row, id: "I:", kind: "I" },
                { ...row, id: "W:", kind: "W" },
                { ...row, id: "P:c", kind: "-", status: "-" },
                { ...row, id: "P:d", kind: "-", status: "-" },
                { ...row, id: "P:hidden", kind: "-", status: "!" },
            ],
        };
        // Presses each key and waits for the cursor to reach the row given after it
        const press = async (...steps: ["{" | "}", string][]) => {
            for (const [key, expected] of steps) {
                pressKey(dom, key, { shiftKey: true });
                await until(() => webview.selectedRow()?.dataset.patchId === expected && !webview.selectedRow()?.dataset.path);
            }
        };
        try {
            webview.render(state);
            await until(() => !!webview.selectedRow());
            webview.selectedRow()?.focus();
            // From a file, to the start of its group
            await press(["{", "P:a"]);
            assert.deepStrictEqual(messages.at(-1), { type: "select", patchId: "P:a", selectionVersion: 1 });
            await press(["{", "H:one"]);
            const sent = messages.length;
            await press(["{", "H:one"]);
            assert.strictEqual(messages.length, sent, "there is no group above the first");
            await press(["}", "P:a"], ["}", "I:"], ["}", "W:"], ["}", "P:c"], ["}", "P:hidden"], ["}", "P:hidden"]);
            assert.strictEqual(messages.length, sent + 5, "there is no group below the last");
            await press(["{", "P:c"], ["{", "W:"]);
        } finally {
            dom.window.close();
        }
    });

    test("paging moves and scrolls by a page without changing levels", async () => {
        const webview = await openWebview(undefined);
        const { dom, document, view, messages } = webview;
        // jsdom has no layout: rows are 20px high in a window that fits five of them.
        Object.defineProperty(dom.window, "innerHeight", { value: 100 });
        Object.defineProperty(dom.window, "scrollBy", { value: (_x: number, y: number) => dom.window.scrollTo(0, view.scrollY + y) });
        dom.window.HTMLTableRowElement.prototype.getBoundingClientRect = function () {
            return { top: [...document.querySelectorAll("tr[data-row]")].indexOf(this) * 20 - view.scrollY, height: 20 } as DOMRect;
        };
        const cursorAt = async (patchId: string, path: string | undefined, scrollY: number) => {
            await until(() => webview.selectedRow()?.dataset.patchId === patchId && webview.selectedRow()?.dataset.path === path);
            assert.strictEqual(document.activeElement, webview.selectedRow());
            assert.strictEqual(view.scrollY, scrollY);
        };
        const file = (name: string): StGitViewFile => ({ path: name, kind: "M", srcMode: "100644", destMode: "100644", highlighted: false });
        const row = { title: "", marked: false, empty: false, highlighted: false };
        try {
            webview.render({
                branch: "feature/paging",
                submodule: "",
                notice: "",
                noticeCommand: "",
                selected: { patchId: "W:" },
                selectionVersion: 0,
                loading: false,
                editing: null,
                review: null,
                fileCounts: {},
                rows: [
                    {
                        ...row,
                        id: "W:",
                        kind: "W",
                        title: "",
                        expanded: true,
                        files: Array.from({ length: 12 }, (_, index) => file(`file-${index + 1}`)),
                    },
                    { ...row, id: "P:next", kind: "-", expanded: true, files: [file("next")] },
                ],
            });
            await until(() => !!webview.selectedRow());
            webview.selectedRow()?.focus();
            pressKey(dom, "ArrowRight");
            await cursorAt("W:", "file-1", 0);

            assert.strictEqual(pressKey(dom, "PageDown"), true);
            await cursorAt("W:", "file-5", 80);
            assert.deepStrictEqual(messages.at(-1), { type: "select", patchId: "W:", path: "file-5", selectionVersion: 2 });
            pressKey(dom, "PageDown");
            pressKey(dom, "PageDown");
            await cursorAt("W:", "file-12", 220);
            pressKey(dom, "PageDown");
            await cursorAt("W:", "file-12", 220);
            pressKey(dom, "PageUp");
            await cursorAt("W:", "file-8", 140);

            assert.strictEqual(pressKey(dom, "PageUp", { ctrlKey: true }), false, "Ctrl+PageUp is left to VS Code, which switches editor tabs");
            await cursorAt("W:", "file-8", 140);

            pressKey(dom, "PageUp");
            pressKey(dom, "PageUp");
            pressKey(dom, "PageUp");
            await cursorAt("W:", "file-1", 0);
            pressKey(dom, "ArrowLeft");
            const version = messages.at(-1)!.selectionVersion!;
            webview.navigate({ patchId: "W:" }, version);
            webview.finishFileMotion(version);
            await cursorAt("W:", undefined, 0);
            pressKey(dom, "PageDown");
            await cursorAt("P:next", undefined, 260);
            pressKey(dom, "PageUp");
            await cursorAt("W:", undefined, 0);
        } finally {
            dom.window.close();
        }
    });

    test("every piece of webview state is saved, kept by the host or deliberately transient", () => {
        // How each state holder in App.tsx survives VS Code recreating the webview. New state fails this test until it is listed here;
        // saved state must also be added to StGitWebviewState, which the recreation test above then refuses to compile without.
        const survival = {
            saved: ["selected", "selectedRef", "selectionVersion", "reviewHeight"],
            host: ["state", "currentState"],
            transient: ["restoring", "focusOrigin", "pendingNavigation", "pendingFileMotion", "menuOpen", "container", "reviewDetails", "drag", "dragging", "afterCtrlC"],
        };
        const file = path.resolve(__dirname, "../../../src/webview/App.tsx");
        const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
        const found: string[] = [];
        const visit = (node: ts.Node) => {
            if (ts.isVariableDeclaration(node)) {
                const hook = node.initializer && ts.isCallExpression(node.initializer) ? node.initializer.expression.getText() : "";
                const reassigned = ts.isVariableStatement(node.parent.parent) && (node.parent.flags & ts.NodeFlags.Let) !== 0;
                if (hook === "useState" || hook === "useRef" || reassigned) {
                    found.push(ts.isArrayBindingPattern(node.name) ? node.name.elements[0].getText() : node.name.getText());
                }
            }
            ts.forEachChild(node, visit);
        };
        visit(source);
        assert.deepStrictEqual(found.sort(), Object.values(survival).flat().sort(), "decide how new webview state survives recreation and list it in this test");
    });
});
