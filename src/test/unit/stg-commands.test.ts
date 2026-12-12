import * as assert from "assert";
import { readdirSync, readFileSync } from "fs";
import * as path from "path";

// Each command of "stg", and the function of stg-commands.ts its arguments come from, if they do
const stgCommand = /(["'`])stg\1\s*,\s*(stg\.\w+\()?/g;

// The lines of the code that run stg with arguments that do not come from stg-commands.ts
function unlistedCommands(code: string): number[] {
    return [...code.matchAll(stgCommand)].filter((match) => !match[2]).map((match) => code.slice(0, match.index).split("\n").length);
}

suite("StGit command lines", () => {
    test("are found when they do not come from stg-commands.ts", () => {
        const code = ['await run("stg", stg.refresh());', 'await run("stg", ["refresh"]);', "const args = stg.pop();", "await run(", '    "stg",', "    args,", ");"].join("\n");
        assert.deepStrictEqual(unlistedCommands(code), [2, 5]);
    });

    test("all come from stg-commands.ts", () => {
        const src = path.resolve(__dirname, "../../../src");
        let listed = 0;
        const unlisted: string[] = [];
        for (const file of readdirSync(src, { recursive: true, encoding: "utf8" })) {
            // The tests run StGit with command lines of their own
            if (!/\.tsx?$/.test(file) || file === "stg-commands.ts" || file.split(path.sep)[0] === "test") {
                continue;
            }
            const code = readFileSync(path.join(src, file), "utf8");
            const lines = code.split("\n");
            listed += [...code.matchAll(stgCommand)].filter((match) => match[2]).length;
            unlisted.push(...unlistedCommands(code).map((line) => `${path.join("src", file)}:${line}: ${lines[line - 1].trim()}`));
        }
        assert.ok(listed > 0, "found the commands that do take their arguments from stg-commands.ts");
        assert.deepStrictEqual(unlisted, [], "these stg commands should take their arguments from a function of src/stg-commands.ts");
    });
});
