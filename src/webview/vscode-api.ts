import type { StGitWebviewMessage, StGitWebviewState } from "@/stgit-webview";

declare function acquireVsCodeApi(): {
    postMessage(message: StGitWebviewMessage): void;
    getState(): unknown;
    setState(state: StGitWebviewState): void;
};

// VS Code gives out the API once per page, so it is acquired in a module of its own, which a hot update of the
// components does not run again
export const api = acquireVsCodeApi();
