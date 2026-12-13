// The keys of the extension's commands, as the user guide shows them. It has no imports, so that the guide can use it
// too.

// A rule of `contributes.keybindings` in package.json, or of keybindings.json
export interface KeybindingRule {
    key?: string;
    command?: string;
    when?: string;
}

// The keys of each command, as they are written in keybindings, in the order of their rules
export type CommandKeys = Record<string, string[]>;

const modifierOrder = ["ctrl", "shift", "alt", "meta"];

// A key, or one key of a chord, as its modifiers and the key itself: "ctrl-u" and "Ctrl+U" are the same
function parsePress(press: string): { modifiers: string[]; key: string } {
    const modifiers = new Set<string>();
    let rest = press.toLowerCase();
    for (let match = /^(ctrl|shift|alt|meta|cmd|win)[+-](.+)$/.exec(rest); match; match = /^(ctrl|shift|alt|meta|cmd|win)[+-](.+)$/.exec(rest)) {
        modifiers.add(match[1] === "cmd" || match[1] === "win" ? "meta" : match[1]);
        rest = match[2];
    }
    return { modifiers: modifierOrder.filter((modifier) => modifiers.has(modifier)), key: rest };
}

// One way of writing a key, so that keys written differently compare equal
export function normalizeKey(key: string): string {
    return key
        .trim()
        .split(/\s+/)
        .map((press) => {
            const { modifiers, key } = parsePress(press);
            return [...modifiers, key].join("+");
        })
        .join(" ");
}

// The keys of the commands that the prefixes name, each once, in the order of their rules
export function commandKeys(rules: KeybindingRule[], prefixes: string[]): CommandKeys {
    const keys: CommandKeys = {};
    for (const rule of rules) {
        if (typeof rule.key !== "string" || typeof rule.command !== "string" || !prefixes.some((prefix) => (rule.command as string).startsWith(prefix))) {
            continue;
        }
        const key = normalizeKey(rule.key);
        const list = (keys[rule.command] ??= []);
        if (!list.includes(key)) {
            list.push(key);
        }
    }
    return keys;
}

const keyNames: Record<string, string> = {
    enter: "Enter",
    escape: "Escape",
    space: "Space",
    tab: "Tab",
    backspace: "Backspace",
    delete: "Delete",
    insert: "Insert",
    home: "Home",
    end: "End",
    pageup: "Page Up",
    pagedown: "Page Down",
    up: "Up",
    down: "Down",
    left: "Left",
    right: "Right",
};

const modifierNames: Record<string, string> = { ctrl: "Ctrl", shift: "Shift", alt: "Alt", meta: "Meta" };

// A key as the guide shows it: Shift+S, Ctrl+U r, Shift+.. A letter on its own is lowercase, as it is typed. As in the
// keybindings, a key is the key of a US keyboard, whatever the user's keyboard types with it.
export function formatKey(key: string): string {
    return normalizeKey(key)
        .split(" ")
        .map((press) => {
            const { modifiers, key } = parsePress(press);
            const name = keyNames[key] ?? (/^f\d+$/.test(key) ? key.toUpperCase() : modifiers.length ? key.toUpperCase() : key);
            return [...modifiers.map((modifier) => modifierNames[modifier]), name].join("+");
        })
        .join(" ");
}
