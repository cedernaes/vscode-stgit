// Serves the user guide that VitePress builds to the StGit Guide panel. A webview can only load the files of a built
// site, with the addresses that VitePress gives them, from a web server, and this one is on this machine only.

import { readFile } from "fs/promises";
import * as http from "http";
import { AddressInfo } from "net";
import * as path from "path";

const contentTypes: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
    ".txt": "text/plain; charset=utf-8",
};

export interface ServedFolder {
    // The address of the folder, ending in a slash
    url: string;
    close(): void;
}

// The file of a folder that a request asks for, or null for one outside the folder
function fileOf(root: string, requestUrl: string): string | null {
    let pathname: string;
    try {
        pathname = decodeURIComponent(new URL(requestUrl, "http://localhost").pathname);
    } catch {
        return null;
    }
    const file = path.resolve(root, "." + (pathname.endsWith("/") ? pathname + "index.html" : pathname));
    return file.startsWith(root + path.sep) ? file : null;
}

// Serves the files of a folder to this machine, on a port of its own. A file that isn't there gets the folder's
// 404.html, which VitePress builds, with the status 404.
export async function serveFolder(folder: string): Promise<ServedFolder> {
    const root = path.resolve(folder);
    const server = http.createServer(async (request, response) => {
        if (request.method !== "GET" && request.method !== "HEAD") {
            response.writeHead(405, { Allow: "GET, HEAD" }).end();
            return;
        }
        const file = fileOf(root, request.url ?? "/");
        const found = file ? await readFile(file).catch(() => null) : null;
        const body = found ?? (await readFile(path.join(root, "404.html")).catch(() => Buffer.from("Not found")));
        const type = found && file ? (contentTypes[path.extname(file)] ?? "application/octet-stream") : contentTypes[".html"];
        response.writeHead(found ? 200 : 404, { "Content-Type": type, "Cache-Control": "no-cache" });
        response.end(request.method === "HEAD" ? undefined : body);
    });
    await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    const { port } = server.address() as AddressInfo;
    return { url: `http://127.0.0.1:${port}/`, close: () => server.close() };
}

function escapeAttribute(value: string): string {
    return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

// The panel's page: the guide in a frame that fills it, and a script that passes on to the extension what the guide
// asks VS Code to open
export function guideHtml(page: string, nonce: string): string {
    const origin = new URL(page).origin;
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src ${origin}; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
    <title>StGit Guide</title>
    <style nonce="${nonce}">
        html, body { margin: 0; padding: 0; height: 100%; overflow: hidden; }
        iframe { display: block; width: 100%; height: 100%; border: 0; }
    </style>
</head>
<body>
    <iframe src="${escapeAttribute(page)}" title="StGit Guide"></iframe>
    <script nonce="${nonce}">
        const vscode = acquireVsCodeApi();
        const frame = document.querySelector("iframe");
        window.addEventListener("message", (event) => {
            if (event.source === frame.contentWindow && event.data?.type === "stgit-open-keyboard-shortcuts") {
                const command = event.data.command;
                vscode.postMessage({ type: "openKeyboardShortcuts", ...(typeof command === "string" ? { command } : {}) });
            }
        });
    </script>
</body>
</html>`;
}

// What to search Keyboard Shortcuts for: one of the extension's commands, or else all of them
export function keyboardShortcutsQuery(command: unknown, commands: string[], extensionId: string): string {
    return typeof command === "string" && commands.includes(command) ? `@command:${command}` : `@ext:${extensionId}`;
}
