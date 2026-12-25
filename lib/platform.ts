/** True on Macs, iPhones and iPads, where shortcuts use ⌘. */
export function isApplePlatform() {
  return (
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent)
  );
}
