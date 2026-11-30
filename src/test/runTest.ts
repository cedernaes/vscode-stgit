import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { runTests } from "@vscode/test-electron";

// While running extension tests, VS Code prints its whole log to stdout, so turn off what would fill it.
const settings = {
    // The chat and agent features keep failing to sign in to GitHub
    "chat.disableAIFeatures": true,
    "chat.remoteAgentHostsEnabled": false,
    // The Git extension opens the repositories the tests create and fails once they are deleted
    "git.enabled": false,
};

async function main() {
    // A fresh profile for each run, as in CI, rather than one that keeps the state of earlier runs
    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "stgit-test-profile-"));
    try {
        fs.mkdirSync(path.join(userDataDir, "User"));
        fs.writeFileSync(path.join(userDataDir, "User", "settings.json"), JSON.stringify(settings, null, 4));

        // The folder containing the Extension Manifest package.json
        // Passed to `--extensionDevelopmentPath`
        const extensionDevelopmentPath = path.resolve(__dirname, "../../");

        // The path to test runner
        // Passed to --extensionTestsPath
        const extensionTestsPath = path.resolve(__dirname, "./suite/index");

        // Download VS Code, unzip it and run the integration test
        await runTests({
            extensionDevelopmentPath,
            extensionTestsPath,
            // Keep the other extensions (e.g. chat) out of the tests.
            launchArgs: ["--disable-extensions", `--user-data-dir=${userDataDir}`],
        });
    } catch (err) {
        console.error("Failed to run tests", err);
        process.exitCode = 1;
    } finally {
        fs.rmSync(userDataDir, { recursive: true, force: true });
    }
}

main();
