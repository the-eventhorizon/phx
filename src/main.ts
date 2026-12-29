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

import {addCommand} from "./commands/add.js";
import {listCommand} from "./commands/list.js"
import {syncCommand} from "./commands/sync.js";
import {removeCommand} from "./commands/remove.js";
import {cleanupCommand} from "./commands/cleanup.js";
import {dbCommand} from "./commands/db.js";

const HELP = `
phx - Local PHP development environment

Usage:
    phx --help
    phx add <name> <path> --domain <prefix> --type <php|laravel>
    phx list
    phx remove <name>
    phx cleanup [--yes]
    phx db add <project>
    phx db setup <project>
        
Examples:
    phx add my-app ~/Projects/my-app --domain my-app --type laravel
    phx list
    phx remove my-app
    
Domains automatically receive the .loc suffix.
`;

async function main(args: string[] = process.argv.slice(2)): Promise<void> {
    const [command, ...rest] = args;

    try {
        switch (command) {
            case "--help":
            case "-h":
            case undefined:
                console.log(HELP);
                break;

            case "--version":
            case "-v":
                console.log("phx v1.0.0");
                break;

            case "add":
                await addCommand(rest);
                break;

            case "list":
                await listCommand();
                break;

            case "remove":
                await removeCommand(rest);
                break;

            case "sync":
                await syncCommand();
                break;

            case "cleanup":
                await cleanupCommand(rest);
                break;

            case "db":
                await dbCommand(rest);
                break;

            default:
                console.error(`Unknown command: ${command}`);
                console.error("Run 'phx --help' for usage.");
                process.exitCode = 1;

        }
    } catch (error) {
        console.error(
            `Error: ${error instanceof Error ? error.message : String(error)}`,
        );
        process.exitCode = 1;
    }
}

await main();