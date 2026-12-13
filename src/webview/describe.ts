import type { StGitChangeKind, StGitConflictStages, StGitViewFile, StGitViewRow } from "@/stgit-webview";

// How the web view describes the patches and changes that the extension sends as StGit and Git report them

// What the row of a patch, a commit of the history, the Index or the Work Tree says
export function rowDescription(row: StGitViewRow): string {
    switch (row.kind) {
        case "I":
            return "Index";
        case "W": {
            const also = [...(row.untracked ? ["+untracked"] : []), ...(row.ignored ? ["+ignored"] : [])];
            return also.length ? `Work Tree [${also.join(" ")}]` : "Work Tree";
        }
        default:
            return row.longMessage ? `${row.title} […]` : row.title;
    }
}

// A patch or commit with an empty commit message
export function hasNoMessage(row: StGitViewRow): boolean {
    return !rowDescription(row);
}

const changeKinds: Record<StGitChangeKind, string> = {
    M: "Modified",
    D: "Deleted",
    A: "Added",
    O: "<unknown>",
    I: "Ignored",
    U: "Unresolved",
    R: "Rename",
    C: "Copy",
    T: "FileType",
    X: "X-Unknown",
};

export function isSubmodule(file: StGitViewFile): boolean {
    return file.srcMode === "160000" || file.destMode === "160000";
}

export function fileName(file: StGitViewFile): string {
    return file.destination ? `${file.path} → ${file.destination.path}` : file.path;
}

// Whether the change makes the file executable, or no longer executable
function modeChange({ kind, srcMode, destMode }: StGitViewFile): string {
    if (kind !== "U" && srcMode !== "100755" && destMode === "100755") {
        return " +x";
    }
    return srcMode === "100755" && destMode === "100644" ? " -x" : "";
}

// Which sides of a conflict have the file, from the versions of it that the index has
function conflictSides(stages: StGitConflictStages | undefined): string {
    if (!stages) {
        return "";
    }
    const { base, ours, theirs } = stages;
    if (base && ours && theirs) {
        return "";
    }
    if (base && ours) {
        return " (deleted by them)";
    }
    if (base && theirs) {
        return " (deleted by us)";
    }
    if (ours && theirs) {
        return " (added by both)";
    }
    return ` (stage ${base ? 1 : ours ? 2 : 4})`;
}

export function fileStatus(file: StGitViewFile): string {
    const similarity = file.kind === "R" ? ` ${file.destination?.similarity ?? 0}%` : "";
    return `${changeKinds[file.kind]}${similarity}${modeChange(file)}${conflictSides(file.stages)}`;
}
