// The user guide. `npm run compile`, with compile:docs, builds it into out/guide, and `npm run docs:dev` serves it with
// hot reload while it is written.
import { readFileSync } from "fs";
import { defineConfig } from "vitepress";

// The guide describes the version of the extension it is built with
const manifest = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
const changelog = `${manifest.repository.url}/blob/v${manifest.version}/CHANGELOG.md`;

// The panel asks for the theme of VS Code, light or dark, with ?appearance= in the address of the page. This runs
// before VitePress reads the theme from the same place in local storage.
const appearanceScript = `(() => {
    const appearance = new URLSearchParams(location.search).get("appearance");
    if (appearance === "light" || appearance === "dark") {
        localStorage.setItem("vitepress-theme-appearance", appearance);
    }
})();`;

export default defineConfig({
    title: "StGit Revived",
    description: "A guide to the StGit extension for VS Code",
    // Relative to this folder's parent, docs/
    outDir: "../out/guide",
    cacheDir: "../out/guide-cache",
    // The page of a build has the script in its head. In development, the page comes without it, and VitePress fills
    // in its head later, so the dev server puts it in instead (see below).
    head: [["script", {}, appearanceScript]],
    themeConfig: {
        nav: [
            { text: "Guide", link: "/" },
            { text: "Keys", link: "/reference/keys" },
            { text: "Settings", link: "/reference/settings" },
            { text: `v${manifest.version}`, items: [{ text: "Changelog", link: changelog }] },
        ],
        sidebar: [
            {
                text: "Guide",
                items: [
                    { text: "Introduction", link: "/" },
                    { text: "The StGit window", link: "/guide/stgit-window" },
                    { text: "Patches", link: "/guide/patches" },
                    { text: "The Index and Work Tree", link: "/guide/changes" },
                    { text: "Diffs", link: "/guide/diffs" },
                    { text: "Branches and remotes", link: "/guide/branches" },
                    { text: "History and undo", link: "/guide/history" },
                    { text: "Review mode", link: "/guide/review-mode" },
                    { text: "Running commands", link: "/guide/commands" },
                ],
            },
            {
                text: "Reference",
                items: [
                    { text: "Keys", link: "/reference/keys" },
                    { text: "Settings", link: "/reference/settings" },
                ],
            },
        ],
        search: { provider: "local" },
        outline: { level: [2, 3] },
    },
    vite: {
        // `npm run watch` runs the dev server in a terminal with the other watch processes
        clearScreen: false,
        plugins: [
            {
                name: "stgit-guide-appearance",
                apply: "serve",
                transformIndexHtml: () => [{ tag: "script", children: appearanceScript, injectTo: "head-prepend" }],
            },
        ],
    },
});
