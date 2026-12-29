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

export function validateName(name: string): void {
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(name)) {
        throw new Error(
            "Project names must start with a lowercase letter or number and contain only lowercase letters, numbers, hyphens or underscores.",
        );
    }
}