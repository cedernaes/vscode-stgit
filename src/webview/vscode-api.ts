import type { StGitFileMotion, StGitViewState, StGitWebviewState } from "@/stgit-webview";

export type ExtensionMessage =
    | { type: "ready" | "reload" | "cancel" | "submit" | "showMessage" }
    | ({ type: "select"; selectionVersion: number } & StGitViewState["selected"])
    | { type: "setExpanded"; patchId: string; expanded: boolean }
    | { type: "fileMotion"; patchId: string; motion: StGitFileMotion; selectionVersion: number }
    | { type: "command"; command: string };

declare function acquireVsCodeApi(): {
    postMessage(message: ExtensionMessage): void;
    getState(): unknown;
    setState(state: StGitWebviewState): void;
};

// VS Code gives out the API once per page, so it is acquired in a module of its own, which a hot update of the
// components does not run again
export const api = acquireVsCodeApi();
