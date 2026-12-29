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

export function getOption(args: string[], option: string): string | undefined {
    const index = args.indexOf(option);

    if (index === -1) {
        return undefined;
    }

    const value = args[index + 1];

    if (!value || value.startsWith("--")) {
        throw new Error(`Option "${option}" requires a value.`);
    }
    return value;
}