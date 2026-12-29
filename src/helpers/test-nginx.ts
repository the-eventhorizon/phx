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

import { loadProjects } from "../registry/registry.js";
import { generateNginxConfig} from "../services/nginx.js";

const projects = await loadProjects();

for (const project of Object.values(projects)) {
    console.log(`\n# ${project.name}`);
    console.log(generateNginxConfig(project));
}