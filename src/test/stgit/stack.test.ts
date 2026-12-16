import * as assert from "assert";
import { stg } from "./recorder";
import { Repository } from "./repository";

// A stack of the patches, all applied
function stack(...names: string[]): Repository {
    const repo = new Repository();
    for (const name of names) {
        repo.addPatch(name);
    }
    return repo;
}

suite("Moving through the stack", () => {
    test("push pushes the next patch", () => {
        const repo = stack("one", "two", "three");
        repo.stg(["pop", "-a"]);
        repo.stg(stg.push());
        assert.deepStrictEqual(repo.applied(), ["one"]);
        assert.deepStrictEqual(repo.unapplied(), ["two", "three"]);
    });

    test("pop pops the top patch", () => {
        const repo = stack("one", "two", "three");
        repo.stg(stg.pop());
        assert.deepStrictEqual(repo.applied(), ["one", "two"]);
        assert.deepStrictEqual(repo.unapplied(), ["three"]);
        assert.strictEqual(repo.exists("three"), false);
    });

    test("pushCount pushes that many patches, and pushAll every one but the hidden ones", () => {
        const repo = stack("one", "two", "three", "four");
        repo.stg(["pop", "-a"]);
        repo.stg(["hide", "four"]);
        repo.stg(stg.pushCount(2));
        assert.deepStrictEqual(repo.applied(), ["one", "two"]);
        repo.stg(stg.pushAll());
        assert.deepStrictEqual(repo.applied(), ["one", "two", "three"]);
    });

    test("popCount pops that many patches from the top", () => {
        const repo = stack("one", "two", "three");
        repo.stg(stg.popCount(2));
        assert.deepStrictEqual(repo.applied(), ["one"]);
        assert.deepStrictEqual(repo.unapplied(), ["two", "three"]);
    });

    test("pushPatches pushes the patches in the order given", () => {
        const repo = stack("one", "two", "three");
        repo.stg(["pop", "-a"]);
        repo.stg(stg.pushPatches(["three", "one"]));
        assert.deepStrictEqual(repo.applied(), ["three", "one"]);
        assert.deepStrictEqual(repo.unapplied(), ["two"]);
    });

    test("popPatches pops the patches, from below the top too", () => {
        const repo = stack("one", "two", "three");
        repo.stg(stg.popPatches(["one"]));
        assert.deepStrictEqual(repo.applied(), ["two", "three"]);
        assert.deepStrictEqual(repo.unapplied(), ["one"]);
    });

    test("popAll pops every patch", () => {
        const repo = stack("one", "two", "three");
        repo.stg(stg.popAll());
        assert.deepStrictEqual(repo.applied(), []);
        assert.deepStrictEqual(repo.unapplied(), ["one", "two", "three"]);
        assert.strictEqual(repo.git("log", "-1", "--format=%s").trim(), "Initial commit");
    });

    test("goto pops the patches above an applied patch, and pushes the patches up to an unapplied one", () => {
        const repo = stack("one", "two", "three");
        repo.stg(stg.goto("one"));
        assert.deepStrictEqual(repo.applied(), ["one"]);
        repo.stg(stg.goto("three"));
        assert.deepStrictEqual(repo.applied(), ["one", "two", "three"]);
    });

    test("float moves applied and unapplied patches to the top, in the order given", () => {
        const repo = stack("one", "two", "three");
        repo.stg(["pop"]);
        repo.stg(stg.float(["three", "one"]));
        assert.deepStrictEqual(repo.applied(), ["two", "three", "one"]);
        assert.deepStrictEqual(repo.unapplied(), []);
    });

    test("sink moves applied and unapplied patches below the target, in the order given", () => {
        const repo = stack("one", "two", "three", "four");
        repo.stg(["pop"]);
        repo.stg(stg.sink("two", ["four", "three"]));
        assert.deepStrictEqual(repo.applied(), ["one", "four", "three", "two"]);
        assert.deepStrictEqual(repo.unapplied(), []);
    });
});
