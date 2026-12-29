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
    copyFile,
    mkdtemp,
    readFile,
    readdir,
    rm,
} from "node:fs/promises";
import {createInterface} from "node:readline/promises";
import {stdin, stdout} from "node:process";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {loadProjects} from "../registry/registry.js";
import {run} from "../helpers/run.js";

const CONFIG_DIR = "/etc/nginx/phx";
const MANAGED_HEADER = "# Managed by phx";

async function confirmCleanup(): Promise<boolean> {
    if (!stdin.isTTY || !stdout.isTTY) {
        throw new Error("Cleanup needs confirmation. Run interactively or use --yes.");
    }

    const rl = createInterface({input: stdin, output: stdout});

    try {
        const answer = await rl.question("Remove these files and reload Nginx? [y/N] ");

        return answer.trim().toLowerCase() === "y" ||
            answer.trim().toLowerCase() === "yes";
    } finally {
        rl.close();
    }
}

export async function cleanupCommand(args: string[]): Promise<void> {
    if (args.some((arg) => arg !== "--yes")) {
        throw new Error("Usage: phx cleanup [--yes]");
    }

    if (args.filter((arg) => arg === "--yes").length > 1) {
        throw new Error("Usage: phx cleanup [--yes]");
    }

    const projects = await loadProjects();
    const registeredNames = new Set(
        Object.keys(projects).map((name) => `${name}.conf`),
    );

    let configFiles;

    try {
        configFiles = await readdir(CONFIG_DIR, {
            withFileTypes: true,
        });
    } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") {
            console.log("No PHX Nginx config directory exists. Nothing to clean.");
            return;
        }
        throw error;
    }

    const staleConfigs: { name: string; target: string }[] = [];

    for (const file of configFiles) {
        if (!file.isFile() || !file.name.endsWith(".conf") || registeredNames.has(file.name)) {
            continue;
        }

        const target = join(CONFIG_DIR, file.name);
        const contents = await readFile(target, "utf8");

        if(!contents.startsWith(MANAGED_HEADER)) {
            console.warn(`Skipping unmanaged config: ${file.name}`);
            continue;
        }

        staleConfigs.push({ name: file.name, target });
    }

    if (staleConfigs.length === 0) {
        console.log("No stale PHX-managed config files found.");
        return;
    }

    console.log(
        `Found ${staleConfigs.length} stale config file${
            staleConfigs.length === 1 ? "" : "s"
        }:`,
    );

    for (const config of staleConfigs) {
        console.log(`   ${config.name}`);
    }

    if (!args.includes("--yes") && !(await confirmCleanup())) {
        console.log("Cleanup cancelled. No files were changed.");
        return;
    }

    const stagingDir = await mkdtemp(join(tmpdir(), "phx-cleanup-"));
    const removed: { name: string; target: string; backup: string }[] = [];

    try {
        for (let i = 0; i < staleConfigs.length; i++) {
            const config = staleConfigs[i];
            const backup = join(stagingDir, `${i}.conf`);

            await copyFile(config.target, backup);

            removed.push({
                ...config,
                backup,
            });
        }

        const deleted: typeof removed = []

        try {
            for  (const config of removed) {
                 run("sudo", ["rm", "--", config.target]);
                 deleted.push(config);
            }

            run("sudo", ["nginx", "-t"]);
            run("sudo", ["systemctl", "reload", "nginx"]);
        } catch (error) {
            console.error(
                "Cleanup failed. Attempting to restore removed configs...",
            );

            for (const config of [...deleted].reverse()) {
                try {
                    run("sudo", [
                        "install",
                        "-o", "root",
                        "-g", "root",
                        "-m", "0644",
                        config.backup,
                        config.target,
                    ]);
                } catch (restoreError) {
                    console.error(
                        `Could not restore ${config.name}:`, restoreError,
                    );
                }
            }

            try {
                run("sudo", ["nginx", "-t"]);
                run("sudo", ["systemctl", "reload", "nginx"]);
            } catch (restoreError) {
                console.error(
                    "WARNING: Could not validate or reload the restored Nginx configuration.",
                    restoreError,
                );
            }

            throw error;
        }

        console.log(
            `Removed ${removed.length} stale config file${
                removed.length === 1 ? "" : "s"
            }.`,
        );
    } finally {
        await rm(stagingDir, { recursive: true, force: true })
    }
}