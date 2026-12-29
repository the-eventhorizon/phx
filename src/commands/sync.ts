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

import {copyFile, mkdtemp, readdir, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {loadProjects} from "../registry/registry.js";
import {generateNginxConfig} from "../services/nginx.js";
import {restoreHosts, syncHosts} from "../services/hosts.js";
import {run} from "../helpers/run.js"
import {ensureProjectPool} from "../services/phpFpm.js";

const CONFIG_DIR = "/etc/nginx/phx";

export async function syncCommand(): Promise<void> {
    const projects = await loadProjects();
    const entries = Object.values(projects);
    const originalHosts = await readFile('/etc/hosts', "utf8");
    let hostsUpdateAttempted = false;

    // Validate names before using them in fs paths

    for (const project of entries) {
        if (!/^[a-z0-9][a-z0-9_-]*$/.test(project.name)) {
            throw new Error(`Unsafe project name in registry: ${project.name}`);
        }

        if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(project.domain)) {
            throw new Error(`Unsafe domain in registry: ${project.domain}`);
        }
    }

    const stagingDir = await mkdtemp(join(tmpdir(), "phx-sync-"));
    const backups = new Map<string, string | null>();
    const installed: string[] = [];

    try {
        // render all configs before changing the system
        for (const project of entries) {
            const config = generateNginxConfig(project);
            await writeFile(
                join(stagingDir, `${project.name}.conf`),
                config,
                {mode: 0o644},
            );
        }

        run("sudo", [
            "install", "-d", "-o", "root", "-g", "root", "-m", "0755",
            CONFIG_DIR,
        ]);

        // backup existing configs to roll back changes in case of errors
        for (const project of entries) {
            const target = join(CONFIG_DIR, `${project.name}.conf`);
            const backup = join(stagingDir, `${project.name}.backup`);

            try {
                const existing = await readFile(target, "utf8");

                if (!existing.startsWith("# Managed by phx")) {
                    throw new Error(
                        `Refusing to overwrite ${target}: it is not marked as managed by phx.`,
                    );
                }

                await copyFile(target, backup);
                backups.set(target, backup);
            } catch (error) {
                if (error instanceof Error &&
                    "code" in error &&
                    error.code === "ENOENT"
                ) {
                    backups.set(target, null);
                } else {
                    throw error;
                }
            }
        }

        const registeredNames = new Set(
            entries.map((project) => `${project.name}.conf`),
        );

        const configFiles = await readdir(CONFIG_DIR, {
            withFileTypes: true,
        });

        const staleConfigs: string[] = [];

        for (const file of configFiles) {
            if (
                !file.isFile() ||
                !file.name.endsWith(".conf") ||
                registeredNames.has(file.name)
            ) {
                continue;
            }

            const target = join(CONFIG_DIR, file.name);
            const existing = await readFile(target, "utf8");

            if (existing.startsWith("# Managed by phx")) {
                staleConfigs.push(file.name);
            } else {
                console.warn(
                    `Unmanages config file: ${file.name}`,
                );
            }
        }

        // Ensure each registered project has its own PHP-FPM pool and permissions
        for (const project of entries) {
            await ensureProjectPool(project);
        }

        //install generated files
        for (const project of entries) {
            const target = join(CONFIG_DIR, `${project.name}.conf`);

            run("sudo", [
                "install", "-o", "root", "-g", "root", "-m", "0644",
                join(stagingDir, `${project.name}.conf`),
                target,
            ]);

            installed.push(target);
        }
        hostsUpdateAttempted = true;
        await syncHosts(entries);
        run("sudo", ["nginx", "-t"]);
        run("sudo", ["systemctl", "reload", "nginx"]);

        console.log(`Synced ${entries.length} project${entries.length === 1 ? "" : "s"}.`)

        if (staleConfigs.length > 0) {
            console.warn(
                `${staleConfigs.length} stale config file${
                    staleConfigs.length === 1 ? "" : "s"
                } found. Run 'phx cleanup' to remove them.`
            )
        }
    } catch (error) {
        console.error("Sync failed. Attempting to restore previous configs...");

        for (const target of installed.reverse()) {
            const backup = backups.get(target);

            try {
                if (backup) {
                    run("sudo", [
                        "install", "-o", "root", "-g", "root", "-m", "0644",
                        backup, target,
                    ]);
                } else {
                    run("sudo", ["rm", "-f", target]);
                }
            } catch (rollbackError) {
                console.error( `Rollback failed for ${ target}:`, rollbackError);
            }
        }

        if (hostsUpdateAttempted) {
            try {
                await restoreHosts(originalHosts);
                console.log("Restored /etc/hosts.");
            } catch (restoreError) {
                console.error("Could not restore /etc/hosts:", restoreError);
            }
        }

        // validate restored config
        try {
            run("sudo", ["nginx", "-t"]);
        } catch {
            console.error(
                "WARNING: Nginx config is still invalid. Do not reload Nginx."
            );
        }
        throw error;
    } finally {
        await rm(stagingDir, { recursive: true, force: true });
    }
}
