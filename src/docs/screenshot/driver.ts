// Runs in the VS Code that capture.ts starts, in place of a test suite: opens the StGit view on the example
// repository, expands, marks and selects rows in it, and saves a screenshot of the editor through the DevTools
// protocol of the VS Code window.

import * as fs from "fs";
import * as vscode from "vscode";

export interface ScreenshotOptions {
    // DevTools port of the VS Code window
    port: number;
    out: string;
    // Size of the window in CSS pixels, and device pixels per CSS pixel in the image
    width: number;
    height: number;
    scale: number;
}

// What the image shows, by the start of the patch descriptions in example-repo.sh
const scene = {
    expand: ["Update weather-icons to 2.1", "Rename config.py to settings.py", "Retry failed requests"],
    mark: ["Cache forecasts"],
    select: "Retry failed requests",
};

// Space below the last row of the view
const bottomMargin = 8;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor<T>(what: string, check: () => Promise<T>, timeout = 30000): Promise<NonNullable<T>> {
    const deadline = Date.now() + timeout;
    let failure = "";
    for (;;) {
        const value = await check().catch((error) => {
            failure = `: ${error instanceof Error ? error.message : error}`;
            return undefined;
        });
        if (value) {
            return value;
        }
        if (Date.now() > deadline) {
            throw new Error(`Timed out waiting for ${what}${failure}`);
        }
        await sleep(100);
    }
}

interface Target {
    type: string;
    url: string;
    webSocketDebuggerUrl: string;
}

async function listTargets(port: number): Promise<Target[]> {
    return waitFor("the DevTools port of VS Code", async () => (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(5000) })).json());
}

// A DevTools connection to one target. Targets are connected to one by one rather than attached to automatically:
// attaching to the service worker of a webview keeps the webview from loading its scripts.
class DevTools {
    private nextId = 1;
    private readonly pending = new Map<number, { resolve: (result: any) => void; reject: (error: Error) => void }>();
    private readonly listeners: ((method: string, params: any) => void)[] = [];

    private constructor(private readonly socket: WebSocket) {
        socket.addEventListener("message", (event) => {
            const message = JSON.parse(String(event.data));
            const call = this.pending.get(message.id);
            if (call) {
                this.pending.delete(message.id);
                if (message.error) {
                    call.reject(new Error(message.error.message));
                } else {
                    call.resolve(message.result);
                }
            } else if (message.method) {
                this.listeners.forEach((listener) => listener(message.method, message.params));
            }
        });
    }

    static async connect(target: Target): Promise<DevTools> {
        const socket = new WebSocket(target.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
            socket.addEventListener("open", resolve);
            socket.addEventListener("error", () => reject(new Error(`Cannot connect to ${target.url}`)));
            setTimeout(() => reject(new Error(`No connection to ${target.url}`)), 5000);
        });
        return new DevTools(socket);
    }

    send(method: string, params: object = {}): Promise<any> {
        const id = this.nextId++;
        this.socket.send(JSON.stringify({ id, method, params }));
        return new Promise((resolve, reject) => {
            // A frame that is being replaced may never answer
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error(`No answer to ${method}`));
            }, 10000);
            this.pending.set(id, {
                resolve: (result) => {
                    clearTimeout(timer);
                    resolve(result);
                },
                reject: (error) => {
                    clearTimeout(timer);
                    reject(error);
                },
            });
        });
    }

    on(listener: (method: string, params: any) => void) {
        this.listeners.push(listener);
    }

    async evaluate(expression: string, contextId?: number): Promise<any> {
        const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression, contextId, returnByValue: true, awaitPromise: true });
        if (exceptionDetails) {
            throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        }
        return result.value;
    }

    close() {
        this.socket.close();
    }
}

// The document of the StGit webview: a frame inside a webview frame that runs in a process of its own
class StGitView {
    // The webview frames by DevTools URL, each with the JavaScript contexts of its documents
    private readonly frames = new Map<string, { devtools: DevTools; contexts: Set<number> }>();
    private document: { devtools: DevTools; contextId: number } | null = null;

    constructor(
        private readonly port: number,
        private readonly page: DevTools,
    ) {}

    private async connect(target: Target) {
        const devtools = await DevTools.connect(target);
        const contexts = new Set<number>();
        devtools.on((method, params) => {
            if (method === "Runtime.executionContextCreated" && params.context.auxData?.isDefault) {
                contexts.add(params.context.id);
            } else if (method === "Runtime.executionContextDestroyed") {
                contexts.delete(params.executionContextId);
            } else if (method === "Runtime.executionContextsCleared") {
                contexts.clear();
            }
        });
        await devtools.send("Runtime.enable");
        return { devtools, contexts };
    }

    private async find(): Promise<{ devtools: DevTools; contextId: number }> {
        for (const target of await listTargets(this.port)) {
            if (target.type !== "iframe" || !target.url.startsWith("vscode-webview:")) {
                continue;
            }
            let frame = this.frames.get(target.webSocketDebuggerUrl);
            if (!frame) {
                // Attaching to a webview before VS Code has set it up keeps it from loading its scripts
                const ready = await this.page.evaluate(`[...document.querySelectorAll("iframe.webview.ready")].some((frame) => frame.src === ${JSON.stringify(target.url)})`);
                if (!ready) {
                    continue;
                }
                frame = await this.connect(target);
                this.frames.set(target.webSocketDebuggerUrl, frame);
            }
            for (const contextId of frame.contexts) {
                if (await frame.devtools.evaluate(`!!document.querySelector('table[aria-label="StGit patches and files"]')`, contextId).catch(() => false)) {
                    return { devtools: frame.devtools, contextId };
                }
            }
        }
        throw new Error("The StGit view is not open");
    }

    // Runs the body with row(description) defined: the row of the patch whose description starts with it
    async run(body: string): Promise<any> {
        const expression = `(() => {
            const row = (description) => {
                const found = [...document.querySelectorAll("tr.entry:not(.file)")].find((row) => row.title.startsWith(description));
                if (!found) {
                    throw new Error("No patch in the StGit view starts with " + description);
                }
                return found;
            };
            ${body}
        })()`;
        this.document ??= await this.find();
        return this.document.devtools.evaluate(expression, this.document.contextId).catch((error) => {
            // The webview may have been loaded again
            this.document = null;
            throw error;
        });
    }

    // Runs the body once the row of the patch is there, and then until it returns true
    private async until(what: string, description: string, body: string) {
        await waitFor(what, () => this.run(`const patch = row(${JSON.stringify(description)}); ${body}`));
    }

    async expand(description: string) {
        await this.until(
            `${description} to be expanded`,
            description,
            `const button = patch.querySelector("button[aria-expanded]");
            if (button.getAttribute("aria-expanded") !== "true") {
                button.click();
            }
            // Its files are shown once they have been read
            const next = patch.nextElementSibling;
            return !!next && (next.classList.contains("empty") || next.dataset.patchId === patch.dataset.patchId);`,
        );
    }

    async mark(description: string) {
        await this.until(
            `${description} to be marked`,
            description,
            `const button = patch.querySelector("button.mark");
            if (button.getAttribute("aria-label") === "Mark patch") {
                button.click();
            }
            return button.getAttribute("aria-label") === "Unmark patch";`,
        );
    }

    async select(description: string) {
        await this.until(
            `${description} to be selected`,
            description,
            `if (!patch.classList.contains("selected")) {
                patch.click();
            }
            return patch.classList.contains("selected");`,
        );
    }

    // Waits until nothing is loading and the numbers of files, which are read in the background, stop changing.
    // An empty patch shows no number, the same as one whose files have not been read yet.
    async settle() {
        let last: string | null = null;
        let unchanged = 0;
        await waitFor("the StGit view to settle", async () => {
            const counts: string | null = await this.run(`return document.querySelector(".loading.active")
                ? null
                : [...document.querySelectorAll("tr.entry")].map((row) => row.lastElementChild.textContent).join("|");`);
            unchanged = counts !== null && counts === last ? unchanged + 1 : 0;
            last = counts;
            return unchanged >= 5;
        });
    }

    // Bottom of the content, relative to the top of the webview
    contentBottom(): Promise<number> {
        return this.run(`return document.getElementById("root").getBoundingClientRect().bottom;`);
    }

    close() {
        this.frames.forEach((frame) => frame.devtools.close());
        this.frames.clear();
        this.document = null;
    }
}

export async function run(): Promise<void> {
    const options: ScreenshotOptions = JSON.parse(process.env.STGIT_SCREENSHOT ?? "null");
    if (!options) {
        throw new Error("The screenshot driver runs from capture.ts");
    }
    for (const command of ["workbench.action.closeAllEditors", "workbench.action.closeSidebar", "workbench.action.closePanel", "workbench.action.closeAuxiliaryBar"]) {
        await vscode.commands.executeCommand(command);
    }

    const workbench = (await listTargets(options.port)).find((target) => target.type === "page" && target.url.includes("workbench"));
    if (!workbench) {
        throw new Error("Cannot find the VS Code window among the DevTools targets");
    }
    const page = await DevTools.connect(workbench);
    const view = new StGitView(options.port, page);
    try {
        await page.send("Emulation.setDeviceMetricsOverride", { width: options.width, height: options.height, deviceScaleFactor: options.scale, mobile: false });

        await vscode.commands.executeCommand("stgit.open");
        for (const description of scene.expand) {
            await view.expand(description);
        }
        for (const description of scene.mark) {
            await view.mark(description);
        }
        await view.select(scene.select);
        await vscode.commands.executeCommand("notifications.clearAll");
        await view.settle();

        // The editor group, tabs included, down to the end of the view
        const { group, webview } = await page.evaluate(`(() => {
            const rect = (element) => element && (({ x, y, width, height }) => ({ x, y, width, height }))(element.getBoundingClientRect());
            const visible = (element) => element.getBoundingClientRect().width > 0;
            return {
                group: rect(document.querySelector(".part.editor .editor-group-container.active")),
                webview: rect([...document.querySelectorAll("iframe")].find((frame) => frame.src.startsWith("vscode-webview:") && visible(frame))),
            };
        })()`);
        if (!group || !webview) {
            throw new Error("Cannot find the StGit editor in the VS Code window");
        }
        const contentBottom = webview.y + (await view.contentBottom());
        if (contentBottom > group.y + group.height) {
            console.warn("The StGit view is taller than the window; increase --height to show all of it");
        }
        const bottom = Math.min(group.y + group.height, contentBottom + bottomMargin);
        // Away from the image, so that no row is drawn as hovered
        await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: options.width - 1, y: options.height - 1 });
        await sleep(100);

        const { data } = await page.send("Page.captureScreenshot", {
            format: "png",
            clip: { x: Math.round(group.x), y: Math.round(group.y), width: Math.round(group.width), height: Math.round(bottom - group.y), scale: 1 },
        });
        fs.writeFileSync(options.out, Buffer.from(data, "base64"));
    } finally {
        view.close();
        page.close();
    }
}
