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

import {execFileSync} from "node:child_process";
import {loadProjects} from "../registry/registry.js";
import Table from "cli-table3";

const DB_HOST = "127.0.0.1";
const DB_PORT = 3306;
const DB_PASSWORD = "db";

interface DatabaseNames {
    database: string;
    username: string;
}

function getDatabaseNames(projectName: string): DatabaseNames {
    const suffix = projectName
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, "_");

    const name = `phx_${suffix}`;

    if (name.length > 32) {
        throw new Error(
            `Generated database name "${name}" is too long. ` +
            "Please use a shorter project name."
        );
    }

    if (!/^[a-z0-9_]+$/.test(name)) {
        throw new Error("Could not generate valid database identifiers.");
    }

    return {
        database: name,
        username: name,
    };
}

function queryMariaDB(sql: string): string {
    return execFileSync(
        "sudo",
        [
            "mariadb",
            "--batch",
            "--skip-column-names",
            "--execute",
            sql,
        ],
        {
            encoding: "utf8",
            stdio: ["inherit", "pipe", "pipe"],
        },
    ).trim();
}

function executeMariaDB(sql: string): void {
    execFileSync(
        "sudo",
        ["mariadb", "--execute", sql],
        {stdio: "inherit"},
    );
}

function sqlString(value: string): string {
    return `'${value.replace(/'/g, "''")}'`;
}

function sqlIdentifier(value: string): string {
    if (!/^[a-zA-Z0-9_]+$/.test(value)) {
        throw new Error("Invalid SQL identifier.");
    }

    return `\`${value}\``
}

async function addDatabaseForProject(projectName: string): Promise<void> {
    const projects = await loadProjects();
    const project = projects[projectName];

    if (!project) {
        throw new Error(
            `Project "${projectName}" is not registered. ` +
            "Run 'phx list' to see registered projects.",
        );
    }

    const {database, username} = getDatabaseNames(project.name);

    console.log(`Setting up MariaDB for "${project.name}"...`);

    queryMariaDB("SELECT VERSION();");

    const databaseCount = queryMariaDB(
        "SELECT COUNT(*) FROM information_schema.schemata " +
        `WHERE schema_name = ${sqlString(database)};`,
    );

    const userCount = queryMariaDB(
        "SELECT COUNT(*) FROM mysql.user " +
        `WHERE User = ${sqlString(username)} ` +
        `AND Host = ${sqlString(DB_HOST)};`,
    );

    if (databaseCount !== "0") {
        throw new Error(
            `Database ${database} already exists. Nothing was changed.`,
        );
    }

    if (userCount !== "0") {
        throw new Error(
            `Database user "${username}"@'${DB_HOST}' already exists. ` +
            "Nothing was changed."
        );
    }

    let databaseCreated = false;
    let userCreated = false;

    try {
        executeMariaDB(
            `CREATE DATABASE ${sqlIdentifier(database)} ` +
            "CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;",
        );
        databaseCreated = true;

        executeMariaDB(
            `CREATE USER ${sqlString(username)}@${sqlString(DB_HOST)} ` +
            `IDENTIFIED BY ${sqlString(DB_PASSWORD)};`,
        );
        userCreated = true;

        executeMariaDB(
            `GRANT ALL PRIVILEGES ON ${sqlIdentifier(database)}.* ` +
            `TO ${sqlString(username)}@${sqlString(DB_HOST)};`,
        );
    } catch (error) {
        console.error(
            "Database setup failed. Attempting cleanup..."
        );

        if (userCreated) {
            try {
                executeMariaDB(
                    `DROP USER ${sqlString(username)}@${sqlString(DB_HOST)};`,
                );
            } catch (cleanupError) {
                console.error(
                    `WARNING: Could not remove user "${username}".`,
                    cleanupError,
                );
            }
        }

        if (databaseCreated) {
            try {
                executeMariaDB(
                    `DROP DATABASE ${sqlIdentifier(database)};`
                );
            } catch (cleanupError) {
                console.error(
                    `WARNING: Could not remove database "${database}".`,
                    cleanupError,
                );
            }
        }
        throw error;
    }

    const table = new Table({
        colWidths: [12, 30],
    })

    table.push(
        ["Database", database],
        ["Username", username],
        ["Password", DB_PASSWORD],
        ["Host", DB_HOST],
        ["Port", DB_PORT],
    );

    console.log("");
    console.log(`MariaDB configured for "${project.name}".`);
    console.log(table.toString());
    console.log("");
    console.log("These credentials are for local development only.");
}

export async function dbCommand(args: string[]): Promise<void> {
    const [action, projectName, ...extra] = args;

    if (extra.length > 0 || !action || !projectName) {
        throw new Error(
            "Usage: phx <add|setup> <project>"
        );
    }

    if (action !== "add" && action !== "setup") {
        throw new Error(
            `Unknown database action "${action}".` +
            "Use 'phx db add <project>' or 'phx db setup <project>'.",
        );
    }

    await addDatabaseForProject(projectName);
}

export {addDatabaseForProject};