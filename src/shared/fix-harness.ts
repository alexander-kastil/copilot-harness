// What the Fix Harness page shows and asks of the host. No vscode import.
// Change only by adding optional fields or union members. Holds repository-relative paths and short sentences, never file text.

/**
 * chatmode: a `.chatmode.md` file (the old chat modes) becomes a `.agent.md` file in `.github/agents`.
 * wrong-folder: a file whose suffix names another folder (`.prompt.md` in `.github/agents`) moves to that folder.
 * hooks-location: `.github/hooks.json` is not a location Copilot reads; hook files live in `.github/hooks/*.json`.
 * frontmatter: the frontmatter block does not parse (not closed, or a value YAML cannot read).
 * skill-name: a SKILL.md whose frontmatter has no `name` gets its folder name.
 */
export type FixRule = 'chatmode' | 'wrong-folder' | 'hooks-location' | 'frontmatter' | 'skill-name';

export interface FixItem {
  /** `<repo path>::<file, relative to the repo>`: one fix per file. */
  id: string;
  rule: FixRule;
  /** The repository folder the file belongs to. */
  repo: string;
  /** Relative to the repo, with `/`. */
  file: string;
  /** Where the file goes, relative to the repo; absent when it is repaired in place. */
  to?: string;
  /** One line: what is wrong. */
  label: string;
  /** What applying the fix does, one sentence per change. */
  changes: string[];
  /** Why the fix cannot be applied by the panel (the target exists, the frontmatter needs a human); shown, not applied. */
  blocked?: string;
}

export interface FixRepo {
  path: string;
  name: string;
  fixes: FixItem[];
}

export interface FixState {
  /** True while the repositories are being read. */
  scanning: boolean;
  /** Repositories with at least one fix; empty when everything is in place. */
  repos: FixRepo[];
  /** How many repositories were read. */
  scanned: number;
}

export type FixHarnessToWebview =
  | { type: 'fixState'; state: FixState }
  | { type: 'fixResult'; applied: number; failed: { id: string; error: string }[]; /** Where the originals were copied before the change. */ backup?: string };

export type FixHarnessToHost =
  | { type: 'fixScan' }
  /** The host plans again and applies only the ids that are still in that plan and not blocked. */
  | { type: 'fixApply'; ids: string[] }
  | { type: 'fixOpen'; repo: string; file: string };
