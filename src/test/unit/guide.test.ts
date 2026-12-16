import * as assert from "assert";
import { readdirSync, readFileSync } from "fs";
import * as path from "path";
import { commandKeys, formatKey } from "@/keybindings";

const docs = path.resolve(__dirname, "../../../docs");

suite("User guide", () => {
    test("opens from the list of StGit commands that h shows", () => {
        const manifest = JSON.parse(readFileSync(path.resolve(__dirname, "../../../package.json"), "utf8"));
        const command = manifest.contributes.commands.find((command: { command: string }) => command.command === "stgit.openGuide");
        // h opens the Command Palette on "StGit: "
        assert.deepStrictEqual(command, { command: "stgit.openGuide", category: "StGit", title: "Open the User Guide" });
    });

    test("shows the keys of commands with the Key component, around the keys it shows by default", () => {
        const manifest = JSON.parse(readFileSync(path.resolve(__dirname, "../../../package.json"), "utf8"));
        const defaults = commandKeys(manifest.contributes.keybindings, ["stgit.", "sdiff."]);
        const wrong: string[] = [];
        let found = 0;
        for (const file of readdirSync(docs, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".md"))) {
            for (const [, command, text] of readFileSync(path.join(docs, file), "utf8").matchAll(/<Key command="([^"]*)">([^<]*)<\/Key>/g)) {
                found++;
                const shown = (defaults[command] ?? []).map(formatKey).join(" or ");
                if (!shown || text !== shown) {
                    wrong.push(`${file}: <Key command="${command}">${text}</Key> shows ${shown || "no key"}`);
                }
            }
        }
        assert.ok(found > 100, "the guide shows the keys of commands with Key");
        assert.deepStrictEqual(wrong, []);
    });

    test("says which version of the extension it describes", () => {
        const manifest = JSON.parse(readFileSync(path.resolve(__dirname, "../../../package.json"), "utf8"));
        const page = readFileSync(path.resolve(__dirname, "../../../out/guide/index.html"), "utf8");
        assert.ok(page.includes(`>v${manifest.version}<`), `the guide shows v${manifest.version}`);
        assert.ok(page.includes(`/blob/v${manifest.version}/CHANGELOG.md`), "with the changelog of that version");
    });

    test("is deployed to GitHub Pages with each push to main and each release, under the name of the repository", () => {
        const workflows = path.resolve(__dirname, "../../../.github/workflows");
        const release = readFileSync(path.join(workflows, "release.yml"), "utf8");
        const guide = readFileSync(path.join(workflows, "guide.yml"), "utf8");
        assert.match(guide, /\n {4}push:\n {8}branches:\n {12}- main\n/, "it deploys each push to main");
        // The release workflow's push of the release commit starts no workflow
        const job = release.slice(release.indexOf("\n    guide:\n"));
        assert.match(job, /uses: \.\/\.github\/workflows\/guide\.yml/);
        assert.match(job, /if: \$\{\{ !inputs\.dry_run \}\}/);
        assert.match(guide, /ref: \$\{\{ github\.ref \}\}/, "it builds the tip of main, with the version of the release");
        const [, base, outDir] = guide.match(/vitepress build docs --base "([^"]*)" --outDir (\S+)/) ?? [];
        assert.strictEqual(base, "/${GITHUB_REPOSITORY#*/}/");
        assert.match(guide, new RegExp(`path: ${outDir}\n`), "it deploys what it built");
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
