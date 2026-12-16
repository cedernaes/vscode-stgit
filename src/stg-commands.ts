// Every StGit command line the extension runs, as the arguments to `stg`. Optional parts of a command line are given
// as options.

// Reading the stack

// Every patch, applied, unapplied and hidden, with its full commit id and the first line of its message, in the
// lines that parseSeriesLine reads
export function series(): string[] {
    return ["series", "-ae", "--commit-id=full", "--description"];
}

// The commit the bottom patch applies to
export function baseCommit(): string[] {
    return ["id", "--", "{base}"];
}

// What parseStGitVersion reads the version from. It needs no repository.
export function version(): string[] {
    return ["version", "-s"];
}

// The branch and its stack

export function init(): string[] {
    return ["init"];
}

// Makes patches of commits made on top of the stack with Git
export function repair(): string[] {
    return ["repair"];
}

export function createBranch(branch: string): string[] {
    return ["branch", "--create", branch];
}

export function rebase(base: string): string[] {
    return ["rebase", "--", base];
}

// Changing patches

// Takes the changes in the work tree, or only those in the index, into the top patch or the given one
export function refresh(options: { index?: boolean; patch?: string } = {}): string[] {
    return ["refresh", ...(options.index ? ["--index"] : []), ...(options.patch !== undefined ? ["-p", options.patch] : [])];
}

export function newPatch(message: string): string[] {
    return ["new", "-m", message];
}

// The template that `stg new` opens in an editor, for newFromTemplate to take back
export function newTemplate(): string[] {
    return ["new", "--save-template", "-"];
}

// Makes a patch from the template on standard input
export function newFromTemplate(): string[] {
    return ["new", "--file", "-"];
}

// The template that `stg edit` opens in an editor, for editFromTemplate to take back
export function editTemplate(patch: string): string[] {
    return ["edit", "--save-template", "-", "--", patch];
}

// Changes a patch as the template on standard input says
export function editFromTemplate(patch: string): string[] {
    return ["edit", "--file", "-", "--", patch];
}

// The template that `stg squash` opens in an editor, with the messages of the patches in it, for squashFromTemplate
// to take back
export function squashTemplate(patches: string[]): string[] {
    return ["squash", "--save-template", "-", "--", ...patches];
}

// Squashes the patches into one, which takes its author and message from the template on standard input, and its
// name from the message unless given one
export function squashFromTemplate(patches: string[], options: { name?: string } = {}): string[] {
    return ["squash", ...(options.name ? ["-n", options.name] : []), "--file", "-", "--", ...patches];
}

export function deletePatches(patches: string[]): string[] {
    return ["delete", ...patches];
}

// Moving through the stack

// Pushes the next patch
export function push(): string[] {
    return ["push"];
}

// Pops the top patch
export function pop(): string[] {
    return ["pop"];
}

export function pushCount(count: number): string[] {
    return ["push", "-n", String(count)];
}

// Pushes every unapplied patch that isn't hidden
export function pushAll(): string[] {
    return ["push", "-a"];
}

export function popCount(count: number): string[] {
    return ["pop", "-n", String(count)];
}

export function pushPatches(patches: string[]): string[] {
    return ["push", "--", ...patches];
}

export function popPatches(patches: string[]): string[] {
    return ["pop", "--", ...patches];
}

export function popAll(): string[] {
    return ["pop", "-a"];
}

export function goto(patch: string): string[] {
    return ["goto", "--", patch];
}

// Moves the patches to the top of the stack
export function float(patches: string[]): string[] {
    return ["float", "--", ...patches];
}

// Moves the patches below the target
export function sink(target: string, patches: string[]): string[] {
    return ["sink", "-t", target, "--", ...patches];
}

// History

export function undo(): string[] {
    return ["undo"];
}

// Undoes even over changes in the work tree, which are lost
export function hardUndo(): string[] {
    return ["undo", "--hard"];
}

export function redo(): string[] {
    return ["redo"];
}

// Makes regular commits of the bottom patch, or of the given number of patches from the bottom
export function commit(options: { count?: number } = {}): string[] {
    return ["commit", ...(options.count !== undefined ? [`-n${options.count}`] : [])];
}

// Makes patches of the given number of commits below the stack
export function uncommit(count: number): string[] {
    return ["uncommit", `-n${count}`];
}
