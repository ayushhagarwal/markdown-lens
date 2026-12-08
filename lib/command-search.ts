/** Every word of the query must appear in the command's label or keywords. */
export function filterCommands<T extends { label: string; keywords?: string }>(commands: T[], query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return commands;
  return commands.filter((command) => {
    const haystack = `${command.label} ${command.keywords ?? ""}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}
