# phx

`phx` is a CLI for managing local PHP and Laravel development sites with Nginx.
It keeps a project registry, creates isolated PHP-FPM pools and Unix sockets,
generates Nginx virtual hosts, updates `/etc/hosts`, and can provision a local
MariaDB database for each project.

Registered projects are available at `http://<domain-prefix>.loc`.

## Features

- PHP and Laravel project support
- Automatic `.loc` domain setup
- Dedicated PHP-FPM account, pool, socket, and filesystem ACLs per project
- Generated Nginx configuration for each project
- Laravel `public/`, `storage/`, `bootstrap/cache/`, and SQLite access support
- MariaDB database and local-development credentials
- Registry sync and cleanup for stale PHX-managed Nginx configurations
- Safe validation and rollback for Nginx, hosts, PHP-FPM, and project removal

## Requirements

- Linux with `systemctl`
- Nginx
- PHP-FPM
- Node.js and npm
- A working `sudo` configuration
- `useradd`, `userdel`, `setfacl`, `getfacl`, `getent`, `install`, and `php-fpm`
- MariaDB and the `mariadb` CLI for database setup
- Composer for automatic Laravel installation

PHX currently assumes an Arch-like PHP-FPM layout:

- PHP-FPM pool directory: `/etc/php/php-fpm.d`
- PHP-FPM service: `php-fpm`
- Nginx service: `nginx`
- Nginx worker user/group: `http`

These paths and service names are used directly by the implementation. They must
be adapted in `src/services/phpFpm.ts` and the related service code for a
different Linux layout.

## Installation

From a checkout:

```sh
npm install
npm run build
npm link
```

`npm link` makes `phx` available on your PATH. To run without linking, use:

```sh
node dist/main.js --help
```

Add the following inside the `http` block of your Nginx configuration, commonly
`/etc/nginx/nginx.conf`:

```nginx
include /etc/nginx/phx/*.conf;
```

PHX creates `/etc/nginx/phx` as needed. Nginx listens on `127.0.0.1:80`, and
generated `.loc` host entries resolve to `127.0.0.1`.

## Quick start

```sh
phx add my-app ~/Projects/my-app --domain my-app --type php
phx list
phx sync
```

Open `http://my-app.loc`.

## Usage

```sh
phx --help
phx --version

phx add [name] [path] --domain <prefix> --type <php|laravel> [--root <relative-path>]
phx list
phx sync
phx remove [name]
phx cleanup [--yes]
phx db add <project>
phx db setup <project>
```

### Add a project

```sh
phx add shopping-list ~/Projects/shopping-list \
  --domain shopping-list \
  --type php
```

Missing project name, path, domain, or type values are requested interactively.
The project name and domain prefix must satisfy these rules:

- Name: start with a lowercase letter or number; then use lowercase letters,
  numbers, hyphens, or underscores
- Domain prefix: use lowercase letters, numbers, and hyphens
- `.loc` is appended to the domain prefix automatically

The project path must exist. A PHP project's document root is the project
directory unless `--root` is provided. A Laravel project's default document root
is `public/`. The selected document root must remain inside the project
directory.

```sh
phx add storefront ~/Projects/storefront \
  --domain shop \
  --type laravel \
  --root public
```

For Laravel, PHX checks for an `artisan` file. If the directory is empty, it may
offer to install Laravel with:

```sh
composer create-project laravel/laravel <project-directory>
```

Existing non-Laravel-looking directories are not overwritten.

After registration, PHX generates Nginx and PHP-FPM resources and can offer to
create a MariaDB database:

```sh
phx db add shopping-list
# Equivalent alias:
phx db setup shopping-list
```

PHX creates:

```text
Database: phx_<project-name>
Username: phx_<project-name>
Password: db
Host:     127.0.0.1
Port:     3306
```

These credentials are intended only for local development. Database setup does
not overwrite an existing database or user.

### List projects

```sh
phx list
```

This shows each project's name, domain, document root, and type.

### Synchronize projects

```sh
phx sync
```

`sync` rebuilds registered Nginx configurations, ensures PHP-FPM accounts and
pools exist, reconciles the PHX-managed section of `/etc/hosts`, validates
Nginx, and reloads Nginx.

Stale PHX-managed Nginx configurations are reported but not removed.

### Remove a project

```sh
phx remove shopping-list
```

`phx remove` can also infer a project from the current directory or prompt for a
registered project.

Removal deletes the registry entry, Nginx configuration, `/etc/hosts` entry,
PHP-FPM pool, and dedicated PHP-FPM account. It then validates and reloads
Nginx and PHP-FPM. Failures attempt to restore previous resources.

### Clean up stale Nginx configs

```sh
phx cleanup
```

Cleanup lists stale PHX-managed config files and asks for confirmation before
removing them. For non-interactive use, pass `--yes`:

```sh
phx cleanup --yes
```

Unmanaged Nginx configs are left untouched.

## Project data

The registry is stored at `~/.config/phx/projects.json`. Generated Nginx
configurations are stored in `/etc/nginx/phx/`.

Each project also receives:

- a system account with a generated name beginning with `phx-`
- a PHP-FPM pool under `/etc/php/php-fpm.d/`
- a Unix socket under `/run/php-fpm/`
- a dedicated Nginx access and error log under `/var/log/nginx/`
- filesystem ACLs allowing the PHP-FPM account to read project files

PHX-managed `/etc/hosts` entries are kept between:

```text
# BEGIN PHX MANAGED
# END PHX MANAGED
```

## License

phx is free software licensed under the GNU General Public License version 3
or later (GPL-3.0-or-later).

See [COPYING](./COPYING) for the complete license text.

Copyright © 2026 Elizabeth Güttler.
