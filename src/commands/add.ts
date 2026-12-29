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

import {basename, isAbsolute, join, relative, resolve, sep} from "node:path";
import {access, realpath, readdir} from "node:fs/promises";
import {createInterface} from "node:readline/promises";
import type {Project, ProjectType} from "../registry/types.js";
import {addProject, removeProject} from "../registry/registry.js";
import {syncCommand} from "./sync.js";
import {validateName} from "../helpers/validateName.js";
import {getOption} from "../helpers/getOption.js";
import {validateDomainPrefix} from "../helpers/validateDomainPrefix.js";
import Table from "cli-table3";
import {addDatabaseForProject} from "./db.js";
import {execFileSync} from "node:child_process";
import {run} from "../helpers/run.js";


async function askYesNo(question: string): Promise<boolean> {
    const rl = createInterface({
        input: process.stdin,
        output: process.stdout,
    });

    try {
        const answer = (await rl.question(question)).trim().toLowerCase();

        return answer === "y" || answer === "yes";
    } finally {
        rl.close();
    }
}

async function offerLaravelInstall(type: ProjectType, projectPath: string): Promise<void> {
    if (type !== "laravel") {
        return;
    }

    try {
        await access(join(projectPath, "artisan"));
        return;
    } catch {
        //
    }

    const entries = await readdir(projectPath);

    if (entries.length > 0) {
        console.warn(
            "Laravel was selected, but no artisan file was found and the project directory is not empty.",
        );
        console.warn(
            "Skipping installation to avoid overwriting existing files."
        );
        return;
    }

    const install = await askYesNo(
        "Laravel does not appear to be installed. " +
        "Install Laravel here? [y/N]: ",
    );

    if (!install) {
        console.log("Skipped Laravel installation.");
        return;
    }

    console.log("Installing Laravel...");

    try {
        run("composer", [
            "create-project", "laravel/laravel", projectPath,
        ]);
    } catch (error) {
        console.error(
            "Laravel installation failed. The project was not registered."
        );

        if (error instanceof Error) {
            console.error(error.message);
        }

        throw new Error(
            "Aborting phx add because Laravel installation failed."
        );
    }

    console.log("Laravel installation completed");
}

export async function addCommand(args: string[]): Promise<void> {
    const positional: string[] = [];

    for (let i = 0; i < args.length; i++) {
        if (args[i] === "--domain" || args[i] === "--root" || args[i] === "--type") {
            i++;
            continue;
        }

        positional.push(args[i])
    }

    const currentDirectory = process.cwd()
    const directoryName = basename(currentDirectory)

    let name = positional[0];
    const rawPath = positional[1] ?? currentDirectory;
    let domainPrefix = getOption(args, "--domain");
    const typeOption = getOption(args, "--type");

    if (typeOption && typeOption !== "php" && typeOption !== "laravel") {
        throw new Error(
            `Unkown project type "${typeOption}". Use "php" or "laravel".`,
        );
    }
    let type: ProjectType = typeOption === "laravel" ? "laravel" : "php";

    if (!name || !domainPrefix || !typeOption) {
        const rl = createInterface({
            input: process.stdin,
            output: process.stdout,
        });

        try {
            if (!name) {
                const answer = (
                    await rl.question(`Project name [${directoryName}]: `)
                ).trim();

                name = answer || directoryName;
            }

            if (!domainPrefix) {
                const answer = (
                    await rl.question(`Domain prefix [${name}]: `)
                ).trim();

                domainPrefix = answer || name;
            }

            if (!typeOption) {
                const answer = (
                    await rl.question("Project type (php/laravel) [php]: ")
                ).trim().toLowerCase()

                type = (answer || "php") as ProjectType;

                if (type !== "php" && type !== "laravel") {
                    throw new Error(
                        `Unknown project type "${answer}". Use "php" or "laravel".`,
                    );
                }
            }
        } finally {
            rl.close();
        }
    }

    if (!name || !domainPrefix) {
        throw new Error("Project name and domain prefix are required.")
    }

    validateName(name);
    validateDomainPrefix(domainPrefix);

    const absolutePath = resolve(rawPath);
    await access(absolutePath);

    const projectPath = await realpath(absolutePath);
    await offerLaravelInstall(type, projectPath);

    const customRoot = getOption(args, "--root");
    let docRoot: string;

    if (customRoot) {
        docRoot = await realpath(join(projectPath, customRoot));
    } else if (type === "laravel") {
        docRoot = join(projectPath, "public");

        try {
            await access(docRoot);
        } catch {
            console.warn(
                "Warning: Laravel's public/ directory does not exist yet."
            );
        }
    } else {
        docRoot = projectPath;
    }

    const pathFromProject = relative(projectPath, docRoot);

    if (
        isAbsolute(pathFromProject) ||
        pathFromProject === ".." ||
        pathFromProject.startsWith(`..${sep}`)
    ) {
        throw new Error(
            "Document root must be inside the project directory.",
        );
    }

    const project: Project = {
        name,
        domain: `${domainPrefix}.loc`,
        path: projectPath,
        type,
        docRoot,
        createdAt: new Date().toISOString(),
    };

    await addProject(project);
    try {
        await syncCommand();
    } catch (error) {
        try {
            await removeProject(name);
        } catch (rollbackError) {
            console.error(
                `WARNING: Could not rollback registration for "${name}".`, rollbackError,
            );
        }
        throw error;
    }

    const table = new Table({
        colWidths: [20, project.docRoot.length + 2],
    })
    table.push(
        ["Domain", project.domain],
        ["Path", project.path],
        ["Document Root", project.docRoot]
    );
    console.log("");
    console.log(`Registered ${name}`)
    console.log(table.toString());

    if (await askYesNo("\nSet up a MariaDB database for this project? [y/N]: ")) {
        await addDatabaseForProject(name);
    } else {
        console.log("Skipped database setup.")
    }
}