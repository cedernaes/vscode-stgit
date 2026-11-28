// Commit messages are written in the template that `stg new` and `stg edit` open in an editor, and StGit reads them
// back from it with --file: Patch, Author and Date lines, then the message, then comment lines starting with '#'.

// The lines of the template and the number of header lines at the top
function header(template: string): [string[], number] {
    const lines = template.replace(/\r\n/g, "\n").split("\n");
    let count = 0;
    while (count < lines.length && /^(Patch|Author|Date):/.test(lines[count])) {
        count++;
    }
    return [lines, count];
}

// The message itself, as StGit takes it from the template
export function templateMessage(template: string): string {
    const [lines, start] = header(template);
    return lines
        .slice(start)
        .filter((line) => !line.startsWith("#"))
        .join("\n")
        .trim();
}

// The line the message starts on: after the header and the empty line below it
export function templateMessageLine(template: string): number {
    const [lines, count] = header(template);
    return count > 0 && lines[count] === "" ? count + 1 : count;
}
