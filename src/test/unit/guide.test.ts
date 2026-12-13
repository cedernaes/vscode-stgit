import * as assert from "assert";
import { readdirSync, readFileSync } from "fs";
import * as path from "path";

const docs = path.resolve(__dirname, "../../../docs");

suite("User guide", () => {
    test("opens from the list of StGit commands that h shows", () => {
        const manifest = JSON.parse(readFileSync(path.resolve(__dirname, "../../../package.json"), "utf8"));
        const command = manifest.contributes.commands.find((command: { command: string }) => command.command === "stgit.openGuide");
        // h opens the Command Palette on "StGit: "
        assert.deepStrictEqual(command, { command: "stgit.openGuide", category: "StGit", title: "Open the User Guide" });
    });

    test("has every page in its sidebar", () => {
        const pages = readdirSync(docs, { recursive: true, encoding: "utf8" })
            .filter((file) => file.endsWith(".md"))
            .map(
                (file) =>
                    "/" +
                    file
                        .split(path.sep)
                        .join("/")
                        .replace(/(^|\/)index\.md$/, "")
                        .replace(/\.md$/, ""),
            );
        const config = readFileSync(path.join(docs, ".vitepress", "config.mts"), "utf8");
        const sidebar = config.slice(config.indexOf("sidebar:"));
        const linked = new Set([...sidebar.matchAll(/link: "([^"]*)"/g)].map((match) => match[1]));
        assert.deepStrictEqual(
            pages.filter((page) => !linked.has(page)),
            [],
            "these pages are missing from the sidebar in docs/.vitepress/config.mts",
        );
    });
});
