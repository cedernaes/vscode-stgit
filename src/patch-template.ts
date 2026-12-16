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

// The name on the Patch line, which `stg squash` doesn't take from the template
export function templatePatchName(template: string): string {
    const [lines, count] = header(template);
    return (
        lines
            .slice(0, count)
            .find((line) => line.startsWith("Patch:"))
            ?.slice("Patch:".length)
            .trim() ?? ""
    );
}

// The template of `stg squash` with only the given messages in it, joined. StGit puts the messages of all the patches
// there, each under a comment that names its patch.
export function squashTemplate(template: string, messages: string[]): string {
    const [lines, count] = header(template);
    // The help at the bottom: the comments after the last line of a message
    let help = lines.length;
    while (help > count && (lines[help - 1].startsWith("#") || lines[help - 1] === "")) {
        help--;
    }
    while (help < lines.length && lines[help] === "") {
        help++;
    }
    const message = messages
        .map((text) => text.trim())
        .filter((text) => text)
        .join("\n\n");
    return [...lines.slice(0, count), "", message, "", ...lines.slice(help)].join("\n");
}
