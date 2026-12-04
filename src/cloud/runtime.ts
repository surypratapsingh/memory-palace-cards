import type { createSync } from './sync.ts';

export type Sync = ReturnType<typeof createSync>;
let current: Sync | null = null;
/** main.ts registers the live sync here; the Settings card reads it. Null = no cloud card. */
export const setCloudSync = (s: Sync | null): void => { current = s; };
export const getCloudSync = (): Sync | null => current;
