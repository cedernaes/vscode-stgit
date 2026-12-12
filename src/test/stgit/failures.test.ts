import * as assert from "assert";
import { errorLine } from "../../error-line";
import { stg } from "./recorder";
import { execute, Repository } from "./repository";

// StGit fails, and says why on the line of its error output that the extension shows. The wording differs between
// StGit releases.
function fails(repo: Repository, args: string[]) {
    const result = execute("stg", args, { cwd: repo.dir });
    assert.notStrictEqual(result.ecode, 0, `stg ${args.join(" ")} succeeded`);
    assert.match(errorLine(result.stderr), /^error: \S/, `the extension shows the error of:\n${result.stderr}`);
}

// StGit fails, says why, and changes nothing
function refuses(repo: Repository, args: string[]) {
    const state = () => ({ branch: repo.git("symbolic-ref", "--short", "HEAD"), head: repo.revision("HEAD"), patches: repo.patches(), changes: repo.changes() });
    const before = state();
    fails(repo, args);
    assert.deepStrictEqual(state(), before, "it changes nothing");
}

// The files with a conflict, as the extension lists them
function unmerged(repo: Repository): string[] {
    const files = repo
        .git("ls-files", "-u")
        .split("\n")
        .filter(Boolean)
        .map((line) => line.split("\t")[1]);
    return [...new Set(files)];
}

// Adds a patch on top that changes the README
function changeReadme(repo: Repository) {
    repo.write("README", "Changed in a patch\n");
    repo.stg(["new", "-m", "Change README", "change"]);
    repo.stg(["refresh"]);
}

// A stack with one patch, which is popped
function popped(): Repository {
    const repo = new Repository();
    repo.addPatch("one");
    repo.stg(["pop"]);
    return repo;
}

suite("Command lines that StGit refuses", () => {
    test("pop with no patch applied", () => {
        refuses(popped(), stg.pop());
    });

    test("popAll with no patch applied", () => {
        refuses(popped(), stg.popAll());
    });

    test("push with no patch unapplied", () => {
        const repo = new Repository();
        repo.addPatch("one");
        refuses(repo, stg.push());
    });

    test("commit with no patch applied", () => {
        refuses(popped(), stg.commit());
    });

    test("undo with nothing to undo", () => {
        refuses(new Repository(), stg.undo());
    });

    test("redo with nothing undone", () => {
        const repo = new Repository();
        repo.addPatch("one");
        refuses(repo, stg.redo());
    });

    test("uncommit of the first commit, which has no parent", () => {
        refuses(new Repository(), stg.uncommit(1));
    });

    test("createBranch with the name of a branch that exists", () => {
        refuses(new Repository(), stg.createBranch("main"));
    });
});

suite("Command lines that stop at a conflict", () => {
    test("push stops with the patch applied and the file unmerged, until it is resolved and the index refreshed", () => {
        const repo = new Repository();
        changeReadme(repo);
        repo.stg(["pop"]);
        repo.write("README", "Changed in a commit\n");
        repo.git("commit", "-qam", "Change README too");
        fails(repo, stg.push());
        assert.deepStrictEqual(repo.applied(), ["change"]);
        assert.deepStrictEqual(unmerged(repo), ["README"]);
        // As the extension marks the conflict resolved, which leaves the resolution in the index, and refreshes
        repo.write("README", "Resolved\n");
        repo.git("add", "README");
        repo.stg(stg.refresh({ index: true }));
        assert.deepStrictEqual(unmerged(repo), []);
        assert.strictEqual(repo.top()?.empty, false);
        assert.strictEqual(repo.git("show", "HEAD:README"), "Resolved\n");
        assert.strictEqual(repo.changes(), "");
    });

    test("rebase stops with the patch applied and the file unmerged, and hardUndo takes back pushing the patch", () => {
        const repo = new Repository();
        repo.git("branch", "upstream");
        changeReadme(repo);
        repo.git("switch", "-q", "upstream");
        repo.write("README", "Changed upstream\n");
        repo.git("commit", "-qam", "Change README upstream");
        repo.git("switch", "-q", "main");
        fails(repo, stg.rebase("upstream"));
        assert.deepStrictEqual(repo.applied(), ["change"]);
        assert.deepStrictEqual(unmerged(repo), ["README"]);
        // The stack stays on the new base
        repo.stg(stg.hardUndo());
        assert.deepStrictEqual(unmerged(repo), []);
        assert.deepStrictEqual(repo.applied(), []);
        assert.deepStrictEqual(repo.unapplied(), ["change"]);
        assert.strictEqual(repo.revision("HEAD"), repo.revision("upstream"));
        assert.strictEqual(repo.changes(), "");
    });
});
