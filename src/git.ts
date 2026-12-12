// Copyright (C) 2022-2023, Samuel Rydh <samuelrydh@gmail.com>
// Copyright (C) 2026, Erasmus Cedernaes
// SPDX-License-Identifier: GPL-3.0-or-later AND BSD-2-Clause

import * as os from "os";
import { log } from "./extension";
import { RepositoryInfo } from "./repo";
import { run, runCommand } from "./util";

export async function isUnmerged(path: string) {
    const s = await run("git", ["ls-files", "-s", "-z", "--", path]);
    const re = /[0-9]* [0-9a-f]* ([0-3])/;
    const [, stage] = s.match(re) ?? [];
    return stage && stage !== "0";
}

export async function updateIndex(path: string, contents: { data?: string; mode?: string }) {
    let mode: string | undefined;
    let sha: string | undefined;

    if (contents.data === undefined || contents.mode === undefined) {
        const s = await run("git", ["ls-files", "-s", "-z", "--", path]);
        const re = /([0-9]*) ([0-9a-f]*) [0-3]/;
        [, mode, sha] = s.match(re) ?? [];
    }
    if (!mode) {
        mode = "100644";
    }
    if (contents.data !== undefined) {
        sha = await run("git", ["hash-object", "-w", "--stdin"], {
            stdin: contents.data ?? "",
        });
    }
    if (!sha) {
        log("updateIndex: !sha");
        return;
    }
    const cacheInfo = [mode, sha, path].join(",");
    await run("git", ["update-index", "--cacheinfo", cacheInfo]);
}

export async function uncommitFiles(files?: string[]) {
    const repo = await RepositoryInfo.getSelectedRepo();
    if (!repo) {
        return;
    }
    const index = await run("git", ["write-tree"]);
    if (index === "") {
        return;
    }
    await run("git", ["reset", "--mixed", "-q", "HEAD"]);
    if (files) {
        await run("git", ["reset", "-q", "HEAD^", "--", ...files]);
    } else {
        await run("git", ["read-tree", "HEAD^"]);
    }

    await runCommand("stg", ["refresh", "-i"]);
    await run("git", ["read-tree", index]);
}

let stgVersionGetter: Promise<string | null> | null = null;

export function getStGitVersion(opts?: { forceRefresh?: boolean }): Promise<string | null> {
    async function getter(): Promise<string> {
        // It is read when the extension starts, before a repository is selected, and works in any directory
        const result = await run("stg", ["version", "-s"], { cwd: os.homedir() });
        for (const s of result.split("\n")) {
            if (s.startsWith("Stacked Git ")) {
                return s.split("\n")[0].replace("Stacked Git ", "").trim();
            }
            if (s.startsWith("stg ")) {
                return s.replace("stg ", "").trim();
            }
        }
        return "";
    }
    if (!stgVersionGetter || opts?.forceRefresh) {
        stgVersionGetter = getter();
    }
    return stgVersionGetter;
}
