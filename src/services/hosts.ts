/*
 * phx - CLI for managing local PHP development sites
 * Copyright © 2026 Elizabeth Güttler
 *
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, version 3.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the LICENSE file for details.
 */

import {
    mkdtemp,
    readFile,
    rm,
    writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../helpers/run.js"
import type { Project } from "../registry/types.js";

const HOSTS_FILE = "/etc/hosts";
const BEGIN = "# BEGIN PHX MANAGED";
const END = "# END PHX MANAGED";


function generateBlock(projects: Project[]): string {
    if (projects.length === 0) {
        return "";
    }

    const lines = projects
        .slice()
        .sort((a, b) => a.domain.localeCompare(b.domain))
        .map((project) => {
            if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9-]+)+$/.test(project.domain)) {
                throw new Error(`Invalid project domain: ${project.domain}`);
            }

            return `127.0.0.1 ${project.domain}`;
        });
    return [BEGIN, ...lines, END].join("\n");
}

function updateManagedBlock(content: string, block: string): string {
    const beginCount = content.split(BEGIN).length - 1;
    const endCount = content.split(END).length - 1;

    if (beginCount !== endCount || beginCount > 1) {
        throw new Error(
            "The PHX-managed block in /etc/hosts is malformed or duplicated. Fix it manually before syncing.",
        );
    }
    let result = content;

    if (beginCount === 1) {
        const start = result.indexOf(BEGIN);
        const finish = result.indexOf(END);

        if (finish < start) {
            throw new Error("The PHX-managed block has its markers in the wrong order.");
        }

        const afterEnd = finish + END.length;
        result = result.slice(0, start) + result.slice(afterEnd);
    }

    result = result.trimEnd();

    if(block) {
        result += `${result ? "\n\n" : ""}${block}`;
    }

    return `${result}\n`;
}

export async function syncHosts(projects: Project[]): Promise<void> {
    const original = await readFile(HOSTS_FILE, "utf8");
    const block = generateBlock(projects);
    const updated = updateManagedBlock(original, block);

    if (updated === original) {
        console.log("/etc/hosts is already up to date");
        return;
    }
    const stagingDir = await mkdtemp(join(tmpdir(), "phx-hosts-"));
    const stagedFile = join(stagingDir, "hosts");

    try {
        await writeFile(stagedFile, updated, { mode: 0o644 });
        run("sudo", [
            "install",
            "-o", "root",
            "-g", "root",
            "-m", "0644",
            stagedFile,
            HOSTS_FILE,
        ]);

        console.log("Updated /etc/hosts.")
    } finally {
        await rm(stagingDir, { recursive: true, force: true });
    }
}

export async function restoreHosts(content: string): Promise<void> {
    const stagingDir = await mkdtemp(join(tmpdir(), "phx-hosts-"));
    const stagedFile = join(stagingDir, "hosts");
    try {
        await writeFile(stagedFile, content, {mode: 0o644});
        run("sudo", [
            "install",
            "-o", "root",
            "-g", "root",
            "-m", "0644",
            stagedFile,
            HOSTS_FILE,
        ]);
    } finally {
        await rm(stagingDir, { recursive: true, force: true });
    }
}