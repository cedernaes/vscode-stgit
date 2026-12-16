// The StGit Guide panel, which shows the user guide that VitePress builds into out/guide

import { randomUUID } from "crypto";
import { existsSync } from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { commands, env, window } from "vscode";
import { guideHtml, keyboardShortcutsQuery, serveFolder, ServedFolder } from "./guide-server";

class Guide {
    private panel: vscode.WebviewPanel | null = null;
    private server: Promise<ServedFolder> | null = null;
    // The VitePress dev server of the watch task, from which the Extension Development Host shows the guide as it is
    // being written
    private readonly devServer: string | undefined;

    constructor(private readonly context: vscode.ExtensionContext) {
        if (context.extensionMode === vscode.ExtensionMode.Development) {
            this.devServer = process.env.STGIT_GUIDE_DEV_SERVER || undefined;
        }
    }

    dispose() {
        this.panel?.dispose();
        void this.server?.then((server) => server.close()).catch(() => undefined);
    }

    async open() {
        if (this.panel) {
            this.panel.reveal();
            return;
        }
        const address = await this.address();
        if (!address) {
            return;
        }
        // In a remote window, the webview reaches the server through a forwarded port
        const page = new URL((await env.asExternalUri(vscode.Uri.parse(address))).toString(true));
        const light = [vscode.ColorThemeKind.Light, vscode.ColorThemeKind.HighContrastLight].includes(window.activeColorTheme.kind);
        page.searchParams.set("appearance", light ? "light" : "dark");
        const panel = window.createWebviewPanel("stgitGuide", "StGit Guide", vscode.ViewColumn.Beside, {
            enableScripts: true,
            // Keeps the page and where it was read to while another tab is in front
            retainContextWhenHidden: true,
        });
        panel.webview.html = guideHtml(page.toString(), randomUUID());
        panel.webview.onDidReceiveMessage((message: { type?: unknown; command?: unknown }) => {
            if (message?.type === "openKeyboardShortcuts") {
                void this.openKeyboardShortcuts(message.command);
            }
        });
        panel.onDidDispose(() => {
            if (this.panel === panel) {
                this.panel = null;
            }
        });
        this.panel = panel;
    }

    // Keyboard Shortcuts, on the keys of one of the extension's commands or of all of them. It shows the user's own keys, as
    // their keyboard types them, which the guide can't know.
    openKeyboardShortcuts(command: unknown) {
        const own = (this.context.extension.packageJSON.contributes.commands as { command: string }[]).map((entry) => entry.command);
        return commands.executeCommand("workbench.action.openGlobalKeybindings", keyboardShortcutsQuery(command, own, this.context.extension.id));
    }

    // The address of the guide, served from where it was built unless it comes from the dev server
    private async address(): Promise<string | null> {
        if (this.devServer) {
            return this.devServer;
        }
        const root = path.join(this.context.extensionPath, "out", "guide");
        if (!existsSync(path.join(root, "index.html"))) {
            void window.showErrorMessage("The StGit user guide has not been built. Run npm run compile to build it.");
            return null;
        }
        this.server ??= serveFolder(root);
        try {
            return (await this.server).url;
        } catch (error) {
            this.server = null;
            void window.showErrorMessage(`StGit could not serve the user guide: ${error}`);
            return null;
        }
    }
}

// Returns what the integration tests do with the guide: open Keyboard Shortcuts as a key of the guide does
export function registerGuide(context: vscode.ExtensionContext): { openKeyboardShortcuts(command: string): Thenable<unknown> } {
    const guide = new Guide(context);
    context.subscriptions.push(
        guide,
        commands.registerCommand("stgit.openGuide", () => guide.open()),
    );
    return { openKeyboardShortcuts: (command) => guide.openKeyboardShortcuts(command) };
}
