// What the guide asks of VS Code when the StGit Guide panel shows it: the panel passes it on to the extension
import { onMounted, ref } from "vue";

// Whether the guide is in the panel. It is false until the page is in the browser, so that the page is the one that the
// build made until then.
export function useInPanel() {
    const inPanel = ref(false);
    onMounted(() => (inPanel.value = window.parent !== window));
    return inPanel;
}

// Opens Keyboard Shortcuts on the keys of a command, or of all the extension's commands. VS Code shows the user's own
// keys there, as their keyboard types them, which the guide can't know.
export function openKeyboardShortcuts(command?: string) {
    window.parent.postMessage({ type: "stgit-open-keyboard-shortcuts", ...(command ? { command } : {}) }, "*");
}
