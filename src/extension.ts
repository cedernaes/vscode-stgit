// Copyright (C) 2022-2023, Samuel Rydh <samuelrydh@gmail.com>
// Copyright (C) 2026, Erasmus Cedernaes
// SPDX-License-Identifier: GPL-3.0-or-later AND BSD-2-Clause

import * as vscode from "vscode";
import { window } from "vscode";
import { registerStGitConfig } from "./config";
import { registerDiffMode } from "./diff-mode";
import { registerDiffProvider } from "./diff-provider";
import { registerGuide } from "./guide";
import { MessageEditor } from "./message-editor";
import { registerStGitMode, stgitWindow } from "./stgit";

class StgitExtension {
    static instance: StgitExtension | null;
    private readonly channel = window.createOutputChannel("stgit", { log: true });

    constructor(context: vscode.ExtensionContext) {
        context.subscriptions.push(this);
    }

    dispose() {
        this.channel.dispose();
        StgitExtension.instance = null;
    }

    log(line: string, level: "info" | "debug" | "trace" = "info"): void {
        this.channel[level](line);
    }

    showChannel() {
        this.channel.show(true);
    }
}

export function log(obj: string, ...args: { toString: () => string }[]) {
    const s = [obj, ...args.map((s) => s.toString())].join(" ");
    StgitExtension.instance?.log(s);
}

export function logCommand(line: string, level: "debug" | "trace" = "debug"): void {
    StgitExtension.instance?.log(line, level);
}

export function showStatusMessage(message: string) {
    const msg = window.setStatusBarMessage(message);
    setTimeout(() => msg.dispose(), 2000);
}

export async function getUserConfirmation(prompt: string) {
    const answer = await window.showQuickPick(["Yes", "No"], {
        placeHolder: prompt,
    });
    return answer === "Yes";
}

export function info(msg: string) {
    log(msg);
    window.showInformationMessage(msg, "Show Error").then((value) => {
        if (value) {
            StgitExtension.instance?.showChannel();
        }
    });
}

// What the running extension gives its integration tests. A message editor's text is in the extension's own file
// system, so the tests make their editors with the extension's MessageEditor rather than with a copy of the module.
export interface TestApi {
    MessageEditor: typeof MessageEditor;
    stgitWindow: typeof stgitWindow;
    guide: ReturnType<typeof registerGuide>;
}

export function activate(context: vscode.ExtensionContext): TestApi | undefined {
    StgitExtension.instance = new StgitExtension(context);
    registerStGitConfig(context);
    registerDiffProvider(context);
    registerDiffMode(context);
    registerStGitMode(context);
    const guide = registerGuide(context);
    log("StGit extension activated");
    return context.extensionMode === vscode.ExtensionMode.Test ? { MessageEditor, stgitWindow, guide } : undefined;
}
