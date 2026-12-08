// Host side of the MCP servers page: reads the three MCP files and posts the servers, and answers the page's switch, add and
// copy presses. The webview asks for confirmation before it sends a write; the host still checks every file against what it lists.
import type * as vscode from 'vscode';
import { navListing } from './nav-host';
import { HarnessPanel } from './panel';
import { addMcpServer, readMcpServers, syncMcpServer, toggleMcpServer, type McpRepo } from './readers/mcp-servers';
import { currentEnv } from './readers/paths';

const repos = (): McpRepo[] => (navListing()?.repos ?? []).map((r) => ({ path: r.path, name: r.name }));

export function registerMcpServers(context: vscode.ExtensionContext): void {
  const post = (note?: string): void => {
    const state = readMcpServers(currentEnv(), repos());
    HarnessPanel.post({ type: 'mcpServers', state: note ? { ...state, note } : state });
  };

  context.subscriptions.push(
    HarnessPanel.onMessage((m) => {
      const env = currentEnv();
      switch (m.type) {
        case 'ready':
        case 'mcpServersRead':
          return post();
        case 'mcpToggle':
          return post(toggleMcpServer(env, m.name, m.on));
        case 'mcpAdd':
          return post(addMcpServer(env, repos(), m.to, m.spec));
        case 'mcpSync':
          return post(syncMcpServer(env, repos(), m.name, m.from, m.to));
      }
    })
  );
}
