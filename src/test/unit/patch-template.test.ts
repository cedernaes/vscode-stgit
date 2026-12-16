import * as assert from "assert";
import { squashTemplate, templateMessage, templateMessageLine, templatePatchName } from "@/patch-template";

// As `stg new --save-template -` and `stg edit --save-template -` print them
const footer = [
    "# Please enter the message for your patch. Lines starting with",
    "# '#' will be ignored. An empty message aborts the new patch.",
    "# The patch name and author information may also be modified.",
    "",
].join("\n");
const newPatch = `Patch:  \nAuthor: Test Person <t@example.org>\nDate:   2026-11-28 09:01:59 +0100\n\n\n\n${footer}`;
const editPatch = `Patch:  a-patch\nAuthor: Test Person <t@example.org>\nDate:   2026-11-28 09:01:59 +0100\n\nA patch\n\nWith a body\n\n${footer}`;
// As `stg squash --save-template -` prints it for two patches
const squash = [
    "Patch:  ",
    "Author: Test Person <t@example.org>",
    "Date:   2026-11-28 09:01:59 +0100",
    "",
    "# Commit message from patch #1: a",
    "Add a",
    "",
    "With a body",
    "",
    "# Commit message from patch #2: b",
    "Add b",
    "",
    footer,
].join("\n");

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

    test("a squash template has only the messages chosen, joined, where the message starts", () => {
        const header = "Patch:  \nAuthor: Test Person <t@example.org>\nDate:   2026-11-28 09:01:59 +0100\n\n";
        assert.strictEqual(squashTemplate(squash, ["Add a\n\nWith a body\n", "Add b"]), `${header}Add a\n\nWith a body\n\nAdd b\n\n${footer}`);
        const first = squashTemplate(squash, ["Add a\n\nWith a body"]);
        assert.strictEqual(first, `${header}Add a\n\nWith a body\n\n${footer}`);
        assert.strictEqual(first.split("\n")[templateMessageLine(first)], "Add a");
        assert.strictEqual(squashTemplate(squash, []), newPatch);
    });

    test("the patch name is on the Patch line of the header", () => {
        assert.strictEqual(templatePatchName(newPatch), "");
        assert.strictEqual(templatePatchName(editPatch), "a-patch");
        assert.strictEqual(templatePatchName("Just a message\nPatch: not a header\n"), "");
    });
});
