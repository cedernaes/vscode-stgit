import * as assert from "assert";
import { squashTemplate, templateMessage, templateMessageLine } from "@/patch-template";
import { stg } from "./recorder";
import { Repository } from "./repository";

// A stack of patches one and two, which add files of the same names
function twoPatches(): Repository {
    const repo = new Repository();
    repo.addPatch("one");
    repo.addPatch("two");
    return repo;
}

suite("Changing patches", () => {
    test("refresh takes the changes in the work tree into the top patch", () => {
        const repo = twoPatches();
        repo.write("README", "Changed\n");
        repo.stg(stg.refresh());
        assert.deepStrictEqual(repo.files("two"), ["README", "two"]);
        assert.deepStrictEqual(repo.files("one"), ["one"]);
        assert.strictEqual(repo.changes(), "");
    });

    test("refresh of the index takes only the changes in the index into the top patch", () => {
        const repo = twoPatches();
        repo.write("README", "Changed\n");
        repo.git("add", "README");
        repo.write("one", "Changed, not added\n");
        repo.stg(stg.refresh({ index: true }));
        assert.deepStrictEqual(repo.files("two"), ["README", "two"]);
        assert.deepStrictEqual(repo.files("one"), ["one"]);
        assert.strictEqual(repo.changes(), " M one");
    });

    test("refresh of the index takes a file out of the top patch when the index has it as it was below the patch", () => {
        // As the extension moves files out of the top patch
        const repo = twoPatches();
        repo.write("README", "Changed\n");
        repo.stg(["refresh"]);
        repo.git("reset", "-q", "HEAD^", "--", "README");
        repo.stg(stg.refresh({ index: true }));
        assert.deepStrictEqual(repo.files("two"), ["two"]);
        assert.strictEqual(repo.read("README"), "Changed\n");
        assert.strictEqual(repo.changes(), " M README");
    });

    test("refresh of a patch takes the changes in the work tree into that patch", () => {
        const repo = twoPatches();
        repo.write("README", "Changed\n");
        repo.stg(stg.refresh({ patch: "one" }));
        assert.deepStrictEqual(repo.applied(), ["one", "two"]);
        assert.deepStrictEqual(repo.files("one"), ["README", "one"]);
        assert.deepStrictEqual(repo.files("two"), ["two"]);
        assert.strictEqual(repo.changes(), "");
    });

    test("refresh of the index into a patch takes only the changes in the index into that patch", () => {
        const repo = twoPatches();
        repo.write("README", "Changed\n");
        repo.git("add", "README");
        repo.write("two", "Changed, not added\n");
        repo.stg(stg.refresh({ index: true, patch: "one" }));
        assert.deepStrictEqual(repo.applied(), ["one", "two"]);
        assert.deepStrictEqual(repo.files("one"), ["README", "one"]);
        assert.deepStrictEqual(repo.files("two"), ["two"]);
        assert.strictEqual(repo.changes(), " M two");
    });

    test("newPatch makes an empty patch on top, named after the message", () => {
        const repo = twoPatches();
        repo.stg(stg.newPatch("New patch"));
        assert.deepStrictEqual(repo.applied(), ["one", "two", "new-patch"]);
        assert.strictEqual(repo.top()?.empty, true);
        assert.strictEqual(repo.message("new-patch"), "New patch");
    });

    test("newTemplate is a template without a message, which goes where templateMessageLine says", () => {
        const repo = twoPatches();
        const template = repo.stg(stg.newTemplate());
        const lines = template.split("\n");
        assert.deepStrictEqual(lines.slice(0, 2), ["Patch:  ", "Author: Test <test@example.org>"]);
        assert.match(lines[2], /^Date: {3}\d{4}-\d\d-\d\d \d\d:\d\d:\d\d [+-]\d{4}$/);
        assert.strictEqual(templateMessageLine(template), 4);
        assert.strictEqual(lines[4], "");
        assert.strictEqual(templateMessage(template), "");
        assert.deepStrictEqual(repo.applied(), ["one", "two"], "it makes no patch");
    });

    test("newFromTemplate makes a patch with the message of the template, and with its name if it has one", () => {
        const repo = twoPatches();
        const template = repo.stg(stg.newTemplate());
        const lines = template.split("\n");
        const withMessage = (message: string) => [...lines.slice(0, templateMessageLine(template)), message, ...lines.slice(templateMessageLine(template) + 1)].join("\n");
        repo.stg(stg.newFromTemplate(), withMessage("Write a message\n\nWith a body"));
        repo.stg(stg.newFromTemplate(), withMessage("Write another").replace("Patch:  ", "Patch:  named"));
        assert.deepStrictEqual(repo.applied(), ["one", "two", "write-a-message", "named"]);
        assert.strictEqual(repo.message("write-a-message"), "Write a message\n\nWith a body");
        assert.strictEqual(repo.message("named"), "Write another");
    });

    test("editTemplate is the template of a patch, with its name and its message where templateMessageLine says", () => {
        const repo = new Repository();
        repo.addPatch("one", "Add one\n\nWith a body");
        repo.addPatch("two");
        const template = repo.stg(stg.editTemplate("one"));
        const lines = template.split("\n");
        assert.strictEqual(lines[0], "Patch:  one");
        assert.strictEqual(lines[templateMessageLine(template)], "Add one");
        assert.strictEqual(templateMessage(template), "Add one\n\nWith a body");
    });

    test("editFromTemplate gives a patch below the top the name and the message of the template", () => {
        const repo = twoPatches();
        const template = repo.stg(stg.editTemplate("one"));
        repo.stg(stg.editFromTemplate("one"), template.replace("Patch:  one", "Patch:  renamed").replace("Add one", "Rename one\n\nWith a body"));
        assert.deepStrictEqual(repo.applied(), ["renamed", "two"]);
        assert.strictEqual(repo.message("renamed"), "Rename one\n\nWith a body");
        assert.deepStrictEqual(repo.files("renamed"), ["one"]);
    });

    test("squashTemplate has the messages of the patches, which squashTemplate of patch-template.ts can replace", () => {
        const repo = twoPatches();
        const template = repo.stg(stg.squashTemplate(["one", "two"]));
        assert.strictEqual(template.split("\n")[0], "Patch:  ");
        assert.strictEqual(templateMessage(template), "Add one\n\nAdd two");
        assert.strictEqual(templateMessage(squashTemplate(template, ["Add two"])), "Add two");
    });

    test("squashFromTemplate makes one patch of the patches, with the message and author of the template", () => {
        const repo = twoPatches();
        repo.addPatch("three");
        const template = squashTemplate(repo.stg(stg.squashTemplate(["one", "two"])), ["Add one and two\n\nIn one patch"]);
        repo.stg(stg.squashFromTemplate(["one", "two"]), template.replace(/^Author: .*$/m, "Author: Someone Else <else@example.org>"));
        assert.deepStrictEqual(repo.applied(), ["add-one-and-two", "three"]);
        assert.strictEqual(repo.message("add-one-and-two"), "Add one and two\n\nIn one patch");
        assert.deepStrictEqual(repo.files("add-one-and-two"), ["one", "two"]);
        assert.strictEqual(repo.git("log", "-1", "--format=%an <%ae>", repo.stg(["id", "--", "add-one-and-two"]).trim()).trim(), "Someone Else <else@example.org>");
    });

    test("squashFromTemplate gives the squashed patch the name given, which StGit doesn't take from the template", () => {
        const repo = twoPatches();
        const template = squashTemplate(repo.stg(stg.squashTemplate(["one", "two"])), ["Add one and two"]).replace("Patch:  ", "Patch:  ignored");
        repo.stg(stg.squashFromTemplate(["one", "two"], { name: "squashed" }), template);
        assert.deepStrictEqual(repo.applied(), ["squashed"]);
    });

    test("deletePatches deletes applied and unapplied patches, and what they change", () => {
        const repo = twoPatches();
        repo.addPatch("three");
        repo.addPatch("four");
        repo.stg(["pop"]);
        repo.stg(stg.deletePatches(["two", "four"]));
        assert.deepStrictEqual(repo.applied(), ["one", "three"]);
        assert.deepStrictEqual(repo.unapplied(), []);
        assert.strictEqual(repo.exists("two"), false);
    });
});
