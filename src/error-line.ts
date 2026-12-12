// The line of a command's error output that says what went wrong, for the message the user sees. StGit can tell what
// it did before it fails, as a rebase does before it stops at a conflict, so it is the first line that starts with
// `error:`, or else the first line.
export function errorLine(output: string): string {
    const lines = output.split("\n");
    return lines.find((line) => line.startsWith("error:")) ?? lines[0];
}
