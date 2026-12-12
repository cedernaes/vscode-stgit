import * as assert from "assert";
import { isOlderThanMinimum, parseStGitVersion } from "../../stgit-version";
import { stg } from "./recorder";
import { execute, home, Repository } from "./repository";

suite("Reading the stack", () => {
    test("series lists every patch in lines that parseSeriesLine reads", () => {
        const repo = new Repository();
        for (const name of ["one", "two#2", "three", "four"]) {
            repo.addPatch(name);
        }
        repo.stg(["pop", "-n", "2"]);
        repo.stg(["hide", "four"]);
        repo.stg(["new", "-m", "Empty patch", "empty"]);
        const patches = repo.patches();
        assert.deepStrictEqual(
            patches.map(({ sha: _sha, ...patch }) => patch),
            [
                { empty: false, status: "+", name: "one", description: "Add one" },
                { empty: false, status: "+", name: "two#2", description: "Add two#2" },
                { empty: true, status: ">", name: "empty", description: "Empty patch" },
                { empty: false, status: "-", name: "three", description: "Add three" },
                { empty: false, status: "!", name: "four", description: "Add four" },
            ],
        );
        // The commit ids are full ones, which the extension compares with what Git prints
        const unapplied = ["three", "four"].map((name) => repo.stg(["id", "--", name]).trim());
        assert.deepStrictEqual(
            patches.map((patch) => patch.sha),
            [...["HEAD~2", "HEAD~1", "HEAD"].map((name) => repo.revision(name)), ...unapplied],
        );
    });

    test("baseCommit is the commit below the bottom patch, and the head of the branch with every patch popped", () => {
        const repo = new Repository();
        repo.addPatch("one");
        repo.addPatch("two");
        assert.strictEqual(repo.stg(stg.baseCommit()).trim(), repo.revision("HEAD~2"));
        repo.stg(["pop", "-a"]);
        assert.strictEqual(repo.stg(stg.baseCommit()).trim(), repo.revision("HEAD"));
    });

    test("version prints what parseStGitVersion reads, outside of a repository too", () => {
        const result = execute("stg", stg.version(), { cwd: home });
        assert.strictEqual(result.ecode, 0, result.stderr);
        const version = parseStGitVersion(result.stdout);
        assert.match(version, /^\d+\.\d+\.\d+$/);
        assert.strictEqual(isOlderThanMinimum(version), false);
    });
});
