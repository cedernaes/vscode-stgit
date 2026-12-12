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
        // Unused code is an error, but a name that starts with an underscore may go unused
        "@typescript-eslint/no-unused-vars": [
            "error",
            {
                args: "all",
                argsIgnorePattern: "^_",
                varsIgnorePattern: "^_",
                caughtErrorsIgnorePattern: "^_",
                destructuredArrayIgnorePattern: "^_",
            },
        ],
        "@typescript-eslint/no-explicit-any": "off",
        "@typescript-eslint/no-non-null-assertion": "off",
    },
});
