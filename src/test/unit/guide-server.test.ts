import * as assert from "assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import * as http from "http";
import { JSDOM } from "jsdom";
import * as os from "os";
import * as path from "path";
import { guideHtml, keyboardShortcutsQuery, serveFolder, ServedFolder } from "@/guide-server";

// A request with the path as it is, which fetch would normalize first
function request(url: string, requestPath: string, method = "GET"): Promise<{ status: number; type: string; body: string }> {
    return new Promise((resolve, reject) => {
        const { hostname, port } = new URL(url);
        const outgoing = http.request({ hostname, port, path: requestPath, method }, (response) => {
            let body = "";
            response.on("data", (chunk) => (body += chunk));
            response.on("end", () => resolve({ status: response.statusCode ?? 0, type: response.headers["content-type"] ?? "", body }));
        });
        outgoing.on("error", reject);
        outgoing.end();
    });
}

suite("User guide server", () => {
    let parent: string;
    let served: ServedFolder;

    suiteSetup(async () => {
        // The built guide, and a file beside it that must not be served
        parent = mkdtempSync(path.join(os.tmpdir(), "stgit-guide-"));
        const root = path.join(parent, "guide");
        mkdirSync(path.join(root, "reference"), { recursive: true });
        mkdirSync(path.join(root, "assets"));
        writeFileSync(path.join(root, "index.html"), "<p>Start</p>");
        writeFileSync(path.join(root, "404.html"), "<p>Not here</p>");
        writeFileSync(path.join(root, "reference", "keys.html"), "<p>Keys</p>");
        writeFileSync(path.join(root, "assets", "app.js"), "run()");
        writeFileSync(path.join(parent, "secret.txt"), "secret");
        served = await serveFolder(root);
    });

    suiteTeardown(() => {
        served.close();
        rmSync(parent, { recursive: true, force: true });
    });

    test("serves the folder to this machine only", () => {
        assert.match(served.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    });

    test("serves the pages and assets of the guide, with their types", async () => {
        assert.deepStrictEqual(await request(served.url, "/"), { status: 200, type: "text/html; charset=utf-8", body: "<p>Start</p>" });
        assert.deepStrictEqual(await request(served.url, "/reference/keys.html"), { status: 200, type: "text/html; charset=utf-8", body: "<p>Keys</p>" });
        assert.deepStrictEqual(await request(served.url, "/assets/app.js?v=1"), { status: 200, type: "text/javascript; charset=utf-8", body: "run()" });
        assert.deepStrictEqual(await request(served.url, "/reference/keys.html", "HEAD"), { status: 200, type: "text/html; charset=utf-8", body: "" });
    });

    test("answers a page that isn't there with the guide's 404 page", async () => {
        assert.deepStrictEqual(await request(served.url, "/missing.html"), { status: 404, type: "text/html; charset=utf-8", body: "<p>Not here</p>" });
    });

    test("serves nothing outside the folder, and only reads", async () => {
        for (const outside of ["/../secret.txt", "/..%2fsecret.txt", "/%2e%2e/secret.txt", "/%E0%A4%A"]) {
            const response = await request(served.url, outside);
            assert.strictEqual(response.status, 404, outside);
            assert.doesNotMatch(response.body, /secret/, outside);
        }
        assert.strictEqual((await request(served.url, "/", "POST")).status, 405);
    });

    test("the panel's page frames the guide, and allows nothing else", () => {
        const html = guideHtml('http://127.0.0.1:4321/?appearance=dark&x="y"', "a-nonce");
        assert.match(html, /<iframe src="http:\/\/127\.0\.0\.1:4321\/\?appearance=dark&amp;x=&quot;y&quot;"/);
        assert.match(html, /content="default-src 'none'; frame-src http:\/\/127\.0\.0\.1:4321; style-src 'nonce-a-nonce'; script-src 'nonce-a-nonce';"/);
        assert.deepStrictEqual(
            [...html.matchAll(/<(script|style)( [^>]*)?>/g)].map((tag) => tag[0]),
            ['<style nonce="a-nonce">', '<script nonce="a-nonce">'],
        );
    });

    test("the panel's page passes on what the guide asks VS Code to open, and only from the guide", () => {
        const toExtension: unknown[] = [];
        const dom = new JSDOM(guideHtml("http://127.0.0.1:4321/", "a-nonce"), {
            runScripts: "dangerously",
            beforeParse: (window) => Object.assign(window, { acquireVsCodeApi: () => ({ postMessage: (message: unknown) => toExtension.push(message) }) }),
        });
        try {
            const frame = dom.window.document.querySelector("iframe")!.contentWindow!;
            const receive = (data: unknown, source: Window | null) => dom.window.dispatchEvent(new dom.window.MessageEvent("message", { data, source }));
            receive({ type: "stgit-open-keyboard-shortcuts", command: "stgit.refresh" }, frame);
            receive({ type: "stgit-open-keyboard-shortcuts" }, frame);
            receive({ type: "stgit-open-keyboard-shortcuts", command: { not: "a command" } }, frame);
            receive({ type: "stgit-open-keyboard-shortcuts", command: "stgit.refresh" }, null);
            receive({ type: "something else" }, frame);
            // Made in the page's window, whose Object is another one
            assert.deepStrictEqual(JSON.parse(JSON.stringify(toExtension)), [
                { type: "openKeyboardShortcuts", command: "stgit.refresh" },
                { type: "openKeyboardShortcuts" },
                { type: "openKeyboardShortcuts" },
            ]);
        } finally {
            dom.window.close();
        }
    });

    test("searches Keyboard Shortcuts for one of the extension's commands, or else for all of them", () => {
        const commands = ["stgit.refresh", "stgit.reload"];
        assert.strictEqual(keyboardShortcutsQuery("stgit.refresh", commands, "cedernaes.stgit-revived"), "@command:stgit.refresh");
        assert.strictEqual(keyboardShortcutsQuery("workbench.action.quit", commands, "cedernaes.stgit-revived"), "@ext:cedernaes.stgit-revived");
        assert.strictEqual(keyboardShortcutsQuery(undefined, commands, "cedernaes.stgit-revived"), "@ext:cedernaes.stgit-revived");
    });
});
