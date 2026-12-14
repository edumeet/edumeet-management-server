# Moving from MySQL or MariaDB to PostgreSQL

MySQL and MariaDB support is deprecated and will be removed in a release in 2027.
A management server on MySQL or MariaDB logs this at startup. `yarn db:mysql-to-postgres`
copies its database to PostgreSQL. Do the move while your release still supports MySQL and
MariaDB: the copy needs the same management server version on both sides.

## What the copy does

- It reads the database in the configuration (the `postgresql` section with `client` set
  to `mysql` or `mysql2`). It does not change that database.
- It asks for the URL of the PostgreSQL database and refuses a database that is not empty.
- It creates the tables in PostgreSQL with the management server's migrations, then copies
  every table in one transaction: booleans stored as `1`/`0` become `true`/`false`, lists
  stored as JSON (user roles, media node regions) become PostgreSQL lists, and each id
  sequence continues after the highest copied id.
- It commits only when every table has as many rows in PostgreSQL as in MySQL or MariaDB.
  If anything fails, nothing is copied: the database then holds only what a new installation
  has (the tables, the default admin account and the permissions). Do not point a management
  server at it; drop the database and create it again before the next try.

Stored passwords of users and the encrypted invitation and bot provider secrets are copied
as they are. Keep `invites.encryptionKey`, `bots.encryptionKey` and the rest of the
configuration unchanged, or the copied secrets cannot be read.

The copy reads each table into memory at once, which is fine for the size of a management
database (users, rooms, meetings).

## Before you start

The copy reads from MySQL or MariaDB and writes to PostgreSQL at the same time. While it
runs:

- **Both databases are running.** Stop only the management server, not MySQL or MariaDB.
- **Both are reachable from where the copy runs**, under the addresses as seen from there:
  MySQL or MariaDB through the `postgresql` section of the configuration, as the
  management server reaches it, and PostgreSQL through the URL you enter. Inside a container,
  `localhost` and `127.0.0.1` are the container itself, not the host.
- **The copy runs with the management server's code, in the version the database is on**:
  the server's directory (after `yarn install --immutable`), or the image of the running
  management server, which has everything it needs.

## Steps

1. Make a backup of the MySQL or MariaDB database, for example with `mysqldump` or
   `mariadb-dump`.
2. Create an empty PostgreSQL database (PostgreSQL 18 is what edumeet-docker uses), for
   example:
   ```
   docker run --name edumeet-db -p 127.0.0.1:5432:5432 \
     -e POSTGRES_PASSWORD=<password> -e POSTGRES_DB=edumeet -d postgres:18-alpine
   ```
   This publishes PostgreSQL on the host only, which suits a copy run from the server's
   directory on that host. For a copy in a container (step 4), run PostgreSQL in the same
   Docker network as the management server instead, for example as a service of the same
   compose project, so the copy reaches it by its service name.
   The user the management server connects as has to own the database: from PostgreSQL 15
   on, other users may not create tables in it.
3. Stop the management server, so nothing changes during the copy; MySQL or MariaDB and
   PostgreSQL keep running. With docker compose:
   ```
   docker compose stop edumeet-management-server
   ```
   Choose a quiet time: until step 6 nobody can sign in, and the room servers cannot load
   managed rooms.
4. Run the copy with the management server's configuration unchanged, from the server's
   directory:
   ```
   yarn db:mysql-to-postgres
   ```
   In a container, start a one-off container of the management server image without its
   entrypoint (it would migrate and start the server). An edumeet-docker installation uses
   this form: its compose file adds a migration of its own (the admin password) that a
   checkout of the management server does not have, so a copy from a checkout stops with
   "not on the same migrations":
   ```
   docker compose run --rm --no-deps --entrypoint "" edumeet-management-server yarn db:mysql-to-postgres
   ```
   Enter the URL of the new database when asked, for example
   `postgres://postgres:<password>@<host>:5432/edumeet`. It is not shown while you type.
   `<host>` is PostgreSQL as seen from where the copy runs: `localhost` from the server's
   directory on the database host, the service name (for example `edumeet-db`) in a container.
   Write special characters of the password percent-encoded, for example `@` as `%40` and
   `/` as `%2F`.
   The copy prints each table with its number of rows and ends with `Done`.
5. Point the configuration at PostgreSQL, with the address as the management server reaches
   it (the same as in step 4 when the copy ran where the server runs):
   ```json
   "postgresql": {
   	"client": "pg",
   	"connection": "postgres://postgres:<password>@<host>:5432/edumeet"
   }
   ```
6. Start the management server (with docker compose: `docker compose up -d edumeet-management-server`).
   The deprecation warning is gone. Sign in to the admin pages and open a room to check.

Keep the backup of MySQL or MariaDB until you are sure everything works.

## What changes after the move

**E-mail addresses of accounts are compared with case.** MySQL and MariaDB compare text
without case by default, PostgreSQL with case. Where the management server looks an account
up by its stored address, an address in another spelling than the stored one no longer
matches:

- sign-in with a password;
- `yarn set-password`;
- adding a person by address in the admin pages: room owners, user roles of a room, and a
  meeting attendee who has an account;
- sign-in through an identity provider when the account is found by its address instead of
  the provider's id for the person, which happens after that id has changed. If the provider
  sends another spelling, no account is found and a second one is created.

Meeting attendees and their replies are not affected: they are stored and compared in lower
case on both databases.

Before the move, list the addresses that are not in lower case and correct them, or tell
those users:

```sql
select id, email from users where cast(email as binary) <> cast(lower(email) as binary);
```

After the move, the same list on PostgreSQL:

```sql
select id, email from users where email <> lower(email);
```

Correcting the address lasts for password accounts. An account of an identity provider gets
the provider's spelling back at each sign-in; it is found by the provider's id, so that does
no harm.

## If the copy stops

The copy prints why. Common reasons:

- **"The PostgreSQL database is not empty"**: give a new database, or drop and create the
  database again (also after a failed copy, which leaves what a new installation has behind).
- **"not on the same migrations"**: the MySQL or MariaDB database is older than the
  management server. Start the server once on it (it migrates at startup) or run
  `yarn migrate`, then copy again. With edumeet-docker, run the copy in the container
  (step 4): the database has a migration that only the container has.
- **An error on a row**: a value does not fit PostgreSQL, for example user roles that are not
  a JSON list, or a text with a NUL character. The message names the table, the column and the
  row's id. Correct that row in MySQL or MariaDB, then copy again into a new database.
