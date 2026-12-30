// Exports a workspace's GitHub Copilot harness (.github/copilot-instructions.md, .github/instructions/*.instructions.md,
// .github/skills/, .github/prompts/, .github/agents/) non-destructively into the open AGENTS.md convention:
//   - Root AGENTS.md (general instructions + embedded scoped rules + custom agent roles + skills index)
//   - Nested <dir>/AGENTS.md for scoped instructions whose applyTo cleanly targets a single existing subdirectory
//   - .agents/skills/<slug>/SKILL.md for skills and converted prompt files
// Never deletes or modifies any file under .github/. Zero vscode dependency.
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  copySkillDir,
  firstParagraph,
  listMarkdownRecursive,
  listSkillDirs,
  oneLine,
  parseMarkdown,
  readText,
  serializeMarkdown,
  toSkillSlug,
} from './claude-import';

export type ExistingAgentsMdMode = 'skip' | 'overwrite' | 'append';

export interface ScopedInstructionSource {
  name: string;
  sourcePath: string;
  applyTo: string;
  description: string;
  body: string;
  /** Non-empty when applyTo cleanly targets a single existing subdirectory inside the workspace. */
  nestedDir?: string;
}

export interface AgentSource {
  name: string;
  fileName: string;
  sourcePath: string;
  description: string;
  tools: string[];
  body: string;
}

export interface SkillExportSource {
  kind: 'skill' | 'prompt';
  name: string;
  slug: string;
  sourcePath: string;
  targetDir: string;
  description: string;
  existsAtTarget: boolean;
}

export interface AgentsMdExportPlan {
  workspacePath: string;
  workspaceName: string;
  generalInstructionsPath?: string;
  generalInstructionsBody?: string;
  scopedInstructions: ScopedInstructionSource[];
  agents: AgentSource[];
  skills: SkillExportSource[];
  promptsAsSkills: SkillExportSource[];
  rootAgentsMdPath: string;
  rootAgentsMdExists: boolean;
  nestedTargets: { dir: string; filePath: string; exists: boolean; rules: ScopedInstructionSource[] }[];
  hasContent: boolean;
}

export interface AgentsMdExportOptions {
  /** How to handle an existing root or nested AGENTS.md file (default 'skip'). */
  existingMode?: ExistingAgentsMdMode;
  /** Emit nested <dir>/AGENTS.md for scoped rules matching a single existing subdirectory (default true). */
  nestedScopedRules?: boolean;
  /** Overwrite existing .agents/skills/<slug>/SKILL.md folders (default false). */
  overwriteSkills?: boolean;
}

export interface AgentsMdExportEntry {
  kind: 'root-agents-md' | 'nested-agents-md' | 'skill' | 'prompt-skill';
  targetPath: string;
  status: 'created' | 'overwritten' | 'appended' | 'skipped';
  reason?: string;
}

export interface AgentsMdExportReport {
  workspacePath: string;
  existingMode: ExistingAgentsMdMode;
  entries: AgentsMdExportEntry[];
}

const isFile = (file: string): boolean => {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
};

const isDir = (dir: string): boolean => {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
};

/**
 * If an `applyTo` pattern targets a single concrete subdirectory inside the workspace that exists on disk
 * (for example `src/api/**`, `packages/web/**`, `docs/guide`), returns that normalized relative directory.
 * Returns undefined for root globs (`**`, `*.ts`), multi-pattern globs, or paths whose directory does not exist.
 */
export function resolveSingleNestedDir(workspacePath: string, applyTo: string): string | undefined {
  const parts = applyTo
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length !== 1) return undefined;

  const pattern = parts[0].replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  if (!pattern || pattern.startsWith('*') || pattern.includes('{') || pattern.includes('..')) return undefined;

  // Extract leading literal path segments before the first glob character.
  const segments = pattern.split('/');
  const literal: string[] = [];
  for (const seg of segments) {
    if (!seg || /[*?[\]]/.test(seg)) break;
    literal.push(seg);
  }
  if (!literal.length) return undefined;

  // If the pattern had no wildcard and points to a specific file (e.g. `src/index.ts`), use its parent folder only when non-root.
  const candidateRel = literal.join('/');
  const candidateAbs = path.resolve(workspacePath, candidateRel);
  const relCheck = path.relative(workspacePath, candidateAbs);
  if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) return undefined;

  if (isDir(candidateAbs)) return candidateRel;
  if (literal.length > 1) {
    const parentRel = literal.slice(0, -1).join('/');
    const parentAbs = path.resolve(workspacePath, parentRel);
    if (isDir(parentAbs)) return parentRel;
  }
  return undefined;
}

function readToolsList(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((v): v is string => typeof v === 'string' && !!v.trim()).map((v) => v.trim());
  if (typeof raw === 'string') return raw.split(',').map((v) => v.trim()).filter(Boolean);
  return [];
}

/** Scans a workspace's .github/ Copilot harness and builds a non-destructive export plan to AGENTS.md + .agents/skills/. */
export function planAgentsMdExport(workspacePath: string, options: { nestedScopedRules?: boolean } = {}): AgentsMdExportPlan {
  const root = path.resolve(workspacePath);
  const workspaceName = path.basename(root) || 'Workspace';
  const gh = path.join(root, '.github');
  const allowNested = options.nestedScopedRules !== false;

  // 1. General instructions
  const copilotInstrPath = path.join(gh, 'copilot-instructions.md');
  let generalInstructionsPath: string | undefined;
  let generalInstructionsBody: string | undefined;
  if (isFile(copilotInstrPath)) {
    const doc = parseMarkdown(readText(copilotInstrPath));
    generalInstructionsPath = copilotInstrPath;
    generalInstructionsBody = doc.body.trim();
  }

  // 2. Scoped instructions (.github/instructions/**/*.instructions.md)
  const scopedInstructions: ScopedInstructionSource[] = [];
  const instrDir = path.join(gh, 'instructions');
  for (const rel of listMarkdownRecursive(instrDir)) {
    if (!rel.toLowerCase().endsWith('.instructions.md')) continue;
    const sourcePath = path.join(instrDir, rel);
    const doc = parseMarkdown(readText(sourcePath));
    const applyToRaw = Array.isArray(doc.data.applyTo)
      ? doc.data.applyTo.filter((v): v is string => typeof v === 'string').join(', ')
      : oneLine(doc.data.applyTo) || '**';
    const name = rel.replace(/\.instructions\.md$/i, '').replace(/\//g, '-');
    const nestedDir = allowNested ? resolveSingleNestedDir(root, applyToRaw) : undefined;
    scopedInstructions.push({
      name,
      sourcePath,
      applyTo: applyToRaw,
      description: oneLine(doc.data.description) || firstParagraph(doc.body),
      body: doc.body.trim(),
      ...(nestedDir ? { nestedDir } : {}),
    });
  }

  // 3. Agents (.github/agents/**/*.agent.md or *.md)
  const agents: AgentSource[] = [];
  const agentsDir = path.join(gh, 'agents');
  for (const rel of listMarkdownRecursive(agentsDir)) {
    const sourcePath = path.join(agentsDir, rel);
    const doc = parseMarkdown(readText(sourcePath));
    const fallbackName = rel.replace(/\.agent\.md$/i, '').replace(/\.md$/i, '').replace(/\//g, '-');
    agents.push({
      name: oneLine(doc.data.name) || fallbackName,
      fileName: `.github/agents/${rel}`,
      sourcePath,
      description: oneLine(doc.data.description) || firstParagraph(doc.body),
      tools: readToolsList(doc.data.tools),
      body: doc.body.trim(),
    });
  }

  // 4. Skills (.github/skills/<folder>/SKILL.md -> .agents/skills/<slug>/SKILL.md)
  const skills: SkillExportSource[] = [];
  const claimedSlugs = new Set<string>();
  const targetSkillsRoot = path.join(root, '.agents', 'skills');
  for (const skill of listSkillDirs(path.join(gh, 'skills'))) {
    const slug = toSkillSlug(skill.folder);
    claimedSlugs.add(slug);
    const doc = parseMarkdown(readText(skill.file));
    const targetDir = path.join(targetSkillsRoot, slug);
    skills.push({
      kind: 'skill',
      name: skill.folder,
      slug,
      sourcePath: skill.dir,
      targetDir,
      description: oneLine(doc.data.description) || firstParagraph(doc.body),
      existsAtTarget: isFile(path.join(targetDir, 'SKILL.md')),
    });
  }

  // 5. Prompts (.github/prompts/**/*.prompt.md -> .agents/skills/<slug>/SKILL.md when slug is free)
  const promptsAsSkills: SkillExportSource[] = [];
  const promptsDir = path.join(gh, 'prompts');
  for (const rel of listMarkdownRecursive(promptsDir)) {
    if (!rel.toLowerCase().endsWith('.prompt.md')) continue;
    const rawName = rel.replace(/\.prompt\.md$/i, '').replace(/\//g, '-');
    const slug = toSkillSlug(rawName);
    if (claimedSlugs.has(slug)) continue;
    claimedSlugs.add(slug);
    const sourcePath = path.join(promptsDir, rel);
    const doc = parseMarkdown(readText(sourcePath));
    const targetDir = path.join(targetSkillsRoot, slug);
    promptsAsSkills.push({
      kind: 'prompt',
      name: rawName,
      slug,
      sourcePath,
      targetDir,
      description: oneLine(doc.data.description) || firstParagraph(doc.body),
      existsAtTarget: isFile(path.join(targetDir, 'SKILL.md')),
    });
  }

  // Group nested scoped rules by target directory
  const nestedMap = new Map<string, ScopedInstructionSource[]>();
  for (const rule of scopedInstructions) {
    if (!rule.nestedDir) continue;
    const bucket = nestedMap.get(rule.nestedDir) ?? [];
    bucket.push(rule);
    nestedMap.set(rule.nestedDir, bucket);
  }
  const nestedTargets = [...nestedMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([dir, rules]) => {
      const filePath = path.join(root, ...dir.split('/'), 'AGENTS.md');
      return { dir, filePath, exists: isFile(filePath), rules };
    });

  const rootAgentsMdPath = path.join(root, 'AGENTS.md');
  const hasContent =
    Boolean(generalInstructionsBody) ||
    scopedInstructions.length > 0 ||
    agents.length > 0 ||
    skills.length > 0 ||
    promptsAsSkills.length > 0;

  return {
    workspacePath: root,
    workspaceName,
    generalInstructionsPath,
    generalInstructionsBody,
    scopedInstructions,
    agents,
    skills,
    promptsAsSkills,
    rootAgentsMdPath,
    rootAgentsMdExists: isFile(rootAgentsMdPath),
    nestedTargets,
    hasContent,
  };
}

/** Renders the root AGENTS.md Markdown text from an export plan. */
export function renderRootAgentsMd(plan: AgentsMdExportPlan): string {
  const sections: string[] = [];

  if (plan.generalInstructionsBody) {
    sections.push(plan.generalInstructionsBody);
  } else {
    sections.push(`# ${plan.workspaceName}\n\nRepository guidance converted from the \`.github/\` Copilot harness.`);
  }

  // Inline scoped rules that did not map to a single nested directory
  const inlineScoped = plan.scopedInstructions.filter((r) => !r.nestedDir);
  if (inlineScoped.length) {
    const blocks = ['## Scoped Rules'];
    for (const rule of inlineScoped) {
      blocks.push(`### ${rule.name} (\`${rule.applyTo}\`)`);
      if (rule.description && !rule.body.includes(rule.description)) blocks.push(rule.description);
      if (rule.body) blocks.push(rule.body);
    }
    sections.push(blocks.join('\n\n'));
  }

  // Directory pointers for nested AGENTS.md files
  if (plan.nestedTargets.length) {
    const lines = ['## Directory Instructions', ''];
    for (const target of plan.nestedTargets) {
      const ruleNames = target.rules.map((r) => r.name).join(', ');
      lines.push(`- \`${target.dir}/AGENTS.md\`: scoped rules for \`${target.dir}/\` (${ruleNames})`);
    }
    sections.push(lines.join('\n'));
  }

  // Custom agents summary
  if (plan.agents.length) {
    const blocks = ['## Custom Agents'];
    for (const agent of plan.agents) {
      const heading = `### ${agent.name}`;
      const meta: string[] = [];
      if (agent.description) meta.push(agent.description);
      if (agent.tools.length) meta.push(`Tools: \`${agent.tools.join('`, `')}\``);
      meta.push(`Source: \`${agent.fileName}\``);
      const bodyPreview = agent.body.length > 1200 ? `${agent.body.slice(0, 1200).trimEnd()}\n\n(See \`${agent.fileName}\` for full instructions.)` : agent.body;
      blocks.push([heading, meta.join('\n\n'), bodyPreview].filter(Boolean).join('\n\n'));
    }
    sections.push(blocks.join('\n\n'));
  }

  // Skills index (.agents/skills/<slug>/SKILL.md)
  const allSkills = [...plan.skills, ...plan.promptsAsSkills];
  if (allSkills.length) {
    const lines = ['## Skills', '', 'Reusable skills exported to `.agents/skills/`:', ''];
    for (const s of allSkills) {
      const tag = s.kind === 'prompt' ? ' (from prompt)' : '';
      const desc = s.description ? `: ${s.description}` : '';
      lines.push(`- \`${s.slug}\`${tag}${desc}`);
    }
    sections.push(lines.join('\n'));
  }

  return `${sections.join('\n\n').trimEnd()}\n`;
}

/** Renders a nested <dir>/AGENTS.md Markdown text for scoped instructions targeting that directory. */
export function renderNestedAgentsMd(dir: string, rules: ScopedInstructionSource[]): string {
  const blocks = [`# ${dir} Instructions`];
  for (const rule of rules) {
    blocks.push(`## ${rule.name} (\`${rule.applyTo}\`)`);
    if (rule.description && !rule.body.includes(rule.description)) blocks.push(rule.description);
    if (rule.body) blocks.push(rule.body);
  }
  return `${blocks.join('\n\n').trimEnd()}\n`;
}

function writeAgentsMdFile(filePath: string, content: string, mode: ExistingAgentsMdMode): 'created' | 'overwritten' | 'appended' | 'skipped' {
  if (!isFile(filePath)) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content, 'utf8');
    return 'created';
  }
  if (mode === 'skip') return 'skipped';
  if (mode === 'overwrite') {
    fs.writeFileSync(filePath, content, 'utf8');
    return 'overwritten';
  }
  const existing = readText(filePath).trimEnd();
  const appended = `${existing}\n\n---\n\n<!-- Exported from .github Copilot harness -->\n\n${content}`;
  fs.writeFileSync(filePath, appended, 'utf8');
  return 'appended';
}

function writePromptAsAgentSkill(source: SkillExportSource): void {
  const doc = parseMarkdown(readText(source.sourcePath));
  const desc = (source.description || `Workflow converted from ${source.name}.prompt.md`).slice(0, 1024);
  const body = doc.body.replace(/\$\{input:[^}]+\}/g, 'the argument the user gave');
  fs.mkdirSync(source.targetDir, { recursive: true });
  fs.writeFileSync(path.join(source.targetDir, 'SKILL.md'), serializeMarkdown({ name: source.slug, description: desc }, body), 'utf8');
}

/** Executes the non-destructive export to root AGENTS.md, nested AGENTS.md files, and .agents/skills/. */
export function applyAgentsMdExport(plan: AgentsMdExportPlan, options: AgentsMdExportOptions = {}): AgentsMdExportReport {
  const existingMode = options.existingMode ?? 'skip';
  const overwriteSkills = options.overwriteSkills === true;
  const entries: AgentsMdExportEntry[] = [];

  if (!plan.hasContent) return { workspacePath: plan.workspacePath, existingMode, entries };

  // 1. Root AGENTS.md
  const rootContent = renderRootAgentsMd(plan);
  const rootStatus = writeAgentsMdFile(plan.rootAgentsMdPath, rootContent, existingMode);
  entries.push({
    kind: 'root-agents-md',
    targetPath: plan.rootAgentsMdPath,
    status: rootStatus,
    ...(rootStatus === 'skipped' ? { reason: 'AGENTS.md already exists.' } : {}),
  });

  // 2. Nested <dir>/AGENTS.md
  for (const target of plan.nestedTargets) {
    const content = renderNestedAgentsMd(target.dir, target.rules);
    const status = writeAgentsMdFile(target.filePath, content, existingMode);
    entries.push({
      kind: 'nested-agents-md',
      targetPath: target.filePath,
      status,
      ...(status === 'skipped' ? { reason: `${target.dir}/AGENTS.md already exists.` } : {}),
    });
  }

  // 3. Skills -> .agents/skills/<slug>/SKILL.md
  for (const skill of plan.skills) {
    const targetSkillFile = path.join(skill.targetDir, 'SKILL.md');
    if (isFile(targetSkillFile) && !overwriteSkills) {
      entries.push({ kind: 'skill', targetPath: skill.targetDir, status: 'skipped', reason: 'Skill already exists in .agents/skills/.' });
      continue;
    }
    const existed = isFile(targetSkillFile);
    copySkillDir(skill.sourcePath, skill.targetDir, skill.slug);
    entries.push({ kind: 'skill', targetPath: skill.targetDir, status: existed ? 'overwritten' : 'created' });
  }

  // 4. Prompts -> .agents/skills/<slug>/SKILL.md
  for (const prompt of plan.promptsAsSkills) {
    const targetSkillFile = path.join(prompt.targetDir, 'SKILL.md');
    if (isFile(targetSkillFile) && !overwriteSkills) {
      entries.push({ kind: 'prompt-skill', targetPath: prompt.targetDir, status: 'skipped', reason: 'Skill already exists in .agents/skills/.' });
      continue;
    }
    const existed = isFile(targetSkillFile);
    writePromptAsAgentSkill(prompt);
    entries.push({ kind: 'prompt-skill', targetPath: prompt.targetDir, status: existed ? 'overwritten' : 'created' });
  }

  return { workspacePath: plan.workspacePath, existingMode, entries };
}

/** Formats the export report for an OutputChannel. */
export function formatAgentsMdExportReport(plan: AgentsMdExportPlan, report: AgentsMdExportReport): string {
  const created = report.entries.filter((e) => e.status === 'created');
  const updated = report.entries.filter((e) => e.status === 'overwritten' || e.status === 'appended');
  const skipped = report.entries.filter((e) => e.status === 'skipped');

  const lines: string[] = [];
  lines.push(`Convert Copilot Harness to AGENTS.md: ${plan.workspaceName}`);
  lines.push(`Workspace: ${plan.workspacePath} (.github/ files left untouched)`);
  lines.push(
    `Sources: ${plan.generalInstructionsPath ? '1 general instruction' : '0 general instructions'}, ${plan.scopedInstructions.length} scoped rule(s), ${plan.agents.length} agent(s), ${plan.skills.length} skill(s), ${plan.promptsAsSkills.length} prompt(s)`,
  );
  lines.push(`Result: ${created.length} created, ${updated.length} updated, ${skipped.length} skipped (existing AGENTS.md mode: ${report.existingMode})`);

  for (const e of [...created, ...updated]) {
    lines.push(`  + [${e.status}] (${e.kind}) ${e.targetPath}`);
  }
  for (const e of skipped) {
    lines.push(`  - [skipped] (${e.kind}) ${e.targetPath}${e.reason ? `: ${e.reason}` : ''}`);
  }
  return lines.join('\n');
}
