import * as assert from "assert";
import { readdirSync, readFileSync } from "fs";
import * as path from "path";

const docs = path.resolve(__dirname, "../../../docs");

suite("User guide", () => {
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
