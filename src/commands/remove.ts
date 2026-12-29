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
import {tmpdir} from "node:os";
import {isAbsolute, join, relative, resolve, sep} from "node:path";
import {createInterface} from "node:readline/promises";
import {run} from "../helpers/run.js"
import {addProject, loadProjects, removeProject} from "../registry/registry.js";
import {restoreHosts, syncHosts} from "../services/hosts.js";
import Table from "cli-table3";
import {Project, ProjectRegistry} from "../registry/types.js";
import {
    removeProjectAccess,
    removeProjectPool,
    restoreProjectResources
} from "../services/phpFpm.js";

const CONFIG_DIR = "/etc/nginx/phx";

function isEnoent(error: unknown): boolean {
    return (
        error instanceof Error &&
        "code" in error &&
        error.code === "ENOENT"
    );
}

function findProjectFromDirectory(
    cwd: string,
    projects: ProjectRegistry
): Project | undefined {
    const matches = Object.values(projects).filter((project) => {
        const projectPath = resolve(project.path);
        const pathFromProject = relative(projectPath, cwd);

        return (
            pathFromProject === "" ||
            (
                !isAbsolute(pathFromProject) &&
                pathFromProject !== ".." &&
                !pathFromProject.startsWith(`..${sep}`)
            )
        );
    });

    return matches.sort(
        (a, b) => resolve(b.path).length - resolve(a.path).length,
    )[0];
}

export async function removeCommand(args: string[]): Promise<void> {
    const [providedName, ...extraArgs] = args;

    if (extraArgs.length > 0) {
        throw new Error("Usage: phx remove [name]");
    }

    const projects = await loadProjects();
    const projectEntries = Object.values(projects);

    if (projectEntries.length === 0) {
        console.log("No registered projects to remove.");
        return;
    }

    let name = providedName;

    if (!name) {
        const currentProject = findProjectFromDirectory(
            process.cwd(),
            projects,
        );

        if (currentProject) {
            name = currentProject.name;
            console.log(`Detected project "${name}" from the current directory.`);
        } else {
            const rl = createInterface({
                input: process.stdin,
                output: process.stdout,
            });

            try {
                const table = new Table({
                    head: ["#", "Name", "Domain"],
                    colWidths: [5, 20, 25],
                });
                projectEntries.forEach((project, index) => {
                    table.push([
                        index + 1,
                        project.name,
                        project.domain,
                    ]);
                });
                console.log("Registered projects:")
                console.log(table.toString())

                const answer = (
                    await rl.question("Project to remove (number or name): ")
                ).trim();

                if (!answer) {
                    throw new Error("No project selected.");
                }

                const selectedByNumber = /^\d+$/.test(answer)
                    ? projectEntries[Number(answer) - 1]
                    : undefined;

                const selectedByName = projects[answer];

                const selected = selectedByNumber ?? selectedByName;

                if (!selected) {
                    throw new Error(`Unknown project selection: "${answer}".`);
                }

                name = selected.name;
            } finally {
                rl.close();
            }
        }
    }
     if (!/^[a-z0-9][a-z0-9_-]*$/.test(name)) {
         throw new Error(`Invalid project name: ${name}`);
     }

     const project = projects[name]

    if (!project) {
        throw new Error(`Project "${name}" is not registered.`);
    }

    const originalHosts = await readFile("/etc/hosts", "utf8");
    const target = join(CONFIG_DIR, `${name}.conf`);
    let originalConfig: string | null;

    try {
        originalConfig = await readFile(target, "utf8");

        if (!originalConfig.startsWith("# Managed by phx")) {
            throw new Error(
                `Refusing to remove ${target}: it is not marked as managed by phx.`,
            );
        }
    } catch (error) {
        if (isEnoent(error)) {
            originalConfig = null;
        } else {
            throw error;
        }
    }

    const stagingDir = await mkdtemp(join(tmpdir(), "phx-remove-"));
    const nginxBackup = join(stagingDir, `${name}.conf`);
    let registryRemoved = false;
    let configRemoved = false;
    let poolRemovalAttempted = false;

    try {
        if (originalConfig !== null) {
            await writeFile(nginxBackup, originalConfig, {mode: 0o600});
        }

        await removeProject(name);
        registryRemoved = true;

        const remainingProjects = Object.values(await loadProjects());
        await syncHosts(remainingProjects);

        if (originalConfig !== null) {
            run("sudo", ["rm", "-f", target]);
            configRemoved = true;
        }

        poolRemovalAttempted = true;
        await removeProjectPool(project);
        await removeProjectAccess(project);

        run("sudo", ["nginx", "-t"]);
        run("sudo", ["systemctl", "reload", "nginx"]);

        const table = new Table({
            colWidths: [20, project.docRoot.length + 2],
        })
        table.push(
            ["Domain", project.domain],
            ["Path", project.path],
            ["Document Root", project.docRoot]
        )
        console.log("");
        console.log(`Removed ${name}`);
        console.log(table.toString());

    } catch (error) {
        console.error("Removal failed. Attempting to roll back...");

        if (configRemoved && originalConfig !== null) {
            try {
                run("sudo", [
                    "install",
                    "-o", "root",
                    "-g", "root",
                    "-m", "0644",
                    nginxBackup,
                    target,
                ]);
            } catch (rollbackError) {
                console.error("WARNING: Could not restore the Nginx config:", rollbackError);
            }
        }

        if(poolRemovalAttempted) {
            try {
                await restoreProjectResources(project);
            } catch (rollbackError) {
                console.error(
                    "Warning: Could not restore the PHP-FPM pool:",
                    rollbackError
                );
            }
        }

        if (registryRemoved) {
            try {
                const current = await loadProjects();

                if (!current[name]) {
                    await addProject(project);
                }
            } catch (rollbackError) {
                console.error("WARNING: Could not restore the project registry:", rollbackError);
            }
        }

        try {
            await restoreHosts(originalHosts);
        } catch (restoreError) {
            console.error("WARNING: Could not restore the hosts file:", restoreError);
        }

        try {
            run("sudo", ["nginx", "-t"]);
            run("sudo", ["systemctl", "reload", "nginx"]);
        } catch (rollbackError) {
            console.error(
                "WARNING: Could not validate or reload Nginx after rollback:",
                rollbackError,
            );
        }

        throw error;
    } finally {
        await rm(stagingDir, {recursive: true, force: true});
    }
}
