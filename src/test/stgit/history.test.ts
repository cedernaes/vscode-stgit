import * as assert from "assert";
import { stg } from "./recorder";
import { Repository } from "./repository";

// A stack of patches one and two, which add files of the same names
function twoPatches(): Repository {
    const repo = new Repository();
    repo.addPatch("one");
    repo.addPatch("two");
    return repo;
}

suite("History", () => {
    test("undo takes back the last command", () => {
        const repo = twoPatches();
        repo.stg(["pop"]);
        repo.stg(stg.undo());
        assert.deepStrictEqual(repo.applied(), ["one", "two"]);
    });

    test("hardUndo takes back the last command over changes in the work tree, which are lost", () => {
        const repo = twoPatches();
        repo.stg(["pop"]);
        repo.write("two", "Not in a patch\n");
        assert.strictEqual(repo.stgSucceeds(["undo"]), false, "an undo that is not hard stops for the changes");
        repo.stg(stg.hardUndo());
        assert.deepStrictEqual(repo.applied(), ["one", "two"]);
        assert.strictEqual(repo.read("two"), "two\n");
    });

    test("redo does again what undo took back", () => {
        const repo = twoPatches();
        repo.stg(["pop"]);
        repo.stg(["undo"]);
        repo.stg(stg.redo());
        assert.deepStrictEqual(repo.applied(), ["one"]);
        assert.deepStrictEqual(repo.unapplied(), ["two"]);
    });

    test("commit makes a regular commit of the bottom patch", () => {
        const repo = twoPatches();
        repo.stg(stg.commit());
        assert.deepStrictEqual(repo.applied(), ["two"]);
        assert.strictEqual(repo.git("log", "-1", "--format=%s", "HEAD~1").trim(), "Add one");
    });

    test("commit of a count makes regular commits of that many patches from the bottom", () => {
        const repo = twoPatches();
        repo.addPatch("three");
        repo.stg(stg.commit({ count: 2 }));
        assert.deepStrictEqual(repo.applied(), ["three"]);
        assert.strictEqual(repo.git("log", "--format=%s", "HEAD~1").trim(), "Add two\nAdd one\nInitial commit");
    });

    test("uncommit makes patches of that many commits below the stack", () => {
        const repo = new Repository();
        repo.commit("one");
        repo.commit("two");
        repo.addPatch("three");
        repo.stg(stg.uncommit(2));
        assert.deepStrictEqual(repo.applied(), ["add-one", "add-two", "three"]);
        assert.strictEqual(repo.message("add-one"), "Add one");
        assert.deepStrictEqual(repo.files("add-two"), ["two"]);
    });
});
