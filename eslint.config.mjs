// @ts-check
import eslint from "@eslint/js";
import prettier from "eslint-config-prettier/flat";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

export default defineConfig({
    files: ["src/**/*.{ts,tsx}"],
    extends: [
        eslint.configs.recommended,
        tseslint.configs.recommended,
        // Leave all formatting to prettier; must come last.
        prettier,
    ],
    rules: {
        "max-len": ["error", { code: 180 }],
        // Make all control statements use curly braces
        curly: ["error", "all"],
        "@typescript-eslint/no-unused-vars": "off",
        "@typescript-eslint/no-explicit-any": "off",
        "@typescript-eslint/no-non-null-assertion": "off",
    },
});
