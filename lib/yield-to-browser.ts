/** Lets the browser paint and handle input between steps of long work. */
export function yieldToBrowser() {
  return new Promise<void>((resolve) => window.setTimeout(resolve, 0));
}
