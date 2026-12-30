# Changelog

## [Unreleased]

## [0.5.0] - 2026-12-30

### Added

- Editor-area Copilot CLI terminals: **New Copilot Terminal** (`Ctrl+Alt+F1`, plus a Copilot mark button in the editor title bar) and **Open Copilot Here** open Copilot CLI in the editor area beside open files by default, configurable under `copilotHarness.terminal.*` (`location`, `openToSide`, `command`, `args`). Existing terminal actions (Edit, Try it, Analyze, Continue, Rename, Skills) follow the same settings.
- **Move Terminal to Editor Area:** moves an already-running terminal from the bottom panel into the editor area beside open files, available from the Command Palette and by right-clicking a panel terminal tab.
- **Add to Copilot Context:** Explorer context menu action to insert `@path` mentions into the active terminal.
- **Open Copilot Harness (`Ctrl+Alt+C`):** keyboard shortcut for the left status bar opener (non-conflicting with Claude Harness's `Ctrl+Alt+A` and Antigravity Harness's `Ctrl+Alt+G`).
- **Remaining grant status bar indicator:** shows your remaining monthly Copilot premium grant (`mo <N>%`) on the right of the status bar, with an SVG bullet-bar hover card (remaining grant fill, warn/critical thresholds, billing-month time-remaining tick, and `dd:hh:mm` reset countdown) and configurable `copilotHarness.quota.*` settings.

## [0.4.0] - 2026-12-08

### Fixed

- Sideload copilot-harness from source: I added the commit model wizard and the error button, and both work in a real VS Code

### Added

- Local models: Copilot Chat can use local models with no API key, and a Set Up a Local Model wizard sets one up, with a Local models section in the README.
- Sync instructions: a page that keeps copilot-instructions.md, AGENTS.md and CLAUDE.md (or the user-level files in Global) aligned from a source you pick, with compare, a confirm card and a backup before every overwrite.
- Scaffold Repo Harness: a command and a form on the Sync instructions page that create a starter copilot-instructions.md, AGENTS.md, instructions files per area and a hooks file, only where missing.
- Usage history: a page with the AI credits per day, month and project over 30 days, 90 days or 12 months, and the cheapest of pay as you go, Copilot Pro, Pro+ and Max for the same months.
- MCP servers: a page with the servers of `.vscode/mcp.json`, the VS Code user `mcp.json` and the Copilot CLI config, an On/Off switch for each CLI server (`disabledMcpServers` in `~/.copilot/settings.json`), Add, and Copy between the files with the shape converted.
- Permissions: a page that edits the Copilot CLI's permission mode, agent mode, trusted folders, allowed and denied URLs and approved tools per folder, and VS Code's `chat.tools.*` auto-approve settings, each change behind a confirm card.
- Fix harness: a page that finds old `.chatmode.md` files, files in the wrong folder, a hook file at `.github/hooks.json` and frontmatter that does not parse in every repository of the nav, and repairs them after a confirm card, with the originals copied to the extension's storage first.
- Share: a page that exports skills, agents, prompts, instructions, hooks and MCP servers as one zip bundle, with a secrets check, and imports a bundle into a repository, `~/.copilot` or the VS Code user folder, with a plan of every file and a backup before a replace.
- Worktrees: a page with the git worktrees of a repository, the Copilot sessions that ran in each, a Stale tag, Remove and Prune.
- Sideload copilot-harness from source: The commit message path works end to end, and 0.3.3 is installed in your stable VS Code
- Sideload copilot-harness from source: Version 0.3.5 is installed in your stable VS Code, and both a DeepSeek chat request and commit



## [0.3.0] - 2026-11-04

### Added

- Who loads it: a skill's page names the agents that load a skill from its folder (GitHub Copilot, Claude Code, Codex, Cursor, Gemini CLI, OpenCode, per their documentation) and the ones that do not, for .github, .claude, .agents and ~/.copilot skill folders.
- Updates from the lock: a skill that npx skills add installed shows its npx source on its page, with Check for updates and Update buttons that run npx skills check and npx skills update (-g for global ones) in a terminal after a confirm card, and the new Skills installed with npx skills card on the Overview lists every locked skill of ~/.agents/.skill-lock.json and each repository's skills-lock.json.
- Restore: when a skill that a repository's skills-lock.json lists is missing on disk, the card marks it and offers Restore missing, which runs npx skills experimental_install in that repository after a confirm card.
- Spec check: a SKILL.md is checked against the Agent Skills spec (name matching the folder in lowercase a-z, 0-9 and single hyphens up to 64 characters, description 1 to 1024 characters, optional license, compatibility up to 500, metadata and allowed-tools); a skill that breaks it is marked incomplete or invalid like any file with a problem, and its page names each problem.
- Codex file: a skill with agents/openai.yaml shows a Codex tab with the file's keys and a fact for policy.allow_implicit_invocation, Codex's counterpart of disable-model-invocation.
- AGENTS.md variants: AGENTS.override.md (Codex's per-folder override) and AGENTS.local.md are listed at the repository root and below, and ~/.codex/AGENTS.md and ~/.agents/AGENTS.md are listed as global files; each page says which agents read the file per their documentation.

### Changed

- UI text, settings and README cut to the facts; filler, hype and em dashes removed.

### Fixed

- The scope picker of the Setup card and the quota box of the Credits card have a label for screen readers.
- The kind page search box keeps Copilot capitalized in "Search Copilot Memory by name".

## [0.2.1] - 2026-11-04

### Fixed

- The Agentic Workflows tile and nav item show their icon again (the glyph name did not exist in the icon font).
- The selected plan of the Billing switch on a session page is highlighted again.
- The tabs of the Overview and of the Plugin Hunter can be reached with the arrow keys, Home and End, not only by mouse.
- A deterministic skill's element page shows the Used in tab, like an orchestration skill's.
- Back on a session opened from a skill's Used in tab returns to the skill, not to the Overview.
- Analyze on a Sessions page row opens its confirm card under the button instead of at the top of the list.
- The Copilot region count in the nav follows the nav search, like the Repositories region.
- Token counts just under a million read 1.0 M instead of 1000 k.
- The Marketplace health empty state names the command that adds a marketplace instead of a button that does not exist.
- Two repositories with the same folder name are told apart on kind pages and element pages (the parent folder is added to the name) instead of showing identical scopes.
- The Add provider, Add models and Edit model forms close on Esc and save on Enter in a text box, like the other forms of the panel.
- The kind page search box keeps the casing of acronyms and names in the kind's name ("Search MCP servers", not "mcp servers"; "GitHub Actions").
- A skill installed in two skill folders of a repository or of the home folder (for example .claude/skills and .agents/skills, as npx skills add does) is listed once instead of twice, and counted once.


## [0.2.0] - 2026-11-04

### Added

- Research on whether a VS Code extension like Claude Harness exists for GitHub Copilot, and a Copilot harness for this repo based on the Agentic Software Engineering class.
- Implementation plan as GitHub issues #1 to #37 (four phases, 32 tasks), and research on a separate Copilot Studio harness extension.
- Copilot Harness extension scaffold: webview panel with a typed message contract, vsce packaging, GitHub Actions CI, logo and a status bar item that opens the panel (#6).
- Inventory of every Copilot customization kind across the workspace, the VS Code user profile, ~/.copilot and installed plugins (#7).
- Readers for Copilot Chat debug logs and the OpenTelemetry trace database, opened read-only through node:sqlite (#9).
- Reader for VS Code chat session files across every installed VS Code variant, with incremental rescans (#8).
- Reader for Copilot CLI session state: workspace, repository, branch, models, tool, subagent and skill counts, and every usage snapshot kept raw (#10).
- CLAUDE.md for this repo: all tests, all deletes and starting and stopping processes are allowed.
- AGENTS.md pointer check like Claude Harness: a skill, agent or path named in backticks in a repo's AGENTS.md (and the files it imports) that does not exist gets a warning, a CodeLens and quick fixes (repoint to the closest name, drop the line), refreshed on save; nested AGENTS.md files and their `@` imports are checked too, and an AGENTS.md element page shows the folder it applies to and whether VS Code chat loads it under chat.useAgentsMdFile and chat.useNestedAgentsMdFiles.
- Used in tab on a skill's element page: the Copilot CLI sessions that called the skill (from its skill.invoked events), with the repository, the session, the uses and a 7-day strip; the CLI reader now keeps the skill names, not only the count.
- Kind pages and element pages in the Claude Harness style: an Overview kind tile opens a searchable, filterable list of every element of that kind, and a row, a nav item or a Recently changed item opens the element page with its summary, content, frontmatter and tools, plus Copilot CLI actions (Edit, Try it, Open Copilot in a repository).
- Setup check card: the status of chat sessions, debug logs, the trace database and Copilot CLI data, with in-card buttons that switch on the opt-in sources (#11).
- Credits card: reconciles local credit figures per source against the quota used, read from GitHub on request or typed in, and names the source of every figure (#13).
- Snapshot store: every Copilot session kept as numbers only in the extension's storage, so sessions stay listed after Copilot deletes their files, with a size cap setting (#12).
- Overview page like Claude Harness's: header with the asset and repository counts, one tile per customization kind, Last sessions, Repositories and Recently changed tabs with search, and the cards below.
- BYOK models in Copilot Chat, ported from OAI Compatible Provider for Copilot and managed through the menu "Copilot Harness: Manage BYOK Models": providers, models and keys, five API modes, import from OAI Compatible, import and export, token meter and commit message generation (#38).
- Left nav like Claude Harness's: toolbar, "Search the harness", a Copilot region with the Copilot kinds and counts, a Repositories region (open folders first, each with its Sessions and kinds, Add repo and Remove repo), region and group folds, a rail with counts (Alt+Shift+B), keyboard navigation and saved state.
- Six more Overview tiles and nav kinds read from disk: Subagents, Tools, Agentic Workflows, GitHub Actions / CI, Environment and Governance & permissions.
- Instructions in two kinds, General (copilot-instructions.md, .copilot-instructions.md, AGENTS.md at any depth, CLAUDE.md) and Stack-specific (applyTo files and the folders chat.instructionsFilesLocations names); plugin folders from chat.pluginLocations, ~/.mcp.json, a plugin's mcp.json and com.github.copilot folder, and hooks declared in an agent file are read too.
- Copilot Memory as its own kind: per repository with a GitHub remote, whether memory is switched on and a link to its Copilot Memory settings page on GitHub (the memories stay on GitHub), plus .github/copilot-memories.jsonl when present.
- Skills in two kinds: Deterministic (the folder has a scripts/ file and SKILL.md names a path under scripts/) and Orchestration (every other skill).
- Hooks installed as .github/hooks/<name>/hooks.json are read, and an *.instructions.md whose applyTo matches every file counts as General instead of Stack-specific.
- PAYG models tile in the overview's kind tiles and a PAYG models page: the BYOK providers, models and global settings with whether an API key is set (never its value), and everything the Manage BYOK Models menu does as page controls and confirm cards, keys typed in VS Code's password box.
- README.md in the root like Claude Harness's: quick start, why, the main features, one section per feature, each with a 1280 px screenshot from made-up data.
- Sessions page and session detail page like Claude Harness's: a session search with filter chips, a detail page with credits, tokens, subagent diagrams and subagent card, rows in the overview and the nav open it, and Analyze and Continue session start Copilot CLI in a terminal with a model picker.
- Billing switch in the session cost card like Claude Harness's: the session's credits as a share of a Copilot plan's monthly allowance (Pro, Pro+, Business, Enterprise) or as dollars on pay as you go, remembered in the panel and started on the plan GitHub's quota reading points to.
- Free option on the Billing switch: shows the session in AI credits, because GitHub publishes no AI-credit allowance for Copilot Free.
- Release build: azure-pipelines.yml packages the VSIX on every run and publishes it to the Visual Studio Marketplace from the deploy branch.
- Marketplace-ready package: author, homepage and issue links in package.json, and a .vscodeignore that keeps session files, tasks and the pipeline out of the VSIX.
- Plugin Hunter like Claude Harness's: a button in the Overview tab bar opens a page where Copilot CLI proposes a plugin from your skills and agents in a chat, you edit the card, and Create writes it into a marketplace folder of yours in the Copilot plugin format and installs it with `copilot plugin install`.
- Marketplace support like Claude Harness: a Marketplaces section in the nav, Marketplace health and a page per marketplace read from Copilot CLI and VS Code, Sync plugin and Sync all, rename a local marketplace, and enable, disable and uninstall a plugin, each behind a confirm card.
- Command bar on the pages, ported from Claude Harness: every command sits in a labelled box (Page, File, Model and so on), and the AI commands sit at the right end of the bar.
- Commit messages: the built-in prompt follows AI Commit's guide with an optional gitmoji setting, and a diff is cut at a file boundary at 24000 characters instead of 5000.
- Pull request messages: "Generate Pull Request Message with BYOK Model" writes a title and description from the commits and diff of the branch against its base, from the Source Control title bar and the command palette, with a prompt and a base branch setting beside the commit message settings.
- Migration of the AI Commit settings: once, the ai-commit.* provider, model, temperature, language and system prompt become a BYOK provider and model selected for commit messages, and the API key moves into SecretStorage.

### Changed

- The PAYG models page is split in two: Models (per provider, with Add models) and a new Providers page (providers, global settings, import and export), and the Overview gets a Providers tile.
- The app icon is the Claude Harness node mark with the Copilot octicon in the centre node, replacing the goggles logo.
- Last sessions shows a name on Copilot CLI rows: the session's name, or its summary when it has none, first line only.

### Fixed

- CLI reader counts a missing events.jsonl as no events, not a skipped line (#10).
- The VSIX ships its yaml and jsonc-parser runtime dependencies.

