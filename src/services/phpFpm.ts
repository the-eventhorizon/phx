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

import {createHash} from "node:crypto";
import {
    access,
    mkdtemp,
    readFile,
    realpath,
    rm,
    writeFile,
} from "node:fs/promises";
import {execFileSync} from "node:child_process";
import {tmpdir} from "node:os";
import {
    dirname,
    isAbsolute,
    join,
    relative,
    sep
} from "node:path";
import {Project} from "../registry/types.js";
import {run} from "../helpers/run.js";

const POOL_DIR = "/etc/php/php-fpm.d";
const MANAGED_HEADER = "; Managed by phx";

interface PoolIdentity {
    username: string;
    poolName: string;
    configPath: string;
    socketPath: string;
}

function getIdentity(project: Project): PoolIdentity {
    const hash = createHash("sha256")
        .update(project.name)
        .digest("hex")
        .slice(0, 12);

    return {
        username: `phx-${hash}`,
        poolName: `phx_${hash}`,
        configPath: join(POOL_DIR, `phx-${hash}.conf`),
        socketPath: `/run/php-fpm/phx-${hash}.sock`,
    };
}

export function getProjectSocketPath(project: Project): string {
    return getIdentity(project).socketPath;
}

function generatePoolConfig(project: Project): string {
    const identity = getIdentity(project);

    return `${MANAGED_HEADER}
; Project: ${project.name}

[${identity.poolName}]
user = ${identity.username}
group = ${identity.username}

listen = ${identity.socketPath}
listen.owner = http
listen.group = http
listen.mode = 0600

pm = ondemand
pm.max_children = 5
pm.process_idle_timeout = 10s
pm.max_requests = 500

clear_env = yes
catch_workers_output = yes
security.limit_extensions = .php
`;
}

function isWithin(parent: string, child: string): boolean {
    const path = relative(parent, child);

    return path === "" ||
        (!isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`));
}

function accountExists(username: string): boolean {
    try {
        const output = execFileSync(
            "getent",
            ["passwd", username],
            {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]},
        );

        const fields = output.trim().split(":");

        if (fields[4] !== "PHX managed by phx") {
            throw new Error(
                `Account "${username}" already exists but is not managed by phx.`
            );
        }

        return true;
    } catch (error) {
        if (
            error instanceof Error &&
            "status" in error &&
            error.status === 2
        ) {
            return false;
        }

        throw error;
    }
}

function ensureAccount(username: string): void {
    if (accountExists(username)) {
        return;
    }

    run("sudo", [
        "useradd",
        "--system",
        "--user-group",
        "--no-create-home",
        "--home-dir", "/nonexistent",
        "--shell", "/usr/bin/nologin",
        "--comment", "PHX managed by phx",
        username,
    ]);
}

function removeAccount(username: string): void {
    if (!accountExists(username)) {
        return;
    }

    run("sudo", ["userdel", username]);
}

function grantAccess(username: string, path: string, permissions: string): void {
    run("sudo", [
        "setfacl",
        "-m",
        `u:${username}:${permissions}`,
        "--",
        path,
    ]);
}

function grantDefaultAccess(
    username: string,
    path: string,
    permissions: string,
): void {
    run("sudo", [
        "find", path, "-type", "d",
        "-exec", "setfacl", "-m",
        `d:u:${username}:${permissions}`,
        "{}",
        "+",
    ]);
}

function revokeAccessIfPresent(
    username: string,
    path: string,
    isDefault = false,
): void {
    const acl = execFileSync(
        "getfacl", ["-cp", "--", path],
        {encoding: "utf8"}
    );

    const entry = isDefault ? `default:user:${username}` : `user:${username}:`;

    if (!acl.split("\n").some((line) => line.startsWith(entry))) {
        return;
    }

    run("sudo", [
        "setfacl", "-x",
        isDefault ? `d:u:${username}` : `u:${username}`,
        "--",
        path,
    ]);
}

async function existingProjectPath(
    projectRoot: string,
    childPath: string,
): Promise<string | null> {
    try {
        const resolved = await realpath(childPath);

        if (!isWithin(projectRoot, resolved)) {
            throw new Error(
                `Refusing to modify permissions outside the project: ${childPath}`,
            );
        }

        return resolved
    } catch (error) {
        if (
            error instanceof Error &&
            "code" in error &&
            error.code === "ENOENT"
        ) {
            return null;
        }

        throw error;
    }
}

async function configureProjectAcl(project: Project): Promise<void> {
    const identity = getIdentity(project);
    const projectRoot = await realpath(project.path);

    if (!isAbsolute(project.path) || projectRoot !== project.path) {
        throw new Error(
            `Project path must be an existing canonical absolute path: ${project.path}`,
        );
    }

    // Allow traversal through parent directories without granting read access to their contents.
    let parent = dirname(projectRoot);

    while (parent !== "/") {
        grantAccess(identity.username, parent, "--x");
        parent = dirname(parent);
    }

    // The PHX user can read the code but cannot modify it.
    run("sudo", [
        "setfacl", "-R", "-m",
        `u:${identity.username}:rX`,
        "--", projectRoot,
    ]);

    // New files and directories remain readable by this project's PHP pool.
    grantDefaultAccess(identity.username, projectRoot, "rX");

    if (project.type !== "laravel") {
        return;
    }

    // Laravel needs these directories to be writable at runtime.
    for (const child of ["storage", "bootstrap/cache"]) {
        const path = await existingProjectPath(
            projectRoot, join(projectRoot, child),
        );

        if (!path) {
            continue;
        }

        run("sudo", [
            "setfacl", "-R", "-m",
            `u:${identity.username}:rwX`,
            "--", path,
        ]);

        grantDefaultAccess(identity.username, path, "rwX");
    }

    // Laravel's default SQLite database needs write access to its file
    // and its containing directory for journal/sidecar files.

    const databaseDir = await existingProjectPath(
        projectRoot, join(projectRoot, "database"),
    );

    if (!databaseDir) {
        return;
    }

    grantAccess(identity.username, databaseDir, "rwx");
    grantDefaultAccess(identity.username, databaseDir, "rwX");

    const sqliteFile = await existingProjectPath(
        projectRoot,
        join(databaseDir, "database.sqlite"),
    );

    if (sqliteFile) {
        grantAccess(identity.username, sqliteFile, "rw");
    }
}

async function revokeProjectAcl(project: Project): Promise<void> {
    const identity = getIdentity(project);
    const projectRoot = await realpath(project.path);

    if (!isAbsolute(project.path) || projectRoot !== project.path) {
        throw new Error(
            `Project path must be an existing canonical absolute path: ${project.path}`,
        );
    }

    // Let setfacl traverse once and remove only this project's named ACLs.
    // Physical traversal prevents changes through symlinks into other paths.
    run("sudo", [
        "setfacl", "-R", "-P",
        "-x", `u:${identity.username}`,
        "-x", `d:u:${identity.username}`,
        "--", projectRoot,
    ]);

    // Remove traversal permissions from parent directories.
    let parent = dirname(projectRoot);

    while (parent !== "/") {
        revokeAccessIfPresent(identity.username, parent);
        parent = dirname(parent);
    }
}

async function installPoolConfig(
    identity: PoolIdentity,
    config: string,
): Promise<void> {
    const stagingDir = await mkdtemp(join(tmpdir(), "phx-fpm-"));
    const stagedConfig = join(stagingDir, "pool.conf");
    const backupConfig = join(stagingDir, "pool.backup");

    let previousConfig: string | null = null;
    let changed = false;

    try {
        try {
            previousConfig = await readFile(identity.configPath, "utf8");

            if (!previousConfig.startsWith(MANAGED_HEADER)) {
                throw new Error(
                    `Refusing to overwrite unmanaged PHP-FPM config: ${identity.configPath}`,
                );
            }
        } catch (error) {
            if (
                error instanceof Error &&
                "code" in error &&
                error.code === "ENOENT"
            ) {
                previousConfig = null;
            } else {
                throw error;
            }
        }

        if (previousConfig === config) {
            return;
        }

        await writeFile(stagedConfig, config, {mode: 0o644});

        if (previousConfig !== null) {
            await writeFile(backupConfig, previousConfig, {mode: 0o600});
        }

        run("sudo", [
            "install", "-o", "root",
            "-g", "root",
            "-m", "0644",
            stagedConfig,
            identity.configPath,
        ]);
        changed = true;

        try {
            run("sudo", ["php-fpm", "--test"]);
            run("sudo", ["systemctl", "reload", "php-fpm"]);
        } catch (error) {
            console.error("PHP-FPM update failed. Restoring its previous config...");

            try {
                if (previousConfig === null) {
                    run("sudo", ["rm", "-f", "--", identity.configPath]);
                } else {
                    run("sudo", [
                        "install", "-o", "root",
                        "-g", "root",
                        "-m", "0644",
                        backupConfig,
                        identity.configPath
                    ]);
                }

                run("sudo", ["php-fpm", "--test"]);
                run("sudo", ["systemctl", "reload", "php-fpm"]);
                changed = false
            } catch (restoreError) {
                console.error(
                    "WARNING: Could not fully restore the previous PHP-FPM configuration.",
                    restoreError
                );
            }
            throw error;
        }
    } finally {
        void changed;
        await rm(stagingDir, {recursive: true, force: true});
    }
}

export async function ensureProjectPool(project: Project): Promise<void> {
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(project.name)) {
        throw new Error(
            `Unsafe project name in registry: ${project.name}`,
        );
    }

    const identity = getIdentity(project);

    ensureAccount(identity.username);
    await configureProjectAcl(project);

    await access(POOL_DIR);

    const config = generatePoolConfig(project);
    await installPoolConfig(identity, config);
}

export async function removeProjectPool(project: Project): Promise<void> {
    const identity = getIdentity(project);
    let originalConfig: string;

    try {
        originalConfig = await readFile(identity.configPath, "utf8");
    } catch (error) {
        if (
            error instanceof Error &&
            "code" in error &&
            error.code === "ENOENT"
        ) {
            return;
        }

        throw error;
    }

    if (!originalConfig.startsWith(MANAGED_HEADER)) {
        throw new Error(
            `Refusing to remove unmanaged PHP-FPM config: ${identity.configPath}`,
        )
    }

    const stagingDir = await mkdtemp(join(tmpdir(), "phx-fpm-remove-"));
    const backupConfig = join(stagingDir, "pool.backup");

    try {
        await writeFile(backupConfig, originalConfig, {mode: 0o600});

        run("sudo", [
            "rm", "--", identity.configPath
        ]);


        try {
            run("sudo", ["php-fpm", "--test"]);
            run("sudo", ["systemctl", "reload", "php-fpm"]);
        } catch (error) {
            console.error(
                "PHP-FPM pool removal failed. Restoring its previous config...",
            );

            try {
                run("sudo", [
                    "install",
                    "-o", "root",
                    "-g", "root",
                    "-m", "0644",
                    backupConfig,
                    identity.configPath,
                ]);

                run("sudo", ["php-fpm", "--test"]);
                run("sudo", ["systemctl", "reload", "php-fpm"]);
            } catch (restoreError) {
                console.error(
                    "WARNING: Could not restore the PHP-FPM pool config.",
                    restoreError
                );
            }
            throw error;
        }
    } finally {
        await rm(stagingDir, {recursive: true, force: true});
    }
}

export async function restoreProjectPool(project: Project): Promise<void> {
    const identity = getIdentity(project);
    const config = generatePoolConfig(project);

    await installPoolConfig(identity, config);
}

export async function removeProjectAccess(project: Project): Promise<void> {
    const identity = getIdentity(project);

    await revokeProjectAcl(project);
    removeAccount(identity.username);
}

export async function restoreProjectResources(
    project: Project,
): Promise<void> {
    const identity = getIdentity(project);

    // Recreate the dedicated account if it was removed.
    ensureAccount(identity.username);

    // Reapply the permissions required by this project.
    await configureProjectAcl(project);

    // Restore the PHP-FPM pool.
    await restoreProjectPool(project);
}