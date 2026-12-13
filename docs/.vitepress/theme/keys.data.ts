// The keys that package.json gives the extension's commands, for the Key component
import { readFileSync } from "fs";
import { defineLoader } from "vitepress";
import { CommandKeys, commandKeys } from "../../../src/keybindings";

declare const data: CommandKeys;
export { data };

export default defineLoader({
    watch: ["../../../package.json"],
    load([manifest]): CommandKeys {
        return commandKeys(JSON.parse(readFileSync(manifest, "utf8")).contributes.keybindings, ["stgit.", "sdiff."]);
    },
});
