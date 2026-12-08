// The Tools section of the left nav: one row per feature page that is not a kind or a session. A page registers itself with
// registerToolPage when its module loads (main.ts imports every page); the nav draws the rows in registration order.
import type { PageId } from './pages';

export interface ToolPage {
  id: PageId;
  label: string;
  /** Codicon name. */
  glyph: string;
  /** Hover card: a title line, then what the page does. */
  tip?: string;
}

const tools: ToolPage[] = [];

export function registerToolPage(page: ToolPage): void {
  if (!tools.some((t) => t.id === page.id)) tools.push(page);
}

export const toolPages = (): readonly ToolPage[] => tools;
