# Copilot Harness

![The Copilot Harness overview page with a tile per customization kind and the last sessions](docs/images/hero.png)

**See what your Copilot harness holds, what your sessions cost, bring your own models, and bring your Claude Code setup along.**

Copilot Harness is a local-first VS Code extension for **GitHub Copilot** and the **Copilot CLI**, the counterpart of [Claude Harness](https://github.com/alexander-kastil/claude-harness). It lists every Copilot customization (instructions, prompt files, agents, skills, hooks, MCP servers, plugins), globally and per repository, and reads the session data Copilot already writes: which sessions ran, in which repository, with which models, and what they cost in tokens and credits. Everything runs locally on your files: no background telemetry, no proxy, and no external server.

Evaluating GitHub Copilot as a **Claude Code alternative** or running both side by side? Copilot Harness connects your existing **Claude Code plugin marketplaces** live in Dual-Use mode, copies and converts plugins with SHA-256 hash tracking without touching your Claude repo, imports workspace and global Claude assets, and exports your `.github/` Copilot harness to the open **`AGENTS.md`** convention.

It also adds your own models to Copilot Chat: any OpenAI-compatible, OpenAI Responses, Ollama, Anthropic or Gemini endpoint appears in the model picker, with your own key. BYOK models run on your own provider accounts and keys; Copilot Harness adds no charge.

## Quick start

1. Open the Extensions view (Ctrl+Shift+X), search for **Copilot Harness**, and click **Install**, or run `code --install-extension integrations-at.copilot-harness`.
2. Click **Copilot Harness** in the status bar (`Ctrl+Alt+C`), or run **Copilot Harness: Open** from the Command Palette.
3. Click the Copilot icon in the editor title bar (`Ctrl+Alt+F1`) to open a Copilot CLI terminal in the editor area beside your open files.
4. Pick an item in the left nav, or a session in **Last sessions**. To add your own models, run **Manage BYOK Models**, or open the **PAYG models** tile.
5. Coming from Claude Code? Press `F1` and run **Copilot Harness: Connect Claude Marketplace...** (Dual-Use or Convert & Sync) or **Copilot Harness: Import from Claude...**. To share a `.github/` harness across tools, run **Copilot Harness: Convert Harness to AGENTS.md**.

Requires VS Code 1.119 or newer. The Copilot CLI is optional: its sessions are read from `~/.copilot` when that folder exists.

## Switching from Claude Code to GitHub Copilot

Moving an established coding workflow should not mean rebuilding your **Claude Code skills**, **plugins**, **marketplaces**, **rules**, **agents**, **hooks**, and **MCP servers** from scratch. Copilot Harness bridges **Claude Code** and **GitHub Copilot** locally on your machine:

- **Connect Claude Marketplace (`F1` -> `Copilot Harness: Connect Claude Marketplace...`):** Pick a local Claude Code marketplace (auto-discovered from `~/.claude/plugins/known_marketplaces.json` or via folder picker) and choose one of two modes:
  - **Dual-Use in Place:** Adds non-conflicting Copilot sidecar files (`.github/plugin/marketplace.json`, `.github/plugin/plugin.json`, `com.github.copilot/agents/*.agent.md`, `com.github.copilot/commands/*.prompt.md`, and `com.github.copilot/hooks/hooks.json`) beside your Claude files, shares `skills/*/SKILL.md` and `.mcp.json` live, and registers the directory marketplace in `~/.copilot/settings.json` (Global) or `.vscode/settings.json` `chat.pluginLocations` (Workspace). Every Claude source file stays untouched.
  - **Convert & Sync:** Copies and converts selected plugins into `~/.copilot/installed-plugins/<marketplace>/` (Global) or `.github/plugins/` (Workspace) with deterministic SHA-256 hash tracking, leaving the source Claude marketplace repository completely untouched.
- **Sync Claude Marketplaces (`F1` -> `Copilot Harness: Sync Claude Marketplaces`):** Incrementally refreshes all connected Dual-Use and Convert & Sync marketplaces after plugin updates and reports plugins removed from source.
- **Import from Claude (`F1` -> `Copilot Harness: Import from Claude...`):** Analyzes open workspaces (`CLAUDE.md`, `.claude/`, `.mcp.json`, repo plugins), global config (`~/.claude`, `~/.claude.json`), and installed marketplace plugins (`~/.claude/plugins`), previews every target path, and imports selected items into GitHub Copilot's native layout without modifying any Claude files.
- **Local-only and transparent:** Everything runs locally against files on disk. Nothing phones home, no secrets are logged, and nothing joins your agent sessions.

![Mapping of Claude Code rules, skills, commands, marketplaces, MCP servers, agents, and hooks to GitHub Copilot and AGENTS.md](docs/images/claude-to-copilot.png)

| Claude Code concept | How Copilot Harness handles it |
| --- | --- |
| `CLAUDE.md` & `.claude/rules/` | Maps to `.github/copilot-instructions.md` and `.github/instructions/*.instructions.md` (with `applyTo` preserved) or `~/.copilot/` globally |
| `skills/*/SKILL.md` | Shared 1:1 live in Dual-Use mode, or copied and normalized into `.github/skills/` and `~/.copilot/skills/` |
| `commands/*.md` | Converted to `.github/prompts/*.prompt.md` (`com.github.copilot/commands/` in Dual-Use plugins, or `~/.copilot/skills/` globally) |
| `.claude-plugin/plugin.json` & marketplaces | Dual-Use via `.github/plugin/` sidecars + `~/.copilot/settings.json`, or SHA-256 hash-synced into `~/.copilot/installed-plugins/` or `.github/plugins/` |
| `.mcp.json` / `~/.claude.json` MCP servers | Converted to `.vscode/mcp.json` (`servers` with `${input:...}` prompts) or `~/.copilot/mcp-config.json` (`mcpServers` with `type: "local"` / `"http"`) |
| `agents/*.md` | Converted to `.github/agents/*.agent.md` or `com.github.copilot/agents/*.agent.md` with Claude tools mapped to Copilot tools (`read`, `search`, `edit`, `execute`, `web`, `agent`) |
| Command `hooks` | Converted to Copilot `hooks.json` (`version: 1` with `sessionStart`, `preToolUse`, `postToolUse`, `agentStop`); Claude-only JS hook modules are safely skipped and reported |

## Convert Harness to AGENTS.md

Run **`Copilot Harness: Convert Harness to AGENTS.md`** (`F1`) to export an open workspace's `.github/` Copilot harness non-destructively into the open **`AGENTS.md`** convention for cross-tool portability:

- **Root `AGENTS.md`:** Combines `.github/copilot-instructions.md`, inline multi-glob `.github/instructions/*.instructions.md` rules, a summary of `.github/agents/*.agent.md` roles, directory pointers, and an index of exported skills.
- **Nested `<dir>/AGENTS.md`:** Scoped `.github/instructions/*.instructions.md` files whose `applyTo` targets a single existing subdirectory (such as `src/api/**`) are exported to `<dir>/AGENTS.md` and linked from root `AGENTS.md`.
- **`.agents/skills/<slug>/SKILL.md`:** Copies `.github/skills/` folders (including scripts and references) and converts `.github/prompts/*.prompt.md` files without overwriting existing skills.
- **Non-destructive:** Never deletes or modifies any file under `.github/`. When `AGENTS.md` already exists, asks whether to **Skip**, **Overwrite**, or **Append**, and logs every action to the output channel.

## What it reads

Customizations live in the workspace, each VS Code profile, `~/.copilot`, `~/.claude`, `~/.agents` and installed plugins. Session data sits in chat session files, debug logs, a trace database and the Copilot CLI's session state, and Copilot deletes some of it over time.

Copilot Harness reads all of it read-only. There is no proxy or server. Only numbers and names are kept: no prompt or response text, and of a customization file only its frontmatter keys.

## Features

| Feature | What it does |
| --- | --- |
| [Switching from Claude Code](#switching-from-claude-code-to-github-copilot) | Connects Claude Code marketplaces (Dual-Use or Convert & Sync) and imports rules, skills, commands, agents, hooks, and MCP servers |
| [Convert Harness to AGENTS.md](#convert-harness-to-agentsmd) | Exports `.github/` instructions, scoped rules, skills, prompts, and agents non-destructively to `AGENTS.md` and `.agents/skills/` |
| [Overview](#overview) | A tile per customization kind, your last sessions, repositories and recent changes |
| [Customizations](#customizations) | Every kind across the workspace, every VS Code profile, `~/.copilot`, `~/.claude`, `~/.agents` and plugins |
| [Sessions](#sessions) | Chat sessions, debug logs, the trace database and Copilot CLI sessions in one list, with turns, models, tokens and credits |
| [Repositories](#repositories) | Customizations by kind, sessions and credits of the last 7 days, last session |
| [Credits](#credits) | Local credit figures against the quota GitHub reports, and the unexplained remainder |
| [Usage history](#usage-history) | AI credits per day, month and project, and which Copilot plan the work would have fitted |
| [Worktrees](#worktrees) | The git worktrees of a repository with the Copilot sessions that ran in each, with stale tags, remove and prune |
| [MCP servers](#mcp-servers) | The servers of `.vscode/mcp.json`, the VS Code user `mcp.json` and the Copilot CLI config, a switch for each CLI server, add and copy between the files |
| [Permissions](#permissions) | The Copilot CLI's permission mode, trusted folders, URL rules and approved tools, and VS Code's chat auto-approve settings |
| [Sync instructions](#sync-instructions) | Keep `copilot-instructions.md`, `AGENTS.md` and `CLAUDE.md` aligned, with compare and a backup before every overwrite |
| [Scaffold Repo Harness](#scaffold-repo-harness) | Starter `copilot-instructions.md`, `AGENTS.md`, instructions files and a hooks file for a repository, only what is missing |
| [Fix harness](#fix-harness) | Repairs old `.chatmode.md` files, files in the wrong folder, a hook file Copilot does not read and frontmatter that does not parse, in every repository |
| [Share](#share) | Exports skills, agents, prompts, instructions, hooks and MCP servers as one bundle, and imports a bundle into a repository, `~/.copilot` or the VS Code user folder |
| [BYOK models](#byok-models-in-copilot-chat) | Your providers and models in the Copilot Chat model picker, five API modes, keys in VS Code's secret storage |
| [PAYG models page](#payg-models-page) | Everything Manage BYOK Models does, as a page |
| [Plugin Hunter](#plugin-hunter) | Copilot proposes a plugin from your skills and agents and creates it in a marketplace you own |
| [Copilot CLI terminals](#copilot-cli-terminals) | Opens Copilot CLI in the editor area beside open files, moves panel terminals up, and adds files to context |
| [Status bar & remaining grant](#status-bar-and-remaining-grant) | Opens Copilot Harness from the left status bar (`Ctrl+Alt+C`) and visualizes your remaining monthly grant on the right |
| [Commit messages](#commit-messages-and-token-meter) | Commit and pull request messages from a BYOK model |

## Overview

![The overview page with a tile per customization kind and the Last sessions list](docs/images/overview.png)

The overview shows the asset and repository counts and a tile per customization kind with its global count, plus a **PAYG models** tile. Three tabs with a search box sit below:

- **Last sessions:** up to 300 sessions with source, repository, start, turns, models, tokens and credits. A Copilot CLI row shows the session's name, or its summary when it has none.
- **Repositories:** every repository with its counts per kind.
- **Recently changed:** the 100 customization files changed last.

The Setup, Credits and Snapshots cards follow.

## Customizations

![The Orchestration skills kind page listing the skills of the profile and of installed plugins, grouped by scope](docs/images/tree.png)

The left nav has two regions. **Copilot** holds the global customizations. **Repositories** holds each repository, open folders first, with its kinds and **Sessions**.

| Kind | In a repository |
| --- | --- |
| Instructions | `.github/copilot-instructions.md`, `.github/instructions/*.instructions.md`, `AGENTS.md`, `CLAUDE.md` |
| Prompt files | `.github/prompts/*.prompt.md` |
| Agents | `.github/agents/*.agent.md`, `.claude/agents/*.md` |
| Skills | `SKILL.md` folders in `.github/skills`, `.claude/skills` and `.agents/skills` |
| Hooks | `.github/hooks/*.json`, `.github/hooks.json`, the hooks in `.claude/settings.json` |
| MCP servers | `.vscode/mcp.json`, `.mcp.json` |
| Plugins | `.github/plugins` and installed plugins (read-only) |

The profiles of Code, Code - Insiders, VSCodium and Cursor are all read. A row opens its file in the editor. **Add repo** and **Remove repo** change the list (remove only hides a repository). The nav has a filter, folds, sorting by recent or name, keyboard navigation, and collapses to a rail of icons with counts (Alt+Shift+B). Its state is kept between sessions.

## Sessions

![The Sessions page listing chat, debug log and Copilot CLI sessions with repository, branch, duration, subagents and credits](docs/images/sessions.png)

| Source | What is read |
| --- | --- |
| Chat | VS Code chat session files of every installed VS Code variant: title, turns, models and times, rescanned incrementally |
| Debug log | Copilot Chat debug logs: tokens per call, tool counts and subagent runs |
| Trace DB | The OpenTelemetry trace database, opened read-only: token, cache and credit figures |
| CLI | Copilot CLI session state under `~/.copilot`: workspace, repository, branch, models, tool, subagent and skill counts, and every usage snapshot |

## Repositories

![The Repositories tab with each repository's customization counts, sessions and credits of the last 7 days](docs/images/repositories.png)

The **Repositories** tab and region list every repository with its customization counts per kind, its sessions and credits over the last 7 days, and its last session.

## Credits

![The Credits card setting local credit figures per source against the quota used, with the unexplained remainder](docs/images/credits.png)

The Credits card sets the credit figures from your local session data, per source, against the quota used. The quota is read from GitHub with your signed-in GitHub session when you press the button, and no token is stored. You can also type it in. Every figure names its source, and the remainder no local data explains is shown on its own.

## Usage history

The **Usage history** page, in the Tools rows of the nav, shows the AI credits your sessions used per day, per month and per project over 30 days, 90 days or 12 months, with a project filter. A session counts once, with the best credit figure of its sources, on the day it ended. Pay as you go prices a credit at $0.01.

- **Plan advice:** the page adds up what the same months would have cost on pay as you go and on Copilot Pro, Pro+ and Max (price plus $0.01 for each credit beyond the allowance) and names the cheapest. Months before your first use are left out.
- **Your plan:** the monthly chart draws the allowance of the plan the Credits card detected, or the one you picked on the cost card.
- **Left out:** sessions without a credit figure, such as cloud agent runs or sessions from before debug logging was on, are counted apart.

## Worktrees

The **Worktrees** page, in the Tools rows of the nav, lists the git worktrees of a repository from the nav: branch, changed files, upstream, and the Copilot sessions whose working folder is that worktree.

- **Stale:** a worktree is tagged when git reports it prunable, when its branch's upstream is gone, or when no Copilot session ran in it for the days you choose.
- **Remove and Prune:** each asks on a card naming what git will do first. Remove runs `git worktree remove` without `--force`, so git refuses a worktree with changes or a lock.

## MCP servers

The **MCP servers** page, in the Tools rows of the nav, lists the servers of three files: `.vscode/mcp.json` of each repository the nav lists, the `mcp.json` of your VS Code user folder and the Copilot CLI's `~/.copilot/mcp-config.json`. It shows a server's name, transport and command line or URL, never an env value or a header.

- **Switch:** each Copilot CLI server has an On/Off switch. Off lists the server in `disabledMcpServers` of `~/.copilot/settings.json`, the key the CLI itself writes, and it applies to the next CLI session. It applies at once, with no Save step. VS Code keeps its own on/off state outside these files, so its servers have no switch here.
- **Add:** a name plus a command with arguments, or a URL, written in the shape of the file you pick (`servers` with `stdio` for VS Code, `mcpServers` with `local` and `tools` for the CLI). A card names the file first.
- **Copy:** copies one server to another file, converting its shape. A server that needs a VS Code `${input:...}` cannot go to the CLI; between VS Code files the input it names goes along. The card says that an env value or header is copied too.
- **Safe:** every edit changes only its own keys; other keys and comments stay. A file that is not valid JSON is left as it is.

## Permissions

The **Permissions** page, in the Tools rows of the nav, edits what Copilot asks about, in two places. Every change asks on a card that names the file and the key first.

- **Copilot CLI modes:** `defaultPermissionMode` (manual, assisted, allow-all) and `defaultMode` (interactive, plan, autopilot) in `~/.copilot/settings.json`. They apply to interactive sessions; `-p`, `--server` and `--acp` runs need the `--allow-all-tools` and `--autopilot` flags.
- **Trusted folders:** `trustedFolders` in `~/.copilot/config.json`, with its comment header kept.
- **URL rules:** `allowedUrls` and `deniedUrls` in `~/.copilot/settings.json`.
- **Approved tools by folder:** the file writes, commands (`git:*` covers git and every verb after it) and MCP tools that `~/.copilot/permissions-config.json` approves per folder. The CLI has no deny list for tools in any file, so there is none on the page.
- **VS Code chat:** `chat.tools.global.autoApprove`, `chat.tools.terminal.enableAutoApprove` and the rule maps `chat.tools.terminal.autoApprove`, `chat.tools.edits.autoApprove` and `chat.tools.urls.autoApprove` of your user settings. A rule can be added, flipped between approve and ask first, and removed; a rule with match options is shown and removed, never rewritten.

## Sync instructions

The **Sync instructions** page, in the Tools rows of the nav, keeps the instruction files of one scope aligned. Pick a scope (Global or a repository) and a source file; the other files receive its text. Nothing is written until you confirm.

- **Files:** for a repository, `.github/copilot-instructions.md`, `AGENTS.md` and `CLAUDE.md`. For Global, `~/.copilot/copilot-instructions.md`, `~/.codex/AGENTS.md`, `~/.agents/AGENTS.md`, `~/.gemini/GEMINI.md` and `~/.claude/CLAUDE.md`.
- **Source:** the first file that exists, unless you choose another. Each other file shows as in sync, differs or missing; a missing file is created.
- **Compare:** opens a file and what Sync would write side by side.
- **Sync:** a card names every file to create or overwrite. The files it overwrites are copied to the extension's storage first, and the source is never changed.
- **Left alone:** path-scoped `*.instructions.md` files keep their own `applyTo`, so they are counted and never written. `@imports` in the source are not followed by the other tools, so the page tags how many there are.

## Scaffold Repo Harness

Scaffold Repo Harness is a command plus a button, not a page of its own. **Scaffold repo...** on the Sync instructions page, or the command **Copilot Harness: Scaffold Repo Harness...**, writes the starter Copilot files of a repository. Fill in a summary, areas as `name=globs` lines and rules, press **Preview** to see what would be created or skipped, then **Create**.

- **Files:** `.github/copilot-instructions.md`, `AGENTS.md`, one `.github/instructions/<area>.instructions.md` per area with its `applyTo` (a starter file when there is no area) and an empty `.github/hooks/hooks.json`.
- **Safe:** only missing files are written. An existing file is never touched.

## Fix harness

The **Fix harness** page, in the Tools rows of the nav, reads every repository in the nav, not only the open workspace, and lists what Copilot will not pick up as it stands. Nothing changes until you press a repository's **Fix** button and confirm the card, which names every file and every change.

- **Old chat modes:** a `.chatmode.md` file in `.github/chatmodes` (or in `.github/agents`) moves to `.github/agents/<name>.agent.md`. The content stays.
- **Wrong folder:** a `.prompt.md` or `.instructions.md` file in `.github/agents`, an `.agent.md` or `.instructions.md` file in `.github/prompts`, and the other combinations, move to the folder of their kind.
- **Hook file:** `.github/hooks.json` is not a location Copilot reads; the file moves to `.github/hooks/hooks.json`.
- **Frontmatter:** a block that is not closed gets its closing `---`, and a plain value with a colon followed by a space (`description: Use when: ...`) is quoted. A SKILL.md without a `name` gets its folder name. A file the page cannot repair safely is listed with the reason and left as it is.
- **Safe:** a move never overwrites a file that exists; the row says so instead. Each original is copied to the extension's storage before it changes, and the page names the folder.

## Share

The **Share** page, in the Tools rows of the nav, exports harness files as one zip bundle and imports a bundle someone shared.

- **Export:** pick skills, agents, prompts, instructions (`*.instructions.md`, `copilot-instructions.md`, `AGENTS.md`), hook files and MCP servers from Global or any repository, filter by name, and press Preview. The preview lists every file in the bundle and names the keys that look like secrets, without their values. Save writes the bundle where you choose. Items from plugins are not offered.
- **Format:** every file keeps its native format (`skills/<name>/SKILL.md`, `agents/<name>.agent.md`, `hooks/<name>/hooks.json` with the scripts it runs from `.github/hooks/`, `mcp/<name>.json`), next to a `manifest.json`, so a bundle also unpacks by hand.
- **Import:** open a bundle, tick the entries, pick a repository, `~/.copilot` or the VS Code user folder, and review. The page lists each file it would write. Entries that already exist are skipped, or replaced with **Replace**, which copies them to the extension's storage first. An MCP server is merged into the target file and the other servers and comments stay. Hook scripts are repointed when the target is not a repository.
- **Checks:** a bundle is read with the checks of its kind (a skill needs a SKILL.md with a description, an agent a frontmatter block, a hook a `hooks` object, a server a url or a command) and a path that leaves its folder is refused. A target that has no place for a kind, such as prompt files in `~/.copilot`, says so.

## BYOK models in Copilot Chat

![The Manage BYOK Models menu listing providers with their API modes and the models of each](docs/images/byok.png)

Copilot Harness registers as a language model provider, so your models appear in the Copilot Chat model picker next to Copilot's own. It is ported from OAI Compatible Provider for Copilot.

- **Providers:** an ID, a base URL, an API mode, extra headers and a key. Keys live in VS Code's secret storage.
- **API modes:** OpenAI Chat Completions, OpenAI Responses, Ollama, Anthropic and Gemini.
- **Models:** add them from a provider's live model list, or by hand.
- **Import and export:** import your OAI Compatible settings, or a file someone exported. An export file holds the keys in plain text.
- **Retries:** on 429, 500, 502, 503 and 504, with an optional delay between requests.

Run **Manage BYOK Models** from the Command Palette for the menu.

## Local models

Copilot Chat can use models that run on your own machine. A provider whose base URL points at this machine (`localhost`, `127.0.0.1`, `[::1]` or `0.0.0.0`) needs no API key: no key prompt appears, no `Authorization` header is sent, and the connection check, the model list, chat and commit messages all work without one. A key you do store for such a provider is still sent. Remote providers keep asking for theirs.

| Server | Base URL | API mode |
| --- | --- | --- |
| LM Studio | `http://localhost:1234/v1` | `openai` |
| Ollama | `http://localhost:11434` | `ollama` (native API) |
| Ollama, OpenAI-compatible | `http://localhost:11434/v1` | `openai` |
| Other OpenAI-compatible servers (llama.cpp, vLLM, LocalAI) | the server's `/v1` URL | `openai` |

**Set Up a Local Model** is a wizard in the Command Palette, and in the **Manage BYOK Models** menu under Actions:

1. Pick LM Studio, Ollama or another OpenAI-compatible server.
2. Confirm or change the base URL.
3. Confirm or change the provider ID (`lmstudio`, `ollama` or `local`). An existing provider with that ID only gets the new models.
4. The wizard contacts the server. If it is not running, you can change the URL or save the provider anyway and add models later.
5. Pick models from the server's live list (or type an ID), then set the context length (default 32768), the output limit (default 8192) and vision.

The provider is saved with no key, and its models appear in the Copilot Chat model picker. Start the server first and load a model that supports tool calling, because Copilot agent mode sends tools with every request.

**Context size.** A local server decides how much context a model gets. Ollama's default depends on your GPU memory (4096 tokens on an 8 GB GPU), which is too small for agent mode. When you pick Ollama in the wizard, Copilot Harness uses the native API and sends the context length you chose as `num_ctx` with every request, stored as `"extra": {"options": {"num_ctx": 32768}}` on the model. A larger context needs more memory, so lower it if the model fails to load. With the OpenAI-compatible API (LM Studio, or Ollama under `/v1`) the request cannot set the context, so set it where the model is loaded: the context length in LM Studio's model load settings, or `OLLAMA_CONTEXT_LENGTH` for Ollama. Keep the context length of the Copilot Harness model equal to that value, because it drives the token meter.

## PAYG models page

![The PAYG models page with every BYOK provider and its models, context size, output limit and vision support](docs/images/payg.png)

The **PAYG models** tile opens a page with every BYOK provider (base URL, API mode, header names, model count and whether a key is set, never its value) and every model. Each action of the Manage BYOK Models menu is a control on the page, with a confirm card before each change: add, edit and remove providers, set or remove keys (typed into VS Code's password box), fetch and add a provider's models, edit model fields and the global settings, import from OAI Compatible or a file, and export.

## Plugin Hunter

![Plugin Hunter with a chat that asks for a team plugin, and the proposal: a writing-helpers plugin with two skills and one agent, ready to create in a local marketplace](docs/images/plugin-hunter.png)

**Plugin Hunter**, in the AI group of the Overview tab bar, has Copilot propose a plugin from your skills and agents and creates it in a marketplace you own. Pick a local marketplace (a folder registered with `copilot plugin marketplace add` that holds a `marketplace.json`), say what the plugin should do, and Copilot answers with proposal cards listing the skills and agents it would bundle, each marked when your copy differs from its source. Replace and Add refine the proposal. **Create** writes the plugin in Copilot's format (`.github/plugin/plugin.json`, `skills/`, `agents/`), adds it to the marketplace's `marketplace.json` and installs it with Copilot CLI. Each hunt runs Copilot CLI in the background, asks once per conversation before it starts, and counts against your Copilot credits. Past hunts stay in the **History** tab.

## Copilot CLI terminals

Every terminal Copilot Harness opens (including **New Copilot Terminal**, **Open Copilot Here**, Edit, Try it, Analyze, Continue and plugin actions) opens in the **editor area beside your open files** by default so you can review code side by side with the CLI.

- **New Copilot Terminal (`Ctrl+Alt+F1`):** opens a Copilot CLI terminal in the editor area beside your open files, from the Copilot icon button in the editor title bar or the Command Palette.
- **Open Copilot Here:** opens a Copilot CLI terminal in a workspace folder (picking one when several are open) or your home folder.
- **Move Terminal to Editor Area:** moves an already-running terminal from the bottom panel into the editor area beside your open files (available from the Command Palette and by right-clicking a panel terminal tab).
- **Add to Copilot Context:** right-click files or folders in Explorer to insert `@path` mentions into the active terminal without pressing Enter.

Configure placement (`editor` or `panel`), side-by-side split, executable and extra CLI arguments under `copilotHarness.terminal.*`.

## Status bar and remaining grant

- **Copilot Harness opener (`Ctrl+Alt+C`):** sits on the left of the status bar and opens the Copilot Harness panel in one click.
- **Remaining grant indicator:** sits on the right of the status bar (`mo 90%`), reading your monthly premium grant silently through VS Code's signed-in GitHub session (no token is stored). Hovering shows a bullet bar of your remaining monthly allowance, threshold markers, a billing-month time-remaining tick, and the reset countdown (`dd:hh:mm`). Turns amber at or below `copilotHarness.quota.warnRemainingPercent` (default `25%`) and red at or below `copilotHarness.quota.criticalRemainingPercent` (default `10%`). Click to open Copilot Harness.

## Commit messages and token meter

![The Source Control view with the generate commit message button, and the token meter in the status bar](docs/images/commit.png)

- **Commit messages:** **Generate Commit Message with BYOK Model**, the wand in the Source Control title bar, writes the message with a model you marked for commit generation, in one of 14 languages and with your own prompt if you set one. It reads up to 24,000 characters of the staged diff, cut at a file boundary with the omitted files listed, and can write Gitmoji or plain messages. A progress notification has **Stop**.
- **Pull request messages:** **Generate Pull Request Message with BYOK Model**, in the Source Control title bar and the Command Palette, writes a title and description from the branch's commits and its diff against the base branch, with the same model. The result opens as a Markdown document and is copied to the clipboard. Its prompt and base branch are settings on the Providers page.

## Other extensions in the Harness family

- **Antigravity Harness** (`integrations-at.antigravity-harness`, [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=integrations-at.antigravity-harness) | [GitHub](https://github.com/alexander-kastil/antigravity-harness)): Local-first harness browser, session viewer, and Claude Code bridge for Google Antigravity (`agy` CLI).
- **Claude Harness** (`integrations-at.claude-harness`, [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=integrations-at.claude-harness) | [GitHub](https://github.com/alexander-kastil/claude-harness)): Visual harness engineering for Claude Code: inspect agents, skills, hooks, and rules per session, and export to open `AGENTS.md` conventions.

## License

Copilot Harness License 1.0: internal use, no redistribution or derived works. (c) 2026 Alexander Kastil, [integrations.at](https://integrations.at). See [LICENSE](LICENSE).
