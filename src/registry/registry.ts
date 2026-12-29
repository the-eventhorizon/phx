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

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { Project, ProjectRegistry } from "./types.js";

const REGISTRY_PATH = join(
    homedir(),
    ".config",
    "phx",
    "projects.json",
);

async function ensureRegistryDirectory(): Promise<void> {
    await mkdir(dirname(REGISTRY_PATH), {
        recursive: true,
        mode: 0o700,
    });
}

export async function loadProjects(): Promise<ProjectRegistry> {
    await ensureRegistryDirectory();

    try {
        const content = await readFile(REGISTRY_PATH, "utf8");
        const parsed: unknown = JSON.parse(content);

        if (
            typeof parsed !== "object" ||
            parsed === null ||
            Array.isArray(parsed)
        ) {
            throw new Error("Registry must contain a JSON object.");
        }
        const projects = parsed as ProjectRegistry;
        for (const project of Object.values(projects)) {
            project.type ??= "php"
        }

        return projects;
    } catch (error) {
        if (
            error instanceof Error &&
            "code" in error &&
            error.code === "ENOENT"
        ) {
            return {};
        }
        throw error;
    }
}

export async function saveProjects(
    projects: ProjectRegistry,
): Promise<void> {
    await ensureRegistryDirectory();

    const tempPath = `${REGISTRY_PATH}.tmp`;

    await writeFile(
        tempPath,
        `${JSON.stringify(projects, null, 2)}\n`,
        { encoding: "utf8", mode: 0o600 },
    );

    await rename(tempPath, REGISTRY_PATH);
}

export async function addProject(project: Project): Promise<void> {
    const projects = await loadProjects();

    if (projects[project.name]) {
        throw new Error(`Project "${project.name}" already exists.`);
    }

    const duplicateDomain = Object.values(projects).find(
        (existing) => existing.domain === project.domain,
    );

    if (duplicateDomain) {
        throw new Error(
            `Domain "${project.domain}" is already assigned to "${duplicateDomain.name}."`,
        );
    }

    projects[project.name] = project;
    await saveProjects(projects);
}

export async function removeProject(name: string): Promise<Project> {
    const projects = await loadProjects();
    const project = projects[name];

    if (!project) {
        throw new Error(`Project "${name}" does not exist.`);
    }

    delete projects[name];
    await saveProjects(projects);

    return project;
}