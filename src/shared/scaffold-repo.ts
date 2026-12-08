// Messages and data of Scaffold Repo Harness: starter Copilot instruction files for a repository. No vscode import.
// Change only by adding optional fields or union members.

/** One area of the repository: a name and the globs its instructions file applies to. */
export interface ScaffoldArea {
  name: string;
  /** Comma-separated globs, written as the `applyTo` of the area's instructions file. */
  globs: string;
}

export interface ScaffoldForm {
  summary: string;
  areas: ScaffoldArea[];
  rules: string[];
}

export interface ScaffoldFile {
  /** Path below the repository, forward slashes. */
  rel: string;
  action: 'create' | 'skip';
}

const slugOf = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** `name=glob,glob` lines into areas; a line without `=`, a name without letters or empty globs is ignored. */
export function parseAreas(text: string): ScaffoldArea[] {
  const out: ScaffoldArea[] = [];
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf('=');
    const name = i < 0 ? '' : line.slice(0, i).trim();
    const globs = i < 0 ? '' : line.slice(i + 1).trim();
    if (slugOf(name) && globs) out.push({ name, globs });
  }
  return out;
}

export type ScaffoldToWebview = { type: 'scaffoldPlan'; dir: string; files: ScaffoldFile[]; applied: boolean; error?: string };

export type ScaffoldToHost =
  | { type: 'scaffoldPreview'; dir: string; form: ScaffoldForm }
  | { type: 'scaffoldApply'; dir: string; form: ScaffoldForm };
