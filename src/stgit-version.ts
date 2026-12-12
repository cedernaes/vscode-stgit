// The version in what `stg version --short` prints. StGit 1.x ignores --short and prints its long version
// information, which starts with "Stacked Git" and the version.
export function parseStGitVersion(output: string): string {
    for (const line of output.split("\n")) {
        if (line.startsWith("Stacked Git ")) {
            return line.replace("Stacked Git ", "").trim();
        }
        if (line.startsWith("stg ")) {
            return line.replace("stg ", "").trim();
        }
    }
    return "";
}
