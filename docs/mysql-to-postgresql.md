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
  If anything fails, nothing is copied and the tables stay empty.

Stored passwords of users and the encrypted invitation and bot provider secrets are copied
as they are. Keep `invites.encryptionKey`, `bots.encryptionKey` and the rest of the
configuration unchanged, or the copied secrets cannot be read.

The copy reads each table into memory at once, which is fine for the size of a management
database (users, rooms, meetings).

## Steps

1. Make a backup of the MySQL or MariaDB database, for example with `mysqldump` or
   `mariadb-dump`.
2. Create an empty PostgreSQL database (PostgreSQL 18 is what edumeet-docker uses), for
   example:
   ```
   docker run --name edumeet-db -p 127.0.0.1:5432:5432 \
     -e POSTGRES_PASSWORD=<password> -e POSTGRES_DB=edumeet -d postgres:18-alpine
   ```
   The user the management server connects as has to own the database: from PostgreSQL 15
   on, other users may not create tables in it.
3. Stop the management server, so nothing changes during the copy. Choose a quiet time:
   until step 6 nobody can sign in, and the room servers cannot load managed rooms.
4. Run the copy with the management server's configuration unchanged, from the server's
   directory:
   ```
   yarn db:mysql-to-postgres
   ```
   In a container, start a one-off container of the management server image without its
   entrypoint (it would migrate and start the server):
   ```
   docker compose run --rm --no-deps --entrypoint "" edumeet-management-server yarn db:mysql-to-postgres
   ```
   Enter the URL of the new database when asked, for example
   `postgres://postgres:<password>@<host>:5432/edumeet`. It is not shown while you type.
   Write special characters of the password percent-encoded, for example `@` as `%40` and
   `/` as `%2F`.
   The copy prints each table with its number of rows and ends with `Done`.
5. Point the configuration at PostgreSQL:
   ```json
   "postgresql": {
   	"client": "pg",
   	"connection": "postgres://postgres:<password>@<host>:5432/edumeet"
   }
   ```
6. Start the management server. The deprecation warning is gone. Sign in to the admin
   pages and open a room to check.

Keep the backup of MySQL or MariaDB until you are sure everything works.

## If the copy stops

The copy prints why. Common reasons:

- **"The PostgreSQL database is not empty"**: give a new database, or drop and create the
  database again (also after a failed copy, which leaves the empty tables behind).
- **"not on the same migrations"**: the MySQL or MariaDB database is older than the
  management server. Start the server once on it (it migrates at startup) or run
  `yarn migrate`, then copy again.
- **An error on a row**: a value does not fit PostgreSQL, for example user roles that are not
  a JSON list, or a text with a NUL character. The message names the table, the column and the
  row's id. Correct that row in MySQL or MariaDB, then copy again into a new database.
