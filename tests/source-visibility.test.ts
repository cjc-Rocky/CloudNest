import { describe, expect, it } from 'vitest';
import { isSourceVisible, toggleSourceVisibility } from '../src/shared/source-visibility';

const allIds = ['phone', 'travel', 'old'];

describe('folder visibility switches', () => {
  it('treats null as every source on, including newly added ones', () => {
    expect(isSourceVisible(null, 'travel')).toBe(true);
    expect(toggleSourceVisibility(null, allIds, 'travel', true)).toBeNull();
  });

  it('turns individual folders off and on without disturbing the others', () => {
    expect(toggleSourceVisibility(null, allIds, 'old', false)).toEqual(['phone', 'travel']);
    expect(toggleSourceVisibility(['phone', 'travel'], allIds, 'old', true)).toBeNull();
    expect(toggleSourceVisibility(['phone', 'old'], allIds, 'travel', true)).toBeNull();
    expect(toggleSourceVisibility(['phone', 'old'], allIds, 'old', false)).toEqual(['phone']);
  });

  it('allows every folder to be switched off and restores from that state', () => {
    expect(toggleSourceVisibility(['phone'], allIds, 'phone', false)).toEqual([]);
    expect(isSourceVisible([], 'phone')).toBe(false);
    expect(toggleSourceVisibility([], allIds, 'old', true)).toEqual(['old']);
  });

  it('ignores unknown source ids and preserves the canonical source order', () => {
    expect(toggleSourceVisibility(['old', 'phone'], allIds, 'missing', true)).toEqual(['phone', 'old']);
    expect(toggleSourceVisibility(null, allIds, 'missing', false)).toBeNull();
    expect(toggleSourceVisibility(['old', 'phone'], allIds, 'travel', true)).toBeNull();
  });
});
