// The entry point of the webview when the Vite dev server serves it (see vite.config.mjs). React Fast Refresh needs
// its runtime before any component loads.
import "@vitejs/plugin-react/preamble";
import "./index";
import { api } from "./vscode-api";

// VS Code writes the page into a placeholder page, which reloading leaves empty. Vite reloads the page after changes
// it cannot apply in place, so the extension sets the page again instead.
window.addEventListener("beforeunload", () => api.postMessage({ type: "reload" }));
