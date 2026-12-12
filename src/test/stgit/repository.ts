import * as assert from "assert";
import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { commitDiffArgs, parseSeriesLine, RepoReader, SeriesEntry } from "../../repo-reader";
import type { run as extensionRun, runCommand as extensionRunCommand } from "../../util";
import { stg } from "./recorder";

// The repositories of a run, and a home directory with the only Git configuration that git and StGit read
const root = fs.mkdtempSync(path.join(os.tmpdir(), "stgit-tests-"));
process.on("exit", () => fs.rmSync(root, { recursive: true, force: true }));
export const home = path.join(root, "home");
fs.mkdirSync(home);
fs.writeFileSync(path.join(home, ".gitconfig"), "[user]\n\tname = Test\n\temail = test@example.org\n[init]\n\tdefaultBranch = main\n");

// Without the variables that would point git to another repository
const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"))),
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, ".config"),
    GIT_CONFIG_NOSYSTEM: "1",
};

// Runs git or StGit to completion, in the environment above
export function execute(command: "git" | "stg", args: string[], options: { cwd: string; stdin?: string; env?: { [key: string]: string } }) {
    const result = spawnSync(command, args, { cwd: options.cwd, env: { ...env, ...options.env }, input: options.stdin, encoding: "utf8" });
    if (result.error) {
        throw result.error;
    }
    return { stdout: result.stdout, stderr: result.stderr, ecode: result.status ?? -1 };
}

// Runs a command as the extension's runCommand does, for the code of the extension that takes one
const runCommand: typeof extensionRunCommand = async (command, args, options) => {
    const result = execute(command, args, { cwd: options?.cwd ?? home, stdin: options?.stdin, env: options?.env });
    return { stdout: options?.trim === false ? result.stdout : result.stdout.trimEnd(), stderr: result.stderr.trimEnd(), ecode: result.ecode };
};
const run: typeof extensionRun = async (command, args, options) => (await runCommand(command, args, options)).stdout;

export class Repository {
    readonly dir = fs.mkdtempSync(path.join(root, "repository-"));

    // A repository with one commit, on a branch with a stack unless there should be none
    constructor(options: { stack?: boolean } = {}) {
        this.git("init", "-q");
        this.write("README", "A repository to test StGit in\n");
        this.git("add", "README");
        this.git("commit", "-qm", "Initial commit");
        if (options.stack !== false) {
            this.stg(["init"]);
        }
    }

    // What git printed. The test fails if git does.
    git(...args: string[]): string {
        return this.check("git", args);
    }

    // What StGit printed. The test fails if StGit does.
    stg(args: string[], stdin?: string): string {
        return this.check("stg", args, stdin);
    }

    // Whether StGit succeeds
    stgSucceeds(args: string[]): boolean {
        return execute("stg", args, { cwd: this.dir }).ecode === 0;
    }

    private check(command: "git" | "stg", args: string[], stdin?: string): string {
        const result = execute(command, args, { cwd: this.dir, stdin });
        assert.strictEqual(result.ecode, 0, `${command} ${args.join(" ")} failed: ${result.stderr}`);
        return result.stdout;
    }

    write(file: string, text: string) {
        fs.writeFileSync(path.join(this.dir, file), text);
    }

    read(file: string): string {
        return fs.readFileSync(path.join(this.dir, file), "utf8");
    }

    exists(file: string): boolean {
        return fs.existsSync(path.join(this.dir, file));
    }

    // Adds a file with its name as its text
    private add(file: string) {
        this.write(file, `${file}\n`);
        this.git("add", "--", file);
    }

    // Adds a patch on top that adds a file with the name of the patch
    addPatch(name: string, message = `Add ${name}`) {
        this.add(name);
        this.stg(["new", "-m", message, name]);
        this.stg(["refresh"]);
    }

    // Commits a file with Git, as addPatch adds one in a patch
    commit(file: string, message = `Add ${file}`) {
        this.add(file);
        this.git("commit", "-qm", message);
    }

    // StGit keeps the stack of a branch in refs/stacks/<branch>
    hasStack(branch: string): boolean {
        return execute("git", ["rev-parse", "--verify", "-q", `refs/stacks/${branch}`], { cwd: this.dir }).ecode === 0;
    }

    // The patches, as the extension reads them
    patches(): SeriesEntry[] {
        return this.stg(stg.series()).split("\n").filter(Boolean).map(parseSeriesLine);
    }

    applied(): string[] {
        return this.patches()
            .filter((patch) => patch.status === "+" || patch.status === ">")
            .map((patch) => patch.name);
    }

    unapplied(): string[] {
        return this.patches()
            .filter((patch) => patch.status === "-")
            .map((patch) => patch.name);
    }

    top(): SeriesEntry | undefined {
        return this.patches().find((patch) => patch.status === ">");
    }

    private sha(patch: string): string {
        const entry = this.patches().find((entry) => entry.name === patch);
        assert.ok(entry, `there is a patch ${patch}`);
        return entry.sha;
    }

    message(patch: string): string {
        return this.git("show", "-s", "--format=%B", this.sha(patch)).trimEnd();
    }

    // The files a patch changes, as the extension lists them
    files(patch: string): string[] {
        return this.git(...commitDiffArgs(this.sha(patch), "--name-only"))
            .split("\n")
            .filter(Boolean);
    }

    revision(name: string): string {
        return this.git("rev-parse", name).trim();
    }

    // The changes that no patch has, as `git status --short` lists them
    changes(): string {
        return this.git("status", "--short").trimEnd();
    }

    // Reads the repository as the extension does
    reader(): RepoReader {
        return new RepoReader({ topLevelDir: this.dir }, { run, runCommand });
    }
}
