import * as assert from "assert";
import { commandKeys, formatKey, normalizeKey } from "@/keybindings";

suite("Keys of commands", () => {
    test("compares keys however their modifiers are written", () => {
        assert.strictEqual(normalizeKey("ctrl-u r"), "ctrl+u r");
        assert.strictEqual(normalizeKey("Shift+Ctrl+U  shift+R"), "ctrl+shift+u shift+r");
        assert.strictEqual(normalizeKey("cmd+k"), normalizeKey("meta+k"));
        assert.strictEqual(normalizeKey("ctrl+shift+-"), "ctrl+shift+-");
        assert.strictEqual(normalizeKey("-"), "-");
    });

    test("shows a key as the guide writes it", () => {
        const shown = Object.fromEntries(
            [
                "m",
                "shift+s",
                "shift+R",
                "ctrl-u r",
                "ctrl+u shift+.",
                "shift+1",
                "shift+=",
                "alt-=",
                "ctrl+shift+-",
                "ctrl+c ctrl+i",
                "escape",
                "ctrl+enter",
                "t u",
                "-",
                "pagedown",
                "f5",
            ].map((key) => [key, formatKey(key)]),
        );
        assert.deepStrictEqual(shown, {
            m: "m",
            "shift+s": "Shift+S",
            "shift+R": "Shift+R",
            "ctrl-u r": "Ctrl+U r",
            "ctrl+u shift+.": "Ctrl+U Shift+.",
            "shift+1": "Shift+1",
            "shift+=": "Shift+=",
            "alt-=": "Alt+=",
            "ctrl+shift+-": "Ctrl+Shift+-",
            "ctrl+c ctrl+i": "Ctrl+C Ctrl+I",
            escape: "Escape",
            "ctrl+enter": "Ctrl+Enter",
            "t u": "t u",
            "-": "-",
            pagedown: "Page Down",
            f5: "F5",
        });
    });

    test("lists the keys of each command once, in the order of their rules, for the commands asked for", () => {
        const keys = commandKeys(
            [
                { key: "ctrl+c ctrl+c", command: "stgit.submitComment", when: "a" },
                { key: "ctrl+enter", command: "stgit.submitComment", when: "b" },
                { key: "ctrl-c ctrl-c", command: "stgit.submitComment", when: "c" },
                { key: "r", command: "stgit.refresh" },
                { key: "x", command: "other.command" },
                { command: "stgit.noKey" },
            ],
            ["stgit."],
        );
        assert.deepStrictEqual(keys, { "stgit.submitComment": ["ctrl+c ctrl+c", "ctrl+enter"], "stgit.refresh": ["r"] });
    });
});
