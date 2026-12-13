// The default theme, with the Key component that shows the keys of a command
import type { Theme } from "vitepress";
import DefaultTheme from "vitepress/theme";
import Key from "./Key.vue";
import "./style.css";

export default {
    extends: DefaultTheme,
    enhanceApp({ app }) {
        app.component("Key", Key);
    },
} satisfies Theme;
