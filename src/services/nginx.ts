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

import type {Project} from "../registry/types.js";
import {getProjectSocketPath} from "./phpFpm.js";

function escapeNginxString(value: string): string {
    // Reject characters that could break out of a quoted Nginx string
    if (/["'{}\r\n;]/.test(value)) {
        throw new Error(`Unsafe character in Nginx value: ${value}`);
    }

    return value;
}

export function generateNginxConfig(project: Project): string {
    const domain = escapeNginxString(project.domain);
    const root = escapeNginxString(project.docRoot);
    const name = escapeNginxString(project.name);

    return `# Managed by phx - do not edit manually.
server {
    listen 127.0.0.1:80;
    server_name ${domain};
    
    root "${root}";
    index index.php index.html;
    
    access_log /var/log/nginx/${name}.access.log;
    error_log /var/log/nginx/${name}.error.log;
    
    location / {
        try_files $uri $uri/ /index.php?$query_string;
    }
    
    location ~ \\.php$ {
        try_files $uri =404;
        
        include fastcgi.conf;
        fastcgi_pass unix:${getProjectSocketPath(project)};
    }
    
    location ~ /\\.(?!well-known).*  {
        deny all;
    }
}
`;
}