import { describe, expect, it } from 'vitest';
import { pastebinRaw, pastebinRoute } from '../src/pastebin';

describe('pastebin pastes', () => {
  it('read any address of a paste as its raw file, and nothing else', () => {
    for (const url of ['https://pastebin.com/raw/xAbABVf9', 'http://pastebin.com/raw/xAbABVf9', 'https://www.pastebin.com/xAbABVf9', 'https://pastebin.com/dl/xAbABVf9',
      'http://pastebin.com/raw.php?i=xAbABVf9', ' https://pastebin.com/xAbABVf9/ '])
      expect(pastebinRaw(url)).toBe('https://pastebin.com/raw/xAbABVf9');
    for (const url of ['https://example.com/raw/xAbABVf9', 'https://pastebin.com.evil.test/raw/xAbABVf9', 'https://pastebin.com/raw/', 'https://pastebin.com/u/someone/raw/ab', 'file:///C:/pastebin.com/raw/ab12'])
      expect(pastebinRaw(url)).toBeUndefined();
  });
  it('are read through the server\'s route, by its http address', () => {
    expect(pastebinRoute('wss://maincloud.spacetimedb.com/', 'tablecraft-xemar5', 'https://pastebin.com/raw/xAbABVf9'))
      .toBe('https://maincloud.spacetimedb.com/v1/database/tablecraft-xemar5/route/pastebin?url=https%3A%2F%2Fpastebin.com%2Fraw%2FxAbABVf9');
  });
});
