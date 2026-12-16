// Copyright (C) 2022-2023, Samuel Rydh <samuelrydh@gmail.com>
// Copyright (C) 2026, Erasmus Cedernaes
// SPDX-License-Identifier: GPL-3.0-or-later AND BSD-2-Clause

import { spawn } from "child_process";
import { log, logCommand, info } from "./extension";
import { RepositoryInfo } from "./repo";
import { getStGitConfig } from "./config";
import { errorLine } from "./error-line";

type Command = "stg" | "git";

interface RunOpts {
    trim?: boolean;
    env?: { [key: string]: string };
    cwd?: string;
    stdin?: string;
    errorMsg?: string;
    // Suppress the failure message, not command logging.
    inhibitLogging?: boolean;
    commandLogLevel?: "debug" | "trace";
}

interface CommandResult {
    stdout: string;
    stderr: string;
    ecode: number;
}

/**
 * Run a process to completion while capturing stdout and stdin.
 * @param command the command to run
 * @param args command arguments
 * @param opts spawn and output trim options
 * @returns process output and error code (-1 if the spawn failed)
 */
export async function runCommand(command: Command, args: string[], opts?: RunOpts): Promise<CommandResult> {
    let cmd: string;
    const config = getStGitConfig();
    if (command === "git") {
        cmd = config.gitExecutable;
    } else if (command === "stg") {
        cmd = config.stgitExecutable;
    } else {
        throw new Error("Unexpected command");
    }

    const cwd = opts?.cwd ?? (await RepositoryInfo.getSelectedRepo())?.topLevelDir;
    if (!cwd) {
        return { stdout: "", stderr: "", ecode: -1 };
    }
    const env = opts?.env ? { ...process.env, ...opts.env } : undefined;
    const stdinPipe = opts?.stdin ? "pipe" : "ignore";
    const invocation = [cmd, ...args].map((arg) => (/^[\w./:@%+=-]+$/.test(arg) ? arg : JSON.stringify(arg))).join(" ");
    logCommand(`Running ${invocation} (cwd: ${JSON.stringify(cwd)})`, opts?.commandLogLevel);
    const proc = spawn(cmd, args, {
        cwd: cwd,
        env: env,
        stdio: [stdinPipe, "pipe", "pipe"],
    });
    if (opts?.stdin) {
        proc.stdin!.write(opts.stdin);
        proc.stdin!.end();
    }
    const data: string[] = [];
    const errorData: string[] = [];
    proc.stdout!.on("data", (s) => {
        data.push(s);
    });
    proc.stderr!.on("data", (s) => {
        errorData.push(s);
    });

    let exitCode = -1;
    await new Promise<void>((resolve) => {
        proc.on("close", (code) => {
            exitCode = code ?? 1;
            resolve();
        });
        proc.on("error", () => {
            exitCode = -1;
            resolve();
        });
    });
    if (exitCode !== 0 && !opts?.inhibitLogging) {
        log(["[failed]", command, ...args].join(" "));
    }
    const stdout = data.join("");
    return {
        stdout: opts?.trim !== false ? stdout.trimEnd() : stdout,
        stderr: errorData.join("").trimEnd(),
        ecode: exitCode,
    };
}

// A word for a POSIX shell, quoted unless it is safe as it is
export function shellQuote(word: string): string {
    return /^[\w./:@%+=,-]+$/.test(word) ? word : `'${word.replace(/'/g, "'\\''")}'`;
}

// Runs a command line in a shell, as a terminal would, and passes what it prints to `output` as it comes. Nothing it
// runs can wait for a terminal that isn't there: an editor fails at once, and Git asks for no password.
export async function runShellCommand(commandLine: string, cwd: string, output: (text: string) => void): Promise<CommandResult> {
    logCommand(`Running ${commandLine} in a shell (cwd: ${JSON.stringify(cwd)})`);
    const env = { ...process.env, GIT_EDITOR: "false", GIT_SEQUENCE_EDITOR: "false", GIT_TERMINAL_PROMPT: "0" };
    const proc = spawn(commandLine, { cwd, env, shell: true, stdio: ["ignore", "pipe", "pipe"] });
    const data: string[] = [];
    const errorData: string[] = [];
    proc.stdout.on("data", (chunk) => {
        data.push(String(chunk));
        output(String(chunk));
    });
    proc.stderr.on("data", (chunk) => {
        errorData.push(String(chunk));
        output(String(chunk));
    });
    const ecode = await new Promise<number>((resolve) => {
        proc.on("close", (code) => resolve(code ?? 1));
        proc.on("error", () => resolve(-1));
    });
    return { stdout: data.join(""), stderr: errorData.join("").trimEnd(), ecode };
}

/**
 * Simplified version of {@link runCommand} which just returns the captured
 * output.
 * @returns captured output or an empty string if process spawn failed
 */
export async function run(command: Command, args: string[], opts?: RunOpts): Promise<string> {
    return (await runCommand(command, args, opts)).stdout;
}

export async function runAndReportErrors(command: Command, args: string[], opts?: RunOpts): Promise<CommandResult> {
    const result = await runCommand(command, args, opts);
    if (result.ecode !== 0) {
        const estr = result.stderr;
        if (opts?.errorMsg) {
            info(opts.errorMsg);
            log(estr);
        } else {
            const message = errorLine(estr);
            info(message);
            const rest = estr.split("\n").filter((line) => line !== message);
            if (rest.length !== 0) {
                log(rest.join("\n"));
            }
        }
    }
    return result;
}
