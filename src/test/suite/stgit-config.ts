import * as vscode from "vscode";
import { registerStGitConfig } from "../../config";

// The tests are bundled apart from the extension, so the modules a test imports are copies of their own, without the
// StGit settings that the running extension read. Reads the settings for those copies, for a suite that runs Git or
// StGit through them.
export function useStGitConfig(): void {
    const subscriptions: vscode.Disposable[] = [];
    suiteSetup(() => registerStGitConfig({ subscriptions } as unknown as vscode.ExtensionContext));
    suiteTeardown(() => subscriptions.forEach((subscription) => subscription.dispose()));
}
