/**
 * The SpaceTimeDB databases' names from before the app became Stoliki. Each database keeps its old name as a second
 * name, so old builds, saved settings, AI access links and live rooms still reach it. Saved settings move to the new
 * name (settings.ts), and an identity saved under the old name is used for the new one (multiplayer.ts, scripts/live.ts),
 * so players and agents stay who they were.
 */
export const RENAMED_DATABASES: Readonly<Record<string, string>> = { 'tablecraft-studio': 'stoliki-studio', 'tablecraft-xemar5': 'stoliki-xemar5' };

/** A database's current name: the new one for an old name, any other name as it is. */
export const currentDatabaseName = (database: string) => Object.hasOwn(RENAMED_DATABASES, database) ? RENAMED_DATABASES[database] : database;

/** The names a database had before the rename, if it was renamed. */
export const formerDatabaseNames = (database: string) => Object.keys(RENAMED_DATABASES).filter(name => RENAMED_DATABASES[name] === database);
