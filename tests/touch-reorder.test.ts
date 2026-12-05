import { describe, expect, it } from 'vitest';
import { EDGE_SCROLL_SPEED, EDGE_SCROLL_ZONE, dropModeAt, edgeScroll } from '../src/touchReorder';

describe('dropModeAt', () => {
  it('drops above or below a row by which half the finger is over', () => {
    expect([0, .3, .49, .5, .7, 1].map(y => dropModeAt(y, false))).toEqual(['before', 'before', 'before', 'after', 'after', 'after']);
  });

  it('drops inside a row that holds others when over its middle', () => {
    expect([.1, .28, .3, .5, .7, .72, .9].map(y => dropModeAt(y, true))).toEqual(['before', 'before', 'inside', 'inside', 'inside', 'after', 'after']);
  });
});

describe('edgeScroll', () => {
  const top = 100, bottom = 500;
  it('leaves the list still away from its edges', () => {
    expect(edgeScroll(300, top, bottom)).toBe(0);
    expect(edgeScroll(top + EDGE_SCROLL_ZONE, top, bottom)).toBe(0);
    expect(edgeScroll(bottom - EDGE_SCROLL_ZONE, top, bottom)).toBe(0);
  });

  it('scrolls up near the top and down near the bottom, faster nearer the edge, up to its top speed past it', () => {
    const near = edgeScroll(top + EDGE_SCROLL_ZONE * .75, top, bottom), nearer = edgeScroll(top + EDGE_SCROLL_ZONE * .25, top, bottom);
    expect(near).toBeLessThan(0);
    expect(nearer).toBeLessThan(near);
    expect(edgeScroll(top - 50, top, bottom)).toBe(-EDGE_SCROLL_SPEED);
    expect(edgeScroll(bottom - EDGE_SCROLL_ZONE * .25, top, bottom)).toBe(-nearer);
    expect(edgeScroll(bottom + 50, top, bottom)).toBe(EDGE_SCROLL_SPEED);
  });

  it('keeps the zones to a quarter of a short list each, so its middle stays still', () => {
    expect(edgeScroll(150, 100, 200)).toBe(0);
    expect(edgeScroll(110, 100, 200)).toBeLessThan(0);
    expect(edgeScroll(100, 100, 100)).toBe(0);
  });
});
