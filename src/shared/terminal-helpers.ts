// Pure helpers for Copilot CLI terminal placement, command assembly and Explorer context mentions.
// No vscode import so unit tests run directly under node --test.

export type TerminalPlacement = 'panel' | 'editor' | 'beside';

/** Where a Copilot terminal opens: the bottom panel when configured, beside open files in the editor area when openToSide is on, else in the editor area. */
export function resolveTerminalLocation(location: string, openToSide: boolean, hasNonTerminalEditors: boolean): TerminalPlacement {
  if (location === 'panel') return 'panel';
  return hasNonTerminalEditors && openToSide ? 'beside' : 'editor';
}

/** Builds the command line for an interactive Copilot CLI session from the configured command, extra args and any trailing arguments. */
export function buildCopilotCommand(configuredCommand: string, configuredArgs: string, rest = ''): string {
  const exe = configuredCommand.trim() || 'copilot';
  return [exe, configuredArgs.trim(), rest.trim()].filter(Boolean).join(' ');
}

/** A name no open terminal carries, so every new Copilot terminal is told apart. */
export function nextTerminalName(base: string, existingNames: Iterable<string>): string {
  const used = new Set(existingNames);
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base} (${i})`)) return `${base} (${i})`;
}

/** The text typed into the terminal for selected explorer items: one `@` mention each, quoted when the path holds a space, ending in a space, no Enter. */
export function mentionText(files: string[]): string {
  return files.map((f) => (/\s/.test(f) ? `@"${f}"` : `@${f}`)).join(' ') + ' ';
}
