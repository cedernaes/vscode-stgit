import * as assert from "assert";
import { errorLine } from "../../error-line";

suite("Error line", () => {
    test("is the error of a rebase that stops at a conflict, not what StGit did before it", () => {
        const error = "error: merge conflicts; resolve conflicts manually then refresh or undo the operation with `stg undo --hard`.";
        const output = [
            "- change",
            "info: Rebasing to `39a1f69c0661bd79cd5de9e8f6241233c2e9952c` (upstream)",
            "HEAD is now at 39a1f69 Change README upstream",
            "> change (conflict)",
            error,
            "UU README",
        ].join("\n");
        assert.strictEqual(errorLine(output), error);
    });

    test("is the first line of an error that StGit says first", () => {
        assert.strictEqual(errorLine("error: no patches applied"), "error: no patches applied");
    });

    test("is the first line of an output without a line that starts with error:", () => {
        const fatal = "fatal: 'nope' does not appear to be a git repository";
        assert.strictEqual(errorLine(`${fatal}\nfatal: Could not read from remote repository.`), fatal);
        assert.strictEqual(errorLine(""), "");
    });
});
