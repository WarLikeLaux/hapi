import { READ_TITLE_STATE_DESCRIPTION, unlockTitleSchema, UNLOCK_TITLE_DESCRIPTION, addGroupChatSchema, ADD_GROUP_CHAT_DESCRIPTION, arrangeGroupTabsSchema, ARRANGE_GROUP_TABS_DESCRIPTION } from '@/modules/pingPeer/groupTools';
import { pinGroupSchema, PIN_GROUP_DESCRIPTION, groupInfoSchema, GROUP_INFO_DESCRIPTION, GROUP_LIST_DESCRIPTION, createGroupSchema, GROUP_CREATE_DESCRIPTION } from '@/modules/pingPeer/groupTools';
/**
 * HAPI MCP STDIO Bridge
 *
 * Minimal STDIO MCP server exposing HAPI tools such as `change_title`, `display_image`, `display_video`, `display_media`, `list_peers`, `ping_peer`, `inspect_peer`, `spawn_peer`, and `close_session`.
 * On invocation it forwards the tool call to an existing HAPI HTTP MCP server
 * using the StreamableHTTPClientTransport.
 *
 * Configure the target HTTP MCP URL via env var `HAPI_HTTP_MCP_URL` or
 * via CLI flag `--url <http://127.0.0.1:PORT>`.
 *
 * Note: This process must not print to stdout as it would break MCP STDIO.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { z } from 'zod';
import { PeerDeliveryModeSchema } from '@/modules/pingPeer/deliveryMode';
import { DISPLAY_IMAGE_TOOL_DESCRIPTION, DISPLAY_MEDIA_TOOL_DESCRIPTION, DISPLAY_VIDEO_TOOL_DESCRIPTION } from '@/modules/common/displayToolDescriptions';
import { CHANGE_TITLE_TOOL_DESCRIPTION } from '@/modules/common/titleInstruction';
import {
  INSPECT_PEER_TOOL_DESCRIPTION,
  LIST_PEERS_INCLUDE_INACTIVE_PARAM_DESCRIPTION,
  LIST_PEERS_TOOL_DESCRIPTION,
  PEER_DELIVERY_MODE_DESCRIPTION,
  PEER_WAKE_PARAM_DESCRIPTION,
  PEER_REPLY_VIA_PARAM_DESCRIPTION,
  PEER_WAIT_FOR_REPLY_PARAM_DESCRIPTION,
  PING_PEER_TOOL_DESCRIPTION,
  SESSION_ID_PREFIX_PARAM_DESCRIPTION,
  SPAWN_PEER_TOOL_DESCRIPTION,
} from '@hapi/protocol/sessionCitation';
import { buildSessionTitleMcpInstructions } from '@/modules/common/sessionTitlePrompt';
import { launchAgentSchema, launchOptionsSchema, LAUNCH_AGENT_DESCRIPTION, LAUNCH_OPTIONS_DESCRIPTION } from '@/modules/pingPeer/launchAgentTools';
import { closeSessionSchema, CLOSE_SESSION_DESCRIPTION } from '@/modules/common/closeSessionTool';
import { usageSchema, USAGE_DESCRIPTION } from '@/modules/usage';
import { SESSION_NAME_MAX_LENGTH } from '@hapi/protocol';
import { CREATABLE_AGENT_FLAVORS } from '@hapi/protocol/modes';
import { PermissionModeSchema } from '@hapi/protocol/schemas';
import { projectTools } from '@/modules/pingPeer/projectTools';
import { isPeerToolsDisabled, PEER_TOOL_NAMES, PROJECT_TOOL_NAMES } from '@/modules/common/peerTools';
import {
  SESSION_JOB_TOOL_DESCRIPTION,
  SESSION_JOB_TOOL_NAME,
  sessionJobInputSchema,
} from '@/modules/sessionJob/sessionJobMcp';
import {
  SESSION_WAITING_TOOL_DESCRIPTION,
  SESSION_WAITING_TOOL_NAME,
  sessionWaitingInputSchema,
} from '@/modules/sessionWaiting/sessionWaitingMcp';

const DEFAULT_TOOL_NAMES = ['change_title', 'display_image', 'display_video', 'display_media', 'list_peers', 'ping_peer', 'inspect_peer', 'pin_group', 'read_title_state', 'unlock_title', 'add_group_chat', 'arrange_group_tabs', 'create_group', 'list_groups', 'get_group', 'list_launch_options', 'launch_agent', 'get_usage', 'close_session', 'spawn_peer', SESSION_JOB_TOOL_NAME, SESSION_WAITING_TOOL_NAME, ...PROJECT_TOOL_NAMES];

function parseArgs(argv: string[]): { url: string | null; toolNames: Set<string> } {
  let url: string | null = null;
  let toolNames = new Set(DEFAULT_TOOL_NAMES);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--url' && i + 1 < argv.length) {
      url = argv[i + 1];
      i++;
    } else if (a === '--tools' && i + 1 < argv.length) {
      toolNames = new Set(argv[i + 1].split(',').map((name) => name.trim()).filter(Boolean));
      i++;
    } else if (a === '--hapi-session-id' && i + 1 < argv.length) {
      // Orphan-reap stamp only (#2003); consume so the value is not left as a stray argv token.
      i++;
    } else if (a.startsWith('--hapi-session-id=')) {
      // `--hapi-session-id=<uuid>` form — nothing further to consume.
    }
  }
  return { url, toolNames };
}

export async function runHappyMcpStdioBridge(argv: string[]): Promise<void> {
  try {
    // Resolve target HTTP MCP URL
    const { url: urlFromArgs, toolNames } = parseArgs(argv);

    // HAPI_DISABLE_PEER_TOOLS=1: drop peer tools even when explicitly listed,
    // so a wrapped agent cannot re-enable them via a stale --tools value.
    if (isPeerToolsDisabled()) {
      for (const name of PEER_TOOL_NAMES) toolNames.delete(name);
    }

    const baseUrl = urlFromArgs || process.env.HAPI_HTTP_MCP_URL || '';

    if (!baseUrl) {
      // Write to stderr; never stdout.
      process.stderr.write(
        '[hapi-mcp] Missing target URL. Set HAPI_HTTP_MCP_URL or pass --url <http://127.0.0.1:PORT>\n'
      );
      process.exit(2);
    }

    let httpClient: Client | null = null;

    async function ensureHttpClient(): Promise<Client> {
      if (httpClient) return httpClient;
      const client = new Client(
        { name: 'hapi-stdio-bridge', version: '1.0.0' },
        { capabilities: {} }
      );

      const transport = new StreamableHTTPClientTransport(new URL(baseUrl));
      await client.connect(transport);
      httpClient = client;
      return client;
    }

    // Create STDIO MCP server
    const server = new McpServer({
      name: 'HAPI MCP Bridge',
      version: '1.0.0',
    }, {
      instructions: toolNames.has('change_title') ? buildSessionTitleMcpInstructions() : undefined,
    });

    for (const tool of [
      ...projectTools.map(({ name, description, schema, annotations }) => ({ name, title: undefined, description, schema, annotations })),
      { name: 'close_session', title: 'Close Current Session', description: CLOSE_SESSION_DESCRIPTION, schema: closeSessionSchema },
      { name: 'create_group', title: 'Create Chat Group', description: GROUP_CREATE_DESCRIPTION, schema: createGroupSchema },
      { name: 'list_groups', title: 'List Chat Groups', description: GROUP_LIST_DESCRIPTION, schema: z.object({}) },
      { name: 'read_title_state', title: 'Read Current Title Protection', description: READ_TITLE_STATE_DESCRIPTION, schema: z.object({}) },
      { name: 'unlock_title', title: 'Unlock Current Chat Title', description: UNLOCK_TITLE_DESCRIPTION, schema: unlockTitleSchema },
      { name: 'add_group_chat', title: 'Add Chat to Group', description: ADD_GROUP_CHAT_DESCRIPTION, schema: addGroupChatSchema },
      { name: 'arrange_group_tabs', title: 'Arrange Group Tabs', description: ARRANGE_GROUP_TABS_DESCRIPTION, schema: arrangeGroupTabsSchema },
      { name: 'pin_group', title: 'Pin Chat Group', description: PIN_GROUP_DESCRIPTION, schema: pinGroupSchema },
      { name: 'get_group', title: 'Read Chat Group', description: GROUP_INFO_DESCRIPTION, schema: groupInfoSchema },
      { name: 'list_launch_options', title: 'List Agent Launch Options', description: LAUNCH_OPTIONS_DESCRIPTION, schema: launchOptionsSchema },
      { name: 'launch_agent', title: 'Launch Agent Session', description: LAUNCH_AGENT_DESCRIPTION, schema: launchAgentSchema },
      { name: 'get_usage', title: 'Read Collected Session Usage', description: USAGE_DESCRIPTION, schema: usageSchema },
    ]) {
      if (!toolNames.has(tool.name)) continue;
      server.registerTool<any, any>(tool.name, {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.schema,
        annotations: 'annotations' in tool ? tool.annotations : undefined,
      }, async (args: Record<string, unknown>) => {
        try {
          const client = await ensureHttpClient();
          const response = await client.callTool({ name: tool.name, arguments: args }, undefined, { timeout: 240_000 });
          return { content: response.content as any, isError: Boolean(response.isError) };
        } catch (error) {
          return { content: [{ type: 'text' as const, text: `Failed to call ${tool.name}: ${error instanceof Error ? error.message : String(error)}` }], isError: true };
        }
      });
    }

    // Register tools and forward to HTTP MCP
    const changeTitleInputSchema: z.ZodTypeAny = z.object({
      title: z.string().describe('The new title for the chat session'),
      pin: z.boolean().optional().describe('Set true to protect this title from future agent renames. Existing protected titles cannot be replaced. False does not unpin.'),
    });

    if (toolNames.has('change_title')) {
      server.registerTool<any, any>(
        'change_title',
        {
          description: buildSessionTitleMcpInstructions(),
          title: 'Change Chat Title',
          inputSchema: changeTitleInputSchema,
        },
        async (args: Record<string, unknown>) => {
          try {
            const client = await ensureHttpClient();
            const response = await client.callTool({ name: 'change_title', arguments: args });
            // Pass-through response from HTTP server
            return response as any;
          } catch (error) {
            return {
              content: [
                { type: 'text' as const, text: `Failed to change chat title: ${error instanceof Error ? error.message : String(error)}` },
              ],
              isError: true,
            };
          }
        }
      );
    }

    const linkPrInputSchema: z.ZodTypeAny = z.object({
      url: z.string().optional().describe('GitHub PR URL'),
      repo: z.string().optional().describe('owner/repo'),
      number: z.number().int().positive().optional().describe('PR number'),
      role: z.enum(['primary', 'secondary']).optional(),
    });

    if (toolNames.has('link_pr')) {
      const linkPrTool = server.registerTool<any, any>(
        'link_pr',
        {
          description: 'Attach the current HAPI session to a GitHub pull request',
          title: 'Link Pull Request',
          inputSchema: linkPrInputSchema,
        },
        async (args: Record<string, unknown>) => {
          try {
            const client = await ensureHttpClient();
            await syncLinkPrVisibilityFromHttp(client);
            if (!linkPrTool.enabled) {
              return {
                content: [
                  {
                    type: 'text' as const,
                    text: 'GitHub PR awareness is disabled in Settings → Features. Enable it, then retry link_pr.',
                  },
                ],
                isError: true,
              };
            }
            const response = await client.callTool({ name: 'link_pr', arguments: args });
            return response as any;
          } catch (error) {
            return {
              content: [
                { type: 'text' as const, text: `Failed to link PR: ${error instanceof Error ? error.message : String(error)}` },
              ],
              isError: true,
            };
          }
        }
      );
      // Start hidden until the first HTTP listTools sync confirms awareness.
      linkPrTool.disable();

      async function syncLinkPrVisibilityFromHttp(client: Client): Promise<void> {
        try {
          const listed = await client.listTools();
          const visible = listed.tools.some((tool) => tool.name === 'link_pr');
          // Guard: SDK enable/disable always emit list_changed even when unchanged.
          if (visible === linkPrTool.enabled) return;
          if (visible) linkPrTool.enable();
          else linkPrTool.disable();
        } catch {
          // Keep prior visibility on transient HTTP errors.
        }
      }

      // Periodic sync so Codex listTools tracks hub toggles without destroying
      // the cached HTTP MCP session.
      const visibilityTimer = setInterval(() => {
        void ensureHttpClient()
          .then((client) => syncLinkPrVisibilityFromHttp(client))
          .catch(() => undefined);
      }, 15_000);
      visibilityTimer.unref?.();
      void ensureHttpClient()
        .then((client) => syncLinkPrVisibilityFromHttp(client))
        .catch(() => undefined);
    }

    const displayImageInputSchema: z.ZodTypeAny = z.object({
      path: z.string().describe('Absolute filesystem path of the local image to display to the human user. This file is sent for user display, not provided to the model for image inspection'),
      title: z.string().optional().describe('Optional display title or filename shown to the human user'),
    });

    if (toolNames.has('display_image')) {
      server.registerTool<any, any>(
        'display_image',
        {
          description: DISPLAY_IMAGE_TOOL_DESCRIPTION,
          title: 'Display Image',
          inputSchema: displayImageInputSchema,
        },
        async (args: Record<string, unknown>) => {
          try {
            const client = await ensureHttpClient();
            const response = await client.callTool({ name: 'display_image', arguments: args });
            return response as any;
          } catch (error) {
            return {
              content: [
                { type: 'text' as const, text: `Failed to display image: ${error instanceof Error ? error.message : String(error)}` },
              ],
              isError: true,
            };
          }
        }
      );
    }

    const displayVideoInputSchema: z.ZodTypeAny = z.object({
      path: z.string().describe('Local filesystem path of the video to display inline (mp4 or webm)'),
      title: z.string().optional().describe('Optional display title or filename for the video'),
    });

    if (toolNames.has('display_video')) {
      server.registerTool<any, any>(
        'display_video',
        {
          description: DISPLAY_VIDEO_TOOL_DESCRIPTION,
          title: 'Display Video',
          inputSchema: displayVideoInputSchema,
        },
        async (args: Record<string, unknown>) => {
          try {
            const client = await ensureHttpClient();
            const response = await client.callTool({ name: 'display_video', arguments: args });
            return response as any;
          } catch (error) {
            return {
              content: [
                { type: 'text' as const, text: `Failed to display video: ${error instanceof Error ? error.message : String(error)}` },
              ],
              isError: true,
            };
          }
        }
      );
    }

    const displayMediaInputSchema: z.ZodTypeAny = z.object({
      path: z.string().describe('Local filesystem path of the media or file to send to the user'),
      title: z.string().trim().min(1).max(255).optional().describe('Optional display title or filename'),
    });

    if (toolNames.has('display_media')) {
      server.registerTool<any, any>(
        'display_media',
        {
          description: DISPLAY_MEDIA_TOOL_DESCRIPTION,
          title: 'Display Media',
          inputSchema: displayMediaInputSchema,
        },
        async (args: Record<string, unknown>) => {
          try {
            const client = await ensureHttpClient();
            return await client.callTool({ name: 'display_media', arguments: args }) as any;
          } catch (error) {
            return {
              content: [{ type: 'text' as const, text: `Failed to display media: ${error instanceof Error ? error.message : String(error)}` }],
              isError: true,
            };
          }
        }
      );
    }

    if (toolNames.has(SESSION_JOB_TOOL_NAME)) {
      server.registerTool<any, any>(
        SESSION_JOB_TOOL_NAME,
        {
          description: SESSION_JOB_TOOL_DESCRIPTION,
          title: 'Session-Attached Job',
          inputSchema: sessionJobInputSchema,
        },
        async (args: Record<string, unknown>) => {
          try {
            const client = await ensureHttpClient();
            const response = await client.callTool({ name: SESSION_JOB_TOOL_NAME, arguments: args });
            return response as any;
          } catch (error) {
            return {
              content: [
                {
                  type: 'text' as const,
                  text: `Failed to run session_job: ${error instanceof Error ? error.message : String(error)}`,
                },
              ],
              isError: true,
            };
          }
        }
      );
    }

    if (toolNames.has(SESSION_WAITING_TOOL_NAME)) {
      server.registerTool<any, any>(
        SESSION_WAITING_TOOL_NAME,
        {
          description: SESSION_WAITING_TOOL_DESCRIPTION,
          title: 'Session Waiting (External Block)',
          inputSchema: sessionWaitingInputSchema,
        },
        async (args: Record<string, unknown>) => {
          try {
            const client = await ensureHttpClient();
            const response = await client.callTool({ name: SESSION_WAITING_TOOL_NAME, arguments: args });
            return response as any;
          } catch (error) {
            return {
              content: [
                {
                  type: 'text' as const,
                  text: `Failed to run session_waiting: ${error instanceof Error ? error.message : String(error)}`,
                },
              ],
              isError: true,
            };
          }
        }
      );
    }

    const pingPeerInputSchema: z.ZodTypeAny = z.object({
      sessionIdPrefix: z.string().trim().min(1).describe(SESSION_ID_PREFIX_PARAM_DESCRIPTION),
      message: z.string().min(1).describe('Message text to deliver to the target session'),
      requestId: z.string().trim().min(1).max(128).optional().describe('Unique message request ID. Reuse on retries to prevent duplicate delivery'),
      deliveryMode: PeerDeliveryModeSchema.optional().describe(PEER_DELIVERY_MODE_DESCRIPTION),
      wake: z.boolean().optional().describe(PEER_WAKE_PARAM_DESCRIPTION),
      waitForReply: z.boolean().optional().describe(PEER_WAIT_FOR_REPLY_PARAM_DESCRIPTION),
      replyVia: z.enum(['caller', 'hub']).optional().describe(PEER_REPLY_VIA_PARAM_DESCRIPTION),
    });

    if (toolNames.has('ping_peer')) {
      server.registerTool<any, any>(
        'ping_peer',
        {
          description: PING_PEER_TOOL_DESCRIPTION,
          title: 'Ping Peer Session',
          inputSchema: pingPeerInputSchema,
        },
        async (args: Record<string, unknown>) => {
          try {
            const client = await ensureHttpClient();
            const response = await client.callTool({ name: 'ping_peer', arguments: args });
            return response as any;
          } catch (error) {
            return {
              content: [
                { type: 'text' as const, text: `Failed to ping peer: ${error instanceof Error ? error.message : String(error)}` },
              ],
              isError: true,
            };
          }
        }
      );
    }

    const spawnPeerInputSchema: z.ZodTypeAny = z.object({
      directory: z.string().trim().min(1)
        .describe('Working directory for the new session on the target machine (must exist there)'),
      message: z.string().min(1).describe('Required first user message (the remit). Empty spawn is a failed spawn.'),
      name: z.string().trim().min(1).max(SESSION_NAME_MAX_LENGTH).optional().describe('Session display name'),
      machine: z.string().trim().min(1).optional()
        .describe(
          'Optional target runner: hub machine UUID or hostname (metadata.host / displayName from GET /api/machines). '
          + 'Omit to spawn on this host.'
        ),
      agent: z.enum(CREATABLE_AGENT_FLAVORS as unknown as [string, ...string[]]).optional()
        .describe('Agent flavor override. When omitted, uses hub peerSpawnDefaults then stock claude.'),
      model: z.string().trim().min(1).optional()
        .describe('Model override for the resolved agent flavor.'),
      effort: z.string().trim().min(1).optional()
        .describe('Effort override (flavor-dependent).'),
      sessionType: z.enum(['simple', 'worktree']).optional()
        .describe('simple or worktree. Default simple (use directory as cwd). worktree creates a new tree from directory.'),
      permissionMode: PermissionModeSchema.optional()
        .describe(
          'Permission mode for the new session. Omit to use hub launch policy. '
          + 'Pass only to tighten or when the operator names a mode — do not clone the parent session.'
        ),
      waitForReply: z.boolean().optional().describe(PEER_WAIT_FOR_REPLY_PARAM_DESCRIPTION),
      replyVia: z.enum(['caller', 'hub']).optional().describe(PEER_REPLY_VIA_PARAM_DESCRIPTION),
    });

    if (toolNames.has('spawn_peer')) {
      server.registerTool<any, any>(
        'spawn_peer',
        {
          description: SPAWN_PEER_TOOL_DESCRIPTION,
          title: 'Spawn Peer Session',
          inputSchema: spawnPeerInputSchema,
        },
        async (args: Record<string, unknown>) => {
          try {
            const client = await ensureHttpClient();
            const response = await client.callTool({ name: 'spawn_peer', arguments: args });
            return response as any;
          } catch (error) {
            return {
              content: [
                { type: 'text' as const, text: `Failed to spawn peer: ${error instanceof Error ? error.message : String(error)}` },
              ],
              isError: true,
            };
          }
        }
      );
    }

    const inspectPeerInputSchema: z.ZodTypeAny = z.object({
      sessionIdPrefix: z.string().trim().min(1).describe(SESSION_ID_PREFIX_PARAM_DESCRIPTION),
      messageLimit: z.number().int().min(1).max(200).optional().describe(
        'Text messages to return (default 30, max 200). Counts user/agent text only; tool-call rows are skipped.'
      ),
      beforeAt: z.number().int().min(0).optional().describe(
        'Older-page cursor from the previous response olderBeforeAt (pass together with beforeSeq) to page further back.'
      ),
      beforeSeq: z.number().int().min(1).optional().describe(
        'Older-page cursor from the previous response olderBeforeSeq (pass together with beforeAt) to page further back.'
      ),
    });

    if (toolNames.has('inspect_peer')) {
      server.registerTool<any, any>(
        'inspect_peer',
        {
          description: INSPECT_PEER_TOOL_DESCRIPTION,
          title: 'Inspect Peer Session',
          inputSchema: inspectPeerInputSchema,
        },
        async (args: Record<string, unknown>) => {
          try {
            const client = await ensureHttpClient();
            const response = await client.callTool({ name: 'inspect_peer', arguments: args });
            return response as any;
          } catch (error) {
            return {
              content: [
                { type: 'text' as const, text: `Failed to inspect peer: ${error instanceof Error ? error.message : String(error)}` },
              ],
              isError: true,
            };
          }
        }
      );
    }

    const listPeersInputSchema: z.ZodTypeAny = z.object({
      limit: z.number().int().min(1).max(100).optional().describe(
        'Max sessions to return (default 30, max 100). Newest updatedAt first.'
      ),
      includeInactive: z.boolean().optional().describe(LIST_PEERS_INCLUDE_INACTIVE_PARAM_DESCRIPTION),
    });

    if (toolNames.has('list_peers')) {
      server.registerTool<any, any>(
        'list_peers',
        {
          description: LIST_PEERS_TOOL_DESCRIPTION,
          title: 'List Peer Sessions',
          inputSchema: listPeersInputSchema,
        },
        async (args: Record<string, unknown>) => {
          try {
            const client = await ensureHttpClient();
            const response = await client.callTool({ name: 'list_peers', arguments: args });
            return response as any;
          } catch (error) {
            return {
              content: [
                { type: 'text' as const, text: `Failed to list peers: ${error instanceof Error ? error.message : String(error)}` },
              ],
              isError: true,
            };
          }
        }
      );
    }

    const skillLookupInputSchema: z.ZodTypeAny = z.object({
      name: z.string().trim().min(1).max(128).describe('Exact skill name shown by HAPI skill autocomplete'),
    });

    if (toolNames.has('skill_lookup')) {
      server.registerTool<any, any>(
        'skill_lookup',
        {
          description: 'Load a HAPI skill by exact name. When a user message starts with $name, call this tool with that name before acting.',
          title: 'Look Up Skill',
          inputSchema: skillLookupInputSchema,
        },
        async (args: Record<string, unknown>) => {
          try {
            const client = await ensureHttpClient();
            const response = await client.callTool({ name: 'skill_lookup', arguments: args });
            return response as any;
          } catch (error) {
            return {
              content: [
                { type: 'text' as const, text: `Failed to look up skill: ${error instanceof Error ? error.message : String(error)}` },
              ],
              isError: true,
            };
          }
        }
      );
    }

    // Start STDIO transport
    const stdio = new StdioServerTransport();
    await server.connect(stdio);
  } catch (err) {
    try {
      process.stderr.write(`[hapi-mcp] Fatal: ${err instanceof Error ? err.message : String(err)}\n`);
    } finally {
      process.exit(1);
    }
  }
}
