import { describe, expect, it } from 'vitest';
import { discordName } from './discord.ts';

describe('discordName', () => {
  it('prefers the global name', () => expect(discordName({ global_name: 'Duke', username: 'duke_99' })).toBe('Duke'));
  it('prefers the server nickname', () => expect(discordName({ global_name: 'Duke', username: 'duke_99' }, 'Đức')).toBe('Đức'));
  it('ignores a blank nickname', () => expect(discordName({ global_name: 'Duke', username: 'duke_99' }, '  ')).toBe('Duke'));
  it('falls back to the username', () => expect(discordName({ global_name: null, username: 'duke_99' })).toBe('duke_99'));
  it('cuts long names to 16 characters', () => expect(discordName({ username: 'x'.repeat(32) })).toBe('x'.repeat(16)));
  it('returns null for a 1-character name', () => expect(discordName({ username: 'a' })).toBeNull());
  it('never leaves half an emoji at the cut', () => expect(discordName({ username: 'x'.repeat(15) + '😀abc' })).toBe('x'.repeat(15)));
});
