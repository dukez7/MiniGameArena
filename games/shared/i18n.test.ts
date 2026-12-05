import { afterEach, describe, expect, it, vi } from 'vitest';
import { DICT, isKey, lang, t, tr } from './i18n.ts';

const storage = (v: string | null) => vi.stubGlobal('localStorage', { getItem: () => v, setItem: () => {} });
const params = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('i18n', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('fills params in both languages', () => {
    storage(null);
    expect(t('err.roomFull', { n: 16 })).toBe('Phòng đã đủ 16 người.');
    storage('en');
    expect(t('err.roomFull', { n: 16 })).toContain('16');
    expect(t('err.roomFull', { n: 16 })).not.toContain('{');
  });

  it('defaults to Vietnamese for a missing or unknown value', () => {
    storage(null);
    expect(lang()).toBe('vi');
    storage('fr');
    expect(lang()).toBe('vi');
    storage('en');
    expect(lang()).toBe('en');
  });

  it('every English string is non-empty and has the same placeholders', () => {
    for (const [k, v] of Object.entries(DICT.vi)) {
      const e = DICT.en[k as keyof typeof DICT.en];
      expect(e, k).toBeTruthy();
      expect(params(e), k).toEqual(params(v));
    }
  });

  it('shows unknown keys as they are', () => {
    storage(null);
    expect(isKey('err.badName')).toBe(true);
    expect(isKey('toString')).toBe(false);
    expect(tr('err.badName')).toBe('Tên không hợp lệ');
    // A key from a newer server reads as a generic error; plain text from an older server shows as is.
    expect(tr('err.fromNewerServer')).toBe(DICT.vi['err.unknown']);
    expect(tr('Phòng đã đầy')).toBe('Phòng đã đầy');
    expect(tr(undefined)).toBe(DICT.vi['err.unknown']);
  });
});
