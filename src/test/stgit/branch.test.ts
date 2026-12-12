import * as assert from "assert";
import { stg } from "./recorder";
import { Repository } from "./repository";

suite("The branch and its stack", () => {
    test("init gives the branch a stack, which StGit lists no patches of", async () => {
        const repo = new Repository({ stack: false });
        assert.strictEqual(repo.hasStack("main"), false);
        repo.stg(stg.init());
        assert.strictEqual(repo.hasStack("main"), true);
        // The extension takes it that the branch has a stack when StGit lists its patches
        const { series, entries } = await repo.reader().readPatchSeries();
        assert.strictEqual(series.ecode, 0, series.stderr);
        assert.deepStrictEqual(entries, []);
    });

    test("repair makes patches of commits that Git made on top of the stack, which the extension sees it needs to", async () => {
        const repo = new Repository();
        repo.addPatch("one");
        repo.commit("two");
        assert.strictEqual((await repo.reader().readPatchSeries()).needRepair, true);
        repo.stg(stg.repair());
        assert.strictEqual((await repo.reader().readPatchSeries()).needRepair, false);
        assert.deepStrictEqual(repo.applied(), ["one", "add-two"]);
        assert.strictEqual(repo.message("add-two"), "Add two");
    });

    test("createBranch makes a branch with a stack of its own and switches to it", () => {
        const repo = new Repository();
        repo.addPatch("one");
        const head = repo.revision("HEAD");
        repo.stg(stg.createBranch("feature"));
        assert.strictEqual(repo.git("symbolic-ref", "--short", "HEAD").trim(), "feature");
        assert.strictEqual(repo.revision("HEAD"), head);
        assert.strictEqual(repo.hasStack("feature"), true);
        assert.deepStrictEqual(repo.patches(), []);
    });

    test("rebase moves the stack onto another branch", () => {
        const repo = new Repository();
        repo.git("branch", "upstream");
        repo.addPatch("one");
        repo.addPatch("two");
        repo.git("switch", "-q", "upstream");
        repo.commit("upstream");
        repo.git("switch", "-q", "main");
        repo.stg(stg.rebase("upstream"));
        assert.deepStrictEqual(repo.applied(), ["one", "two"]);
        assert.strictEqual(repo.revision("HEAD~2"), repo.revision("upstream"));
        assert.strictEqual(repo.read("upstream"), "upstream\n");
    });
});
