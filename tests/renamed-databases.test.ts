import { describe, expect, it } from 'vitest';
import { currentDatabaseName, formerDatabaseNames } from '../src/renamedDatabases';
import { parseSettings } from '../src/settings';

describe('SpaceTimeDB databases renamed with the app', () => {
  it('know each database\'s new name and its old ones', () => {
    expect(currentDatabaseName('tablecraft-studio')).toBe('stoliki-studio');
    expect(currentDatabaseName('tablecraft-xemar5')).toBe('stoliki-xemar5');
    expect(currentDatabaseName('my-own-db')).toBe('my-own-db');
    expect(currentDatabaseName('constructor')).toBe('constructor');
    expect(formerDatabaseNames('stoliki-xemar5')).toEqual(['tablecraft-xemar5']);
    expect(formerDatabaseNames('my-own-db')).toEqual([]);
  });

  it('move saved settings from an old name to the new one, and leave other databases alone', () => {
    expect(parseSettings(JSON.stringify({ database: 'tablecraft-xemar5' })).database).toBe('stoliki-xemar5');
    expect(parseSettings(JSON.stringify({ database: 'tablecraft-studio' })).database).toBe('stoliki-studio');
    expect(parseSettings(JSON.stringify({ database: 'friends-table' })).database).toBe('friends-table');
  });
});
