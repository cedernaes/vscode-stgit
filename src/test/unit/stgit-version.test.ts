import * as assert from "assert";
import { parseStGitVersion } from "../../stgit-version";

suite("StGit version", () => {
    test("reads the version that StGit 2 prints with --short", () => {
        assert.strictEqual(parseStGitVersion("stg 2.5.0\n"), "2.5.0");
    });

    test("reads the version of StGit 1.x, which ignores --short", () => {
        assert.strictEqual(parseStGitVersion("Stacked Git 1.5\ngit version 2.43.0\nPython 3.11.2\n"), "1.5");
    });

    test("reads no version when StGit printed nothing", () => {
        assert.strictEqual(parseStGitVersion(""), "");
    });
});
