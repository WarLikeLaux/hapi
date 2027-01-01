/**
 * Kill switch for the peer-session MCP tools (`list_peers` / `search_peers` /
 * `inspect_peer` / `ping_peer` / `spawn_peer`) and fork group, project and launch tools.
 *
 * Set `HAPI_DISABLE_PEER_TOOLS=1` in the runner environment to stop wrapped
 * agents from browsing, messaging, or spawning other HAPI sessions:
 * the tools are not registered on the session MCP server, not advertised via
 * `--allowedTools` / `--tools`, and the peer steer block is dropped from
 * flavor system prompts. The core module refuses as defense in depth, so
 * `hapi ping-peer` / `inspect-peer` / `search-peers` / `spawn-peer` from inside a wrapped agent shell fails
 * loudly instead of silently bypassing the switch. Operators who keep the
 * variable unset in their interactive shell keep full CLI access.
 */

export const PROJECT_TOOL_NAMES = ['list_projects', 'add_project', 'remove_project', 'update_project', 'delete_project'] as const;

export const PEER_TOOL_NAMES = ['review_report', 'list_peers', 'search_peers', 'ping_peer', 'inspect_peer', 'spawn_peer', 'pin_group', 'read_title_state', 'unlock_title', 'add_group_chat', 'arrange_group_tabs', 'create_group', 'list_groups', 'get_group', 'list_launch_options', 'launch_agent', ...PROJECT_TOOL_NAMES] as const;

export function isPeerToolsDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
    return ['true', '1', 'yes'].includes((env.HAPI_DISABLE_PEER_TOOLS ?? '').toLowerCase());
}
