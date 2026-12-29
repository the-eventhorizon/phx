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

import {loadProjects} from "../registry/registry.js";
import Table from "cli-table3";
import * as os from "node:os";

export async function listCommand(): Promise<void> {
    const projects = await loadProjects();
    const entries = Object.values(projects);
    const homedir = os.homedir();

    if (entries.length === 0) {
        console.log("No projects registered yet.");
        return;
    }

    //figure out longest string in path
    const docRoots = entries.map(project => project.docRoot);
    const getLongestString = (arr:string[]): string => {
        return arr.reduce((a,b) => a.length >= b.length ? a : b, "");
    }
    const longestString = getLongestString(docRoots).length;

    const table = new Table({
        head: ["Name", "Domain", "Document Root", "Type"],
        colWidths: [20, 25, longestString + 2, 15],

    });
    for (const project of entries) {
        table.push([project.name, project.domain, project.docRoot.replace(homedir, "~"), project.type]);
    }
    console.log(table.toString());
}