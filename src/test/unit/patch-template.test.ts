import * as assert from "assert";
import { templateMessage, templateMessageLine } from "../../patch-template";

// As `stg new --save-template -` and `stg edit --save-template -` print them
const footer = [
    "# Please enter the message for your patch. Lines starting with",
    "# '#' will be ignored. An empty message aborts the new patch.",
    "# The patch name and author information may also be modified.",
    "",
].join("\n");
const newPatch = `Patch:  \nAuthor: Test Person <t@example.org>\nDate:   2026-11-28 09:01:59 +0100\n\n\n\n${footer}`;
const editPatch = `Patch:  a-patch\nAuthor: Test Person <t@example.org>\nDate:   2026-11-28 09:01:59 +0100\n\nA patch\n\nWith a body\n\n${footer}`;

suite("Patch templates", () => {
    test("a new patch's template has no message yet", () => {
        assert.strictEqual(templateMessage(newPatch), "");
    });

    test("finds the message between the header and the comments", () => {
        assert.strictEqual(templateMessage(editPatch), "A patch\n\nWith a body");
        assert.strictEqual(templateMessage(editPatch.replace(/\n/g, "\r\n")), "A patch\n\nWith a body");
    });

    test("keeps a '#' that does not start a line, and a message without a header", () => {
        assert.strictEqual(templateMessage(newPatch.replace("\n\n\n\n", "\n\nFix #12\n\n")), "Fix #12");
        assert.strictEqual(templateMessage("Just a message\n# comment\n"), "Just a message");
    });

    test("a renamed patch or another author is not a message", () => {
        assert.strictEqual(templateMessage(newPatch.replace("Patch:  ", "Patch:  my-name")), "");
    });

    test("the message starts after the header and the empty line below it", () => {
        assert.strictEqual(templateMessageLine(newPatch), 4);
        assert.strictEqual(templateMessageLine(editPatch), 4);
        assert.strictEqual(templateMessageLine("Just a message\n"), 0);
    });
});
