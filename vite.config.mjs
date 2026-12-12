// The dev server that `npm run watch` starts for the webview. The Extension Development Host loads the webview from
// it (see STGIT_WEBVIEW_DEV_SERVER in .vscode/launch.json), so that changes to the components and styles apply in
// place. The packaged extension uses the bundle that `npm run compile` builds with esbuild.
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
    plugins: [react()],
    resolve: {
        alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    },
    // Finds the dependencies to prepare before the webview first asks for them, which would reload it
    optimizeDeps: {
        entries: ["src/webview/dev.ts"],
    },
    server: {
        port: 5180,
        strictPort: true,
        // The webview's origin, which Vite does not allow to load modules by default
        cors: { origin: /^vscode-webview:\/\// },
    },
    // It shares a terminal with the other watch processes
    clearScreen: false,
});
