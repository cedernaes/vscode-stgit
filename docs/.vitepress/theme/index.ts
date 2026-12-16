// The default theme, with the components that show the keys of a command, and link to Keyboard Shortcuts
import type { Theme } from "vitepress";
import DefaultTheme from "vitepress/theme";
import Key from "./Key.vue";
import KeyboardShortcuts from "./KeyboardShortcuts.vue";
import "./style.css";

export default {
    extends: DefaultTheme,
    enhanceApp({ app }) {
        app.component("Key", Key);
        app.component("KeyboardShortcuts", KeyboardShortcuts);
    },
} satisfies Theme;
