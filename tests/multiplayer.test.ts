import { describe, expect, it } from 'vitest';
import { connectionFailure } from '../src/multiplayer';

describe('multiplayer connection errors', () => {
  it('say which server and database to check instead of a bare WebSocket error', () => {
    expect(connectionFailure('http://127.0.0.1:3000', 'tablecraft-studio', new Error('WebSocket error')))
      .toBe("Couldn't connect to database tablecraft-studio at http://127.0.0.1:3000. Start the local SpaceTimeDB server and publish the module there (see Multiplayer in the README), or enter another server.");
    // A saved sign-in token makes the first request a fetch, which fails differently when nothing is listening.
    expect(connectionFailure('ws://localhost:3000/', 'tablecraft-studio', new TypeError('Failed to fetch'))).toMatch(/^Couldn't connect to database tablecraft-studio at ws:\/\/localhost:3000\/\. Start the local/);
    expect(connectionFailure('https://maincloud.spacetimedb.com', 'tablecraft-xemar5', new Error('WebSocket error')))
      .toBe("Couldn't connect to database tablecraft-xemar5 at https://maincloud.spacetimedb.com. Check the server address and the database name.");
    // A host that only starts with a loopback address isn't local.
    expect(connectionFailure('https://127.0.0.1.example.com', 'db', undefined)).toMatch(/Check the server address/);
    // Other errors keep their own words.
    expect(connectionFailure('https://maincloud.spacetimedb.com', 'db', new Error('Failed to get websocket token: 401 Unauthorized')))
      .toBe("Couldn't connect to https://maincloud.spacetimedb.com: Failed to get websocket token: 401 Unauthorized");
  });
});
