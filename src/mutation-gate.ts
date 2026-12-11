// StGit commands that leave the repository alone. Any command not listed here is a mutation.
export const viewCommands = {
    // Only change what the pane shows, so they can run at any time
    immediate: [
        "toggleExpand",
        "markPatch",
        "unmarkPatch",
        "cancelHighlighting",
        "toggleShowingUnknown",
        "setHistorySize",
        "openDiffEditor",
        "showDiff",
        "openDiff",
        "toggleReviewMode",
        "copyCommitSha",
        "help",
    ],
    // Open or close the commit message editor, which must not overtake a mutation that is still running
    queued: ["createPatch", "editCommitMessage", "cancel", "discardCommitMessage"],
};

export class MutationGate {
    private pending = 0;
    private tail: Promise<void> = Promise.resolve();

    constructor(
        private readonly pause: () => void,
        private readonly resume: () => void,
    ) {}

    run<T>(action: () => T | Promise<T>): Promise<T> {
        this.pending++;
        if (this.pending === 1) {
            this.pause();
        }
        return this.after(action).finally(() => {
            this.pending--;
            if (this.pending === 0) {
                this.resume();
            }
        });
    }

    // Runs once the mutations queued so far have finished, without pausing or resuming anything
    after<T>(action: () => T | Promise<T>): Promise<T> {
        const current = this.tail.then(action);
        this.tail = current.then(
            () => undefined,
            () => undefined,
        );
        return current;
    }

    command<T>(name: string, action: () => T | Promise<T>): T | Promise<T> {
        if (viewCommands.immediate.includes(name)) {
            return action();
        }
        return viewCommands.queued.includes(name) ? this.after(action) : this.run(action);
    }
}
