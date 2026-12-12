// The version in what `stg version --short` prints. StGit 1.x and older ignore --short and print their long version
// information, which starts with "Stacked Git" and the version, spelled "Stacked GIT" up to StGit 1.1.
export function parseStGitVersion(output: string): string {
    for (const line of output.split("\n")) {
        const long = /^Stacked Git (.*)$/i.exec(line);
        if (long) {
            return long[1].trim();
        }
        if (line.startsWith("stg ")) {
            return line.replace("stg ", "").trim();
        }
    }
    return "";
}

// The oldest StGit with everything the extension runs and reads, such as `stg series --commit-id` and the templates
// of `stg new --save-template`
export const minimumStGitVersion = "2.0";

// Whether a version is older than the minimum. No version, as when StGit is missing, or one that cannot be read is
// not: a missing StGit is told about of its own, and an unusual version should not keep StGit from being used.
export function isOlderThanMinimum(version: string): boolean {
    const match = /^(\d+)\.(\d+)(?:\.(\d+))?/.exec(version);
    if (!match) {
        return false;
    }
    const minimum = minimumStGitVersion.split(".").map(Number);
    const difference = match
        .slice(1)
        .map((part, index) => Number(part ?? 0) - (minimum[index] ?? 0))
        .find((part) => part !== 0);
    return (difference ?? 0) < 0;
}
