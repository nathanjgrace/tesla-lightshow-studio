// Small settings kept in localStorage. Storage can be unavailable (private
// windows, blocked cookies); settings then just don't persist.

export function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function store(key: string, value: string | undefined): void {
  try {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Not remembered; that's fine.
  }
}

export const storedFlag = (key: string, fallback: boolean): boolean => {
  const v = stored(key);
  return v === null ? fallback : v === '1';
};
