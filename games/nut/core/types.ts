/** Nuts on one bolt, bottom to top. Values are color ids in [0, PALETTE_SIZE). */
export type Bolt = number[];
export type State = Bolt[];
/** Moves the top run of bolt `from` onto bolt `to`. */
export type Move = [from: number, to: number];

export type DiffKey = 'easy' | 'medium' | 'hard';

export interface DiffConfig {
  key: DiffKey;
  label: string;
  colors: number;
  empty: number;
  cap: number;
}

/** Number of distinct nut colors the palette offers. */
export const PALETTE_SIZE = 10;

export const DIFFS: Record<DiffKey, DiffConfig> = {
  easy: { key: 'easy', label: 'Dễ', colors: 4, empty: 2, cap: 4 },
  medium: { key: 'medium', label: 'Trung bình', colors: 7, empty: 2, cap: 4 },
  hard: { key: 'hard', label: 'Khó', colors: 10, empty: 2, cap: 4 },
};

export const DIFF_KEYS: DiffKey[] = ['easy', 'medium', 'hard'];

export function isDiffKey(x: unknown): x is DiffKey {
  return typeof x === 'string' && (DIFF_KEYS as string[]).includes(x);
}
