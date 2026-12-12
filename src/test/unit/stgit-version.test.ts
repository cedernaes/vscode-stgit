import * as assert from "assert";
import { isOlderThanMinimum, parseStGitVersion } from "../../stgit-version";

suite("StGit version", () => {
    test("reads the version that StGit 2 prints with --short", () => {
        assert.strictEqual(parseStGitVersion("stg 2.5.0\n"), "2.5.0");
    });

    test("reads the version of StGit 1.x, which ignores --short", () => {
        assert.strictEqual(parseStGitVersion("Stacked Git 1.5\ngit version 2.43.0\nPython 3.11.2\n"), "1.5");
    });

    test("reads the version of StGit 1.1 and older, which spell it Stacked GIT", () => {
        assert.strictEqual(parseStGitVersion("Stacked GIT 0.19\ngit version 2.43.0\nPython version 3.12.3\n"), "0.19");
    });

    test("reads no version when StGit printed nothing", () => {
        assert.strictEqual(parseStGitVersion(""), "");
    });

    test("tells StGit 1.x and older from StGit 2.0 and later", () => {
        for (const version of ["1.5", "1.0", "0.19"]) {
            assert.strictEqual(isOlderThanMinimum(version), true, version);
        }
        for (const version of ["2.0", "2.0.0", "2.5.0", "2.5.0 (abc1234)", "10.0.0"]) {
            assert.strictEqual(isOlderThanMinimum(version), false, version);
        }
    });

    test("does not take a version it cannot read for an old one", () => {
        assert.strictEqual(isOlderThanMinimum(""), false);
        assert.strictEqual(isOlderThanMinimum("unknown"), false);
    });
});
