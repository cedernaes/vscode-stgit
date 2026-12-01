// Takes the example image of the StGit view: creates the example repository with example-repo.sh, opens
// it in a VS Code of its own with this extension, and saves a screenshot of the StGit editor (see driver.ts).
//
//   npm run screenshot -- [--out images/example.png] [--theme "Default Light Modern"] [--width 860] [--height 1000] [--scale 2] [--keep]
//
// --keep leaves the example repository in place and prints where it is.

import { execFileSync } from "child_process";
import * as fs from "fs";
import * as net from "net";
import * as os from "os";
import * as path from "path";
import { parseArgs } from "util";
import { runTests } from "@vscode/test-electron";
import type { ScreenshotOptions } from "./driver";

const { values: args } = parseArgs({
    options: {
        out: { type: "string", default: "images/example.png" },
        theme: { type: "string", default: "Default Dark Modern" },
        width: { type: "string", default: "860" },
        height: { type: "string", default: "1000" },
        scale: { type: "string", default: "2" },
        keep: { type: "boolean", default: false },
    },
});

// A plain workbench: the image shows the editor group alone
const settings = {
    "workbench.colorTheme": args.theme,
    "workbench.startupEditor": "none",
    "workbench.tips.enabled": false,
    "workbench.activityBar.location": "hidden",
    "workbench.statusBar.visible": false,
    "workbench.layoutControl.enabled": false,
    "workbench.editor.editorActionsLocation": "hidden",
    "window.commandCenter": false,
    "window.zoomLevel": 0,
    "security.workspace.trust.enabled": false,
    "extensions.ignoreRecommendations": true,
    "update.mode": "none",
    "telemetry.telemetryLevel": "off",
    "chat.disableAIFeatures": true,
    "chat.remoteAgentHostsEnabled": false,
    "git.enabled": false,
};

function freePort(): Promise<number> {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.on("error", reject);
        server.listen(0, "127.0.0.1", () => {
            const { port } = server.address() as net.AddressInfo;
            server.close(() => resolve(port));
        });
    });
}

function number(name: "width" | "height" | "scale"): number {
    const value = Number(args[name]);
    if (!(value > 0)) {
        throw new Error(`--${name} must be a positive number`);
    }
    return value;
}

async function main() {
    if (process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
        throw new Error("VS Code needs a display; without one, run it under Xvfb: xvfb-run -a npm run screenshot");
    }
    const options: Omit<ScreenshotOptions, "port"> = { out: path.resolve(args.out), width: number("width"), height: number("height"), scale: number("scale") };
    const root = path.resolve(__dirname, "../../..");
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "stgit-screenshot-"));
    try {
        const example = path.join(work, "example");
        execFileSync(path.join(root, "src", "docs", "screenshot", "example-repo.sh"), [example], { stdio: "inherit" });

        // A fresh profile, so that the user's settings and extensions stay out of the image
        const profile = path.join(work, "profile");
        fs.mkdirSync(path.join(profile, "User"), { recursive: true });
        fs.writeFileSync(path.join(profile, "User", "settings.json"), JSON.stringify(settings, null, 4));

        const port = await freePort();
        fs.mkdirSync(path.dirname(options.out), { recursive: true });
        await runTests({
            extensionDevelopmentPath: root,
            extensionTestsPath: path.join(__dirname, "driver"),
            launchArgs: [
                path.join(example, "meteo"),
                "--disable-extensions",
                "--disable-workspace-trust",
                `--user-data-dir=${profile}`,
                `--extensions-dir=${path.join(work, "extensions")}`,
                `--remote-debugging-port=${port}`,
            ],
            extensionTestsEnv: { STGIT_SCREENSHOT: JSON.stringify({ ...options, port } satisfies ScreenshotOptions) },
        });
        console.log(`Saved ${options.out}`);
    } finally {
        if (args.keep) {
            console.log(`Kept the example repository in ${path.join(work, "example", "meteo")}`);
        } else {
            fs.rmSync(work, { recursive: true, force: true });
        }
    }
}

main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
});
