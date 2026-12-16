import * as assert from "assert";
import * as commands from "@/stg-commands";
import { ran } from "./recorder";

// The command lines that differ with the options, as the extension runs them
const variants: { [name: string]: string[] } = {
    refresh: ["refresh", "refresh({ index })", "refresh({ patch })", "refresh({ index, patch })"],
    commit: ["commit", "commit({ count })"],
    squashFromTemplate: ["squashFromTemplate", "squashFromTemplate({ name })"],
};

function allTests(suite: Mocha.Suite): Mocha.Test[] {
    return [...suite.tests, ...suite.suites.flatMap(allTests)];
}

// After the tests of every file
suiteTeardown("every StGit command line ran in a test", function () {
    const root = this.test!.parent!;
    // Not when only some of the tests ran, with --grep or .only
    if ((root as Mocha.Suite & { hasOnly(): boolean }).hasOnly() || allTests(root).some((test) => !test.state)) {
        return;
    }
    const expected = Object.keys(commands).flatMap((name) => variants[name] ?? [name]);
    assert.deepStrictEqual(
        expected.filter((line) => !ran.has(line)),
        [],
        "these command lines of stg-commands.ts ran in no test",
    );
    assert.deepStrictEqual(
        [...ran].filter((line) => !expected.includes(line)),
        [],
        "these command lines ran in tests but are missing from the variants above",
    );
});
