import * as assert from "assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import * as http from "http";
import * as os from "os";
import * as path from "path";
import { guideHtml, serveFolder, ServedFolder } from "@/guide-server";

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
        assert.match(html, /content="default-src 'none'; frame-src http:\/\/127\.0\.0\.1:4321; style-src 'nonce-a-nonce';"/);
        assert.doesNotMatch(html, /<script/);
    });
});
