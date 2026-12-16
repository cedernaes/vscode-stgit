import * as assert from "assert";
import { mkdtempSync, readFileSync, rmSync } from "fs";
import * as os from "os";
import * as path from "path";
import * as ts from "typescript";
import { stgitWebviewDevServerHtml } from "@/stgit-webview";

function readConfig(file: string): Record<string, unknown> {
    const location = path.resolve(__dirname, "../../../.vscode", file);
    const parsed = ts.parseConfigFileTextToJson(location, readFileSync(location, "utf8"));
    assert.strictEqual(parsed.error, undefined);
    return parsed.config as Record<string, unknown>;
}

suite("Extension debug tasks", () => {
    test("compiles host and webview assets before starting watch for every launch", () => {
        const tasks = readConfig("tasks.json").tasks as {
            label: string;
            script?: string;
            isBackground?: boolean;
            dependsOn?: string[];
            dependsOrder?: string;
            problemMatcher?: { base: string; background: { activeOnStart: boolean; beginsPattern: string; endsPattern: string } };
        }[];
        const compile = tasks.find((task) => task.label === "stgit: compile");
        const watch = tasks.find((task) => task.label === "stgit: watch");
        const debug = tasks.find((task) => task.label === "stgit: debug");
        assert.strictEqual(compile?.script, "compile");
        assert.strictEqual(watch?.script, "watch");
        assert.strictEqual(watch?.isBackground, true);
        assert.strictEqual(watch?.problemMatcher?.base, "$tsc-watch");
        assert.strictEqual(watch?.problemMatcher?.background.activeOnStart, true);
        const readiness = watch!.problemMatcher!.background;
        assert.match("[0] 2:26:27 PM - Starting compilation in watch mode...", new RegExp(readiness.beginsPattern));
        assert.match("[0] 2:26:28 PM - Found 0 errors. Watching for file changes.", new RegExp(readiness.endsPattern));
        assert.doesNotMatch("[1] 2:26:28 PM - Found 0 errors. Watching for file changes.", new RegExp(readiness.endsPattern));
        assert.strictEqual(debug?.dependsOrder, "sequence");
        assert.deepStrictEqual(debug?.dependsOn, [compile.label, watch.label]);
        const launches = readConfig("launch.json").configurations as { preLaunchTask: string }[];
        assert.ok(launches.length > 0);
        assert.ok(launches.every((launch) => launch.preLaunchTask === debug.label));
    });

    test("loads the webview from the Vite dev server of the watch task when running the extension", async function () {
        this.timeout(30000);
        const root = path.resolve(__dirname, "../../..");
        const configFile = path.join(root, "vite.config.mjs");
        const launches = readConfig("launch.json").configurations as { name: string; env?: Record<string, string> }[];
        const runs = launches.filter((launch) => launch.name.startsWith("Run Extension"));
        assert.ok(runs.length > 0);
        const servers = new Set(runs.map((launch) => launch.env?.STGIT_WEBVIEW_DEV_SERVER));
        assert.strictEqual(servers.size, 1);
        const [url] = servers;
        const { createServer, loadConfigFromFile } = await import("vite");
        const loaded = await loadConfigFromFile({ command: "serve", mode: "development" }, configFile, root, "silent");
        assert.strictEqual(String(loaded?.config.server?.port), new URL(url!).port);

        // A server of its own on a free port, as the watch task may be running, with a cache of its own, which
        // would otherwise make the server of the watch task prepare the dependencies again
        const cacheDir = mkdtempSync(path.join(os.tmpdir(), "stgit-vite-"));
        const server = await createServer({ root, configFile, cacheDir, logLevel: "silent", server: { port: 0, strictPort: false } });
        await server.listen();
        try {
            const base = server.resolvedUrls!.local[0];
            const entry = stgitWebviewDevServerHtml(base, "nonce").match(/<script type="module" src="([^"]+)">/)![1];
            const origin = "vscode-webview://0a1b2c3d4e5f";
            for (const module of [entry, new URL("src/webview/App.tsx", base).href]) {
                const response = await fetch(module, { headers: { Origin: origin } });
                assert.strictEqual(response.status, 200, module);
                assert.strictEqual(response.headers.get("access-control-allow-origin"), origin, module);
                const code = await response.text();
                if (module.endsWith("App.tsx")) {
                    assert.match(code, /from "\/src\/stgit-webview\.ts"/);
                    assert.match(code, /import\.meta\.hot\.accept/);
                } else {
                    assert.match(code, /import "\/@id\/__x00__@vitejs\/plugin-react\/preamble";\s*import "\/src\/webview\/index\.tsx";/);
                }
            }
        } finally {
            await server.close();
            rmSync(cacheDir, { recursive: true, force: true });
        }
    });

    test("shows the user guide from the VitePress dev server of the watch task when running the extension", async function () {
        this.timeout(60000);
        const root = path.resolve(__dirname, "../../..");
        const manifest = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
        assert.match(manifest.scripts.watch, /"npm run docs:dev"/);
        const launches = readConfig("launch.json").configurations as { name: string; env?: Record<string, string> }[];
        const servers = new Set(launches.filter((launch) => launch.name.startsWith("Run Extension")).map((launch) => launch.env?.STGIT_GUIDE_DEV_SERVER));
        assert.strictEqual(servers.size, 1);
        const [url] = servers;
        assert.match(manifest.scripts["docs:dev"], new RegExp(`--port ${new URL(url!).port} --strictPort`));

        // A server of its own on a free port, as the watch task may be running, with a cache of its own
        const { createServer, resolveConfig } = await import("vitepress");
        const docs = path.join(root, "docs");
        const config = await resolveConfig(docs, "serve", "development");
        config.cacheDir = mkdtempSync(path.join(os.tmpdir(), "stgit-vitepress-"));
        const server = await createServer(docs, { port: 0, strictPort: false }, undefined, config);
        await server.listen();
        try {
            const page = await (await fetch(new URL("guide/patches.html?appearance=light", server.resolvedUrls!.local[0]))).text();
            // The page reloads as the guide changes, and takes the theme of VS Code
            assert.match(page, /<script type="module" src="\/@vite\/client"><\/script>/);
            assert.match(page, /localStorage\.setItem\("vitepress-theme-appearance", appearance\)/);
        } finally {
            await server.close();
            rmSync(config.cacheDir, { recursive: true, force: true });
        }
    });
});
