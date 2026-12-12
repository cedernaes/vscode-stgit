import * as commands from "../../stg-commands";

// The command lines the tests ran, each as its function and the options it was given. Each test file is bundled with
// a copy of this module of its own, so they are kept on the process, for every-command-line.test.ts to see all of them.
export const ran: Set<string> = ((globalThis as { stgCommandLinesRan?: Set<string> }).stgCommandLinesRan ??= new Set());

// A command line as it is recorded: `refresh` without options, `refresh({ index, patch })` with both
export function variant(name: string, options: object = {}): string {
    const given = Object.entries(options)
        .filter(([, value]) => value !== undefined && value !== false)
        .map(([option]) => option)
        .sort();
    return given.length ? `${name}({ ${given.join(", ")} })` : name;
}

function isOptions(arg: unknown): arg is object {
    return typeof arg === "object" && arg !== null && !Array.isArray(arg);
}

// The functions of stg-commands.ts, each recording what it ran. The tests run the command line they test with
// these, and set up repositories with command lines of their own.
export const stg = Object.fromEntries(
    Object.entries(commands).map(([name, command]) => [
        name,
        (...args: unknown[]) => {
            ran.add(variant(name, args.find(isOptions)));
            return (command as (...args: unknown[]) => string[])(...args);
        },
    ]),
) as typeof commands;
