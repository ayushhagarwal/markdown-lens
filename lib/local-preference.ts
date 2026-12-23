/** Optional interface preferences in localStorage, which can throw when site data is blocked. */
export function readLocalPreference(key: string) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeLocalPreference(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // IndexedDB workspace persistence is handled separately.
  }
}

export function removeLocalPreference(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Preference storage is optional.
  }
}
