import { READ_TITLE_STATE_DESCRIPTION, readTitleState, unlockTitleSchema, UNLOCK_TITLE_DESCRIPTION, unlockTitle, addGroupChatSchema, ADD_GROUP_CHAT_DESCRIPTION, addGroupChat, arrangeGroupTabsSchema, ARRANGE_GROUP_TABS_DESCRIPTION, arrangeGroupTabs } from '@/modules/pingPeer/groupTools';
import { pinGroupSchema, PIN_GROUP_DESCRIPTION, groupInfoSchema, GROUP_INFO_DESCRIPTION, GROUP_LIST_DESCRIPTION, readGroup, listGroups, pinGroup, createGroupSchema, GROUP_CREATE_DESCRIPTION, createGroup } from '@/modules/pingPeer/groupTools';
/**
 * HAPI MCP server
 * Provides HAPI CLI specific tools including chat session title management
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createServer, type IncomingMessage } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { AddressInfo } from "node:net";
import { z } from "zod";
import { PeerDeliveryModeSchema, type PeerDeliveryMode } from '@/modules/pingPeer/deliveryMode';
import { logger } from "@/ui/logger";
import { ApiSessionClient } from "@/api/apiSession";
import { randomUUID } from "node:crypto";
import {
    detectDisplayMediaMimeType,
    detectImageMimeType,
    detectVideoMimeType,
    generatedMediaFileName,
    MAX_GENERATED_IMAGE_BYTES,
    readBoundedRegularFile,
} from "@/modules/common/generatedImages";
import type { InlineMediaSource } from "@/modules/common/inlineMediaSource";
import { DISPLAY_IMAGE_TOOL_DESCRIPTION, DISPLAY_MEDIA_TOOL_DESCRIPTION, DISPLAY_VIDEO_TOOL_DESCRIPTION } from "@/modules/common/displayToolDescriptions";
import { CHANGE_TITLE_TOOL_DESCRIPTION } from "@/modules/common/titleInstruction";
import { resolveSkill } from "@/modules/common/skills";
import { SESSION_NAME_MAX_LENGTH, toSessionSummaryMetadata } from '@hapi/protocol'
import { projectTools } from "@/modules/pingPeer/projectTools";
import { isPeerToolsDisabled, PROJECT_TOOL_NAMES } from "@/modules/common/peerTools";
import {
    INSPECT_PEER_TOOL_DESCRIPTION,
    LIST_PEERS_INCLUDE_INACTIVE_PARAM_DESCRIPTION,
    LIST_PEERS_TOOL_DESCRIPTION,
    PEER_DELIVERY_MODE_DESCRIPTION,
    PEER_REPLY_VIA_PARAM_DESCRIPTION,
    PEER_WAIT_FOR_REPLY_PARAM_DESCRIPTION,
    PEER_WAKE_PARAM_DESCRIPTION,
    PING_PEER_TOOL_DESCRIPTION,
    SESSION_ID_PREFIX_PARAM_DESCRIPTION,
    SPAWN_PEER_TOOL_DESCRIPTION,
} from '@hapi/protocol/sessionCitation'
import { buildSessionTitleMcpInstructions } from '@/modules/common/sessionTitlePrompt';
import { createAgentLauncher } from '@/modules/pingPeer/launchAgent';
import { launchAgentSchema, launchOptionsSchema, LAUNCH_AGENT_DESCRIPTION, LAUNCH_OPTIONS_DESCRIPTION, type LaunchAgentArgs } from '@/modules/pingPeer/launchAgentTools';
import { closeSessionSchema, CLOSE_SESSION_DESCRIPTION } from '@/modules/common/closeSessionTool';
import { getUsage, usageSchema, USAGE_DESCRIPTION, type UsageArgs } from '@/modules/usage';
import { buildGithubPrExternalRef, isSameGithubPrIdentity, parseGithubPrInput } from "@hapi/protocol";
import { fetchGithubPrAwarenessEnabled } from "@/api/fetchGithubPrAwareness";
import { upsertSessionExternalRef } from "@/api/upsertSessionExternalRef";
import { CREATABLE_AGENT_FLAVORS } from '@hapi/protocol/modes'
import { PermissionModeSchema } from '@hapi/protocol/schemas'
import { PingPeerError, formatInspectPeerReport, formatPeerSessionsList, forwardPeerReply, inspectPeer, listPeerSessions, peerListFetchLimit, pingPeer, supportsPeerReply } from "@/modules/pingPeer/pingPeer";
import { applySessionDisplayRename, normalizeSessionDisplayTitle } from "@/agent/sessionDisplayRename";
import { resolveReplyVia, settlePeerReply, type PeerReplyVia } from '@/modules/pingPeer/replyVia';
import { registerSessionReceipt } from '@/modules/pingPeer/sessionReceipt';
import {
    SESSION_JOB_TOOL_DESCRIPTION,
    SESSION_JOB_TOOL_NAME,
    handleSessionJobTool,
    sessionJobInputSchema,
    type SessionJobToolArgs,
} from "@/modules/sessionJob/sessionJobMcp";
import {
    SESSION_WAITING_TOOL_DESCRIPTION,
    SESSION_WAITING_TOOL_NAME,
    handleSessionWaitingTool,
    sessionWaitingInputSchema,
    type SessionWaitingToolArgs,
} from "@/modules/sessionWaiting/sessionWaitingMcp";
import { SpawnPeerError, spawnPeer } from "@/modules/spawnPeer/spawnPeer";

export type HapiMcpToolName =
    | 'change_title'
    | 'link_pr'
    | 'display_image'
    | 'display_video'
    | 'display_media'
    | 'list_peers'
    | 'ping_peer'
    | 'inspect_peer'
    | 'spawn_peer'
    | 'session_job'
    | 'session_waiting'
    | 'skill_lookup'
    | 'get_usage'
    | 'close_session'
    | 'read_title_state' | 'unlock_title' | 'add_group_chat' | 'arrange_group_tabs'
    | 'pin_group' | 'create_group' | 'list_groups' | 'get_group' | 'list_launch_options' | 'launch_agent'
    | typeof PROJECT_TOOL_NAMES[number];

type StartHappyServerOptions = {
    /**
     * When true (default), change_title writes metadata.name (web rename
     * semantics). Set false for Codex collab so child agents do not rename
     * the parent HAPI session; the parent launcher applies the title later.
     */
    emitTitleSummary?: boolean;
    enableChangeTitle?: boolean;
    enableLinkPr?: boolean;
    /**
     * How often to re-read hub githubPrAwareness and sync RegisteredTool
     * visibility for idle HTTP MCP clients (Claude). `0` disables polling.
     * Default 15s. Tests may pass a shorter interval.
     */
    awarenessPollMs?: number;
    /**
     * When true (default), each HTTP MCP request re-syncs link_pr visibility
     * before handling. Tests can disable this to prove poll-only updates.
     */
    syncLinkPrOnRequest?: boolean;
    onChangeTitle?: (title: string) => void;
    /**
     * Session project cwd for resolving relative `spawn_peer` directories.
     * Prefer the launcher's effective cwd (including Codex `--cd` overrides).
     * Falls back to `skillLookup.workingDirectory`, then hub metadata.path.
     */
    workingDirectory?: string;
    skillLookup?: {
        workingDirectory: string;
        flavor: string;
    };
    /**
     * Restrict the server to an explicit subset of HAPI tools. Omit to keep
     * the historical behavior where launchers choose through the other flags.
     */
    enabledTools?: readonly HapiMcpToolName[];
};

/**
 * Resolve the base cwd for MCP spawn_peer relative directories.
 * Prefer launcher workingDirectory (Codex --cd), then skillLookup, then
 * session metadata.path so bridges without skillLookup still anchor to the
 * session tree instead of the long-lived HAPI process cwd.
 */
export function resolveMcpSpawnPeerCwd(options: {
    workingDirectory?: string | null
    skillWorkingDirectory?: string | null
    sessionPath?: string | null
}): string | undefined {
    const fromLauncher = (options.workingDirectory ?? '').trim()
    if (fromLauncher) return fromLauncher
    const fromSkill = (options.skillWorkingDirectory ?? '').trim()
    if (fromSkill) return fromSkill
    const fromSession = (options.sessionPath ?? '').trim()
    return fromSession || undefined
}

/** Registered on the MCP server, but never pre-approved via Claude --allowedTools. */
const CLAUDE_MANUAL_APPROVAL_HAPI_TOOLS = new Set([
    'display_media',
    'display_video',
    'ping_peer',
    'inspect_peer',
    'get_usage',
    'launch_agent',
    'create_group',
    'pin_group', 'add_group_chat', 'arrange_group_tabs', 'unlock_title',
    'spawn_peer',
    ...PROJECT_TOOL_NAMES.filter(name => name !== 'list_projects'),
]);

/**
 * Map HAPI MCP tool names to Claude `--allowedTools` entries.
 * Keeps `display_media` / `display_video` (arbitrary local-path readers), `ping_peer`, and
 * `inspect_peer`, `spawn_peer`, and `get_usage` off the auto-allow list so they still prompt.
 * `list_peers` stays allowed (discovery shortlist only).
 */
export function toClaudeAllowedHapiMcpTools(toolNames: string[]): string[] {
    return toolNames
        .filter((toolName) => !CLAUDE_MANUAL_APPROVAL_HAPI_TOOLS.has(toolName))
        .map((toolName) => `mcp__hapi__${toolName}`);
}

type LinkPrMode = boolean | 'dynamic'

function createHapiMcpServer(
    client: ApiSessionClient,
    emitTitleSummary: boolean,
    enableChangeTitle: boolean,
    /**
     * `true`/`false` pin registration. `'dynamic'` registers `link_pr` and
     * toggles list visibility via RegisteredTool.enable/disable + list_changed
     * without destroying the MCP transport (stdio bridge caches its session).
     */
    enableLinkPr: LinkPrMode,
    skillLookup: StartHappyServerOptions['skillLookup'],
    workingDirectory: string | undefined,
    enabledTools: ReadonlySet<HapiMcpToolName>,
    launcher: ReturnType<typeof createAgentLauncher>,
    onChangeTitle?: StartHappyServerOptions['onChangeTitle']
): {
    mcp: McpServer
    setLinkPrVisible?: (enabled: boolean) => void
} {
    const registerTool = (name: HapiMcpToolName, config: any, handler: any): void => {
        if (enabledTools.has(name)) {
            mcp.registerTool<any, any>(name, config, handler);
        }
    };
    const handler = async (title: string, pin = false) => {
        logger.debug('[hapiMCP] Changing title to:', title);
        try {
            // Codex app-server normally reaches this HTTP server through our
            // stdio bridge. Its parent launcher applies the title only after
            // confirming that the tool call belongs to the parent thread, so
            // child-agent title calls cannot rename the parent session.
            // Platform-native `functions.hapi__change_title` calls connect to
            // this HTTP server directly and have no launcher event to perform
            // that write, so persist those calls here.
            const callerName = mcp.server.getClientVersion()?.name;
            const shouldPersistDirectly = emitTitleSummary || callerName !== 'hapi-stdio-bridge';
            const normalizedTitle = normalizeSessionDisplayTitle(title);
            if (!normalizedTitle) {
                return { success: false, error: 'Title must not be empty' };
            }
            if (!await client.refreshMetadata()) {
                return { success: false, error: 'Could not read the current title protection from the Hub.' };
            }
            const current = client.getMetadata();
            if (current?.nameLock && normalizeSessionDisplayTitle(current.name) !== normalizedTitle) {
                return { success: false, error: 'The session title is protected. The user can rename it through HAPI.' };
            }
            if (shouldPersistDirectly) {
                applySessionDisplayRename(client, normalizedTitle, { pin });
                if (!await client.flushMetadata()) {
                    return { success: false, error: 'Title update could not be confirmed by the hub' };
                }
                const metadata = client.getMetadata();
                if (metadata?.name !== normalizedTitle || (pin && !metadata.nameLock)) {
                    return { success: false, error: 'The session title is protected or the update was not applied. The user can rename it through HAPI.' };
                }
            }
            if (shouldPersistDirectly && onChangeTitle) {
                onChangeTitle(normalizeSessionDisplayTitle(title)!);
                if (!await client.flushMetadata()) {
                    return { success: false, error: 'Title update could not be confirmed by the Hub.' };
                }
                if (client.getMetadata()?.nameLock === 'user' &&
                    normalizeSessionDisplayTitle(client.getMetadata()?.name) !== normalizedTitle) {
                    return { success: false, error: 'Session title is locked by the user. Only the user can unlock it.' };
                }
            }
            return { success: true };
        } catch (error) {
            return { success: false, error: String(error) };
        }
    };

    const mcp = new McpServer({
        name: "HAPI MCP",
        version: "1.0.0",
    }, {
        instructions: enableChangeTitle ? buildSessionTitleMcpInstructions() : undefined,
    });

    const changeTitleInputSchema: z.ZodTypeAny = z.object({
        title: z.string().describe('The new title for the chat session'),
        pin: z.boolean().optional().describe('Set true to protect this title from future agent renames. Existing protected titles cannot be replaced. False does not unpin.'),
    });

    const displayImageInputSchema: z.ZodTypeAny = z.object({
        path: z.string().describe('Absolute filesystem path of the local image to display to the human user. This file is sent for user display, not provided to the model for image inspection'),
        title: z.string().optional().describe('Optional display title or filename shown to the human user'),
    });

    const skillLookupInputSchema: z.ZodTypeAny = z.object({
        name: z.string().trim().min(1).max(128).describe('Exact skill name shown by HAPI skill autocomplete'),
    });

    const displayVideoInputSchema: z.ZodTypeAny = z.object({
        path: z.string().describe('Local filesystem path of the video to display inline (mp4 or webm)'),
        title: z.string().optional().describe('Optional display title or filename for the video'),
    });

    const displayMediaInputSchema: z.ZodTypeAny = z.object({
        path: z.string().describe('Local filesystem path of the media or file to send to the user'),
        title: z.string().trim().min(1).max(255).optional().describe('Optional display title or filename'),
    });

    /**
     * Settle how a delivered message's reply comes back; returns the note for
     * the tool result. `replyVia` beats `waitForReply`: `hub` asks the hub to
     * post the reply into this session when the peer's turn ends, `caller`
     * keeps the watch in this process as `waitForReply` always did. Without
     * either no reply is awaited. When the hub refuses a receipt, this
     * process watches instead, as it would have without `replyVia`.
     */
    const settleReply = async (
        args: { waitForReply?: boolean; replyVia?: PeerReplyVia },
        task: { sessionId: string; localId?: string; flavor?: string | null }
    ): Promise<string> => {
        const via = resolveReplyVia({ replyVia: args.replyVia, waitForReply: args.waitForReply });
        if (!via) return '';
        const settled = await settlePeerReply({
            via,
            task,
            callerSessionId: client.sessionId,
            onHubRefusal: 'forward',
            flavorSupported: supportsPeerReply(task.flavor),
            // The MCP server outlives the tool call, so the watch runs detached.
            forward: async ({ peerSessionId, taskLocalId, callerSessionId }) => {
                forwardPeerReply({ peerSessionId, taskLocalId, callerSessionId })
                    .catch((error) => logger.debug('[hapiMCP] peer reply forwarding failed:', error));
            },
            registerReceipt: registerSessionReceipt
        });
        return settled.note;
    };

    const pingPeerInputSchema: z.ZodTypeAny = z.object({
        sessionIdPrefix: z.string().trim().min(1).describe(SESSION_ID_PREFIX_PARAM_DESCRIPTION),
        message: z.string().min(1).describe('Message text to deliver to the target session'),
        requestId: z.string().trim().min(1).max(128).optional().describe('Unique message request ID. Reuse on retries to prevent duplicate delivery'),
        deliveryMode: PeerDeliveryModeSchema.optional().describe(PEER_DELIVERY_MODE_DESCRIPTION),
        wake: z.boolean().optional().describe(PEER_WAKE_PARAM_DESCRIPTION),
        waitForReply: z.boolean().optional().describe(PEER_WAIT_FOR_REPLY_PARAM_DESCRIPTION),
        replyVia: z.enum(['caller', 'hub']).optional().describe(PEER_REPLY_VIA_PARAM_DESCRIPTION),
    });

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
            .describe('simple or worktree. Default simple (use directory as cwd). worktree creates a new tree from directory, which must be a git repository.'),
        permissionMode: PermissionModeSchema.optional()
            .describe(
                'Permission mode for the new session. Omit to use hub launch policy. '
                + 'Pass only to tighten or when the operator names a mode — do not clone the parent session.'
            ),
        waitForReply: z.boolean().optional().describe(PEER_WAIT_FOR_REPLY_PARAM_DESCRIPTION),
        replyVia: z.enum(['caller', 'hub']).optional().describe(PEER_REPLY_VIA_PARAM_DESCRIPTION),
    });

    // HAPI_DISABLE_PEER_TOOLS=1: peer tools are neither registered nor
    // advertised, so wrapped agents cannot browse or message other sessions.
    const peerToolsDisabled = isPeerToolsDisabled();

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

    const listPeersInputSchema: z.ZodTypeAny = z.object({
        limit: z.number().int().min(1).max(100).optional().describe(
            'Max sessions to return (default 30, max 100). Newest updatedAt first.'
        ),
        includeInactive: z.boolean().optional().describe(LIST_PEERS_INCLUDE_INACTIVE_PARAM_DESCRIPTION),
    });

    async function displayInlineMedia(
        args: { path: string; title?: string },
        mediaKind: 'image' | 'video' | 'media',
        toolName: 'display_image' | 'display_video' | 'display_media'
    ) {
        const bytes = await readBoundedRegularFile(args.path, MAX_GENERATED_IMAGE_BYTES);
        const mimeType = mediaKind === 'video'
            ? detectVideoMimeType(bytes)
            : mediaKind === 'image'
                ? detectImageMimeType(bytes)
                : detectDisplayMediaMimeType(bytes);
        if (!mimeType) {
            throw new Error(mediaKind === 'video' ? 'Unsupported video content' : 'Unsupported image content');
        }

        const fileName = generatedMediaFileName(args.path, args.title).slice(0, 255);
        // Publish a reference only after the hub holds the file. The session can
        // stop or restart before any browser opens the message.
        const imageId = await client.uploadGeneratedMedia(bytes, fileName, mimeType);

        const source: InlineMediaSource = {
            ingress: 'mcp',
            toolName,
        };

        client.sendAgentMessage({
            type: 'generated-image',
            imageId,
            fileName,
            mimeType,
            id: randomUUID(),
            source,
        });

        return { fileName };
    }
    if (enableChangeTitle) {
        registerTool('change_title', {
            description: buildSessionTitleMcpInstructions(),
            title: 'Change Chat Title',
            inputSchema: changeTitleInputSchema,
        }, async (args: { title: string; pin?: boolean }) => {
            const response = await handler(args.title, args.pin);
            logger.debug('[hapiMCP] Response:', response);
            const displayTitle = normalizeSessionDisplayTitle(args.title) ?? args.title;

            if (response.success) {
                return {
                    content: [
                        {
                            type: 'text' as const,
                            text: `Successfully changed chat title to: "${displayTitle}"${args.pin ? ' (pinned)' : ''}`,
                        },
                    ],
                    isError: false,
                };
            }

            return {
                content: [
                    {
                        type: 'text' as const,
                        text: `Failed to change chat title: ${response.error || 'Unknown error'}`,
                    },
                ],
                isError: true,
            };
        });
    }

    registerTool('close_session', {
        description: CLOSE_SESSION_DESCRIPTION,
        title: 'Close Current Session',
        inputSchema: closeSessionSchema,
    }, async () => {
        try {
            // Shared Codex descendants inherit the bridge. Only the root's live
            // tool receipt may arm closure, just like root title side effects.
            const deferredToRoot = !emitTitleSummary && mcp.server.getClientVersion()?.name === 'hapi-stdio-bridge';
            if (deferredToRoot) await client.checkAgentCloseAllowed();
            else await client.requestCloseAfterTurn();
            return { content: [{ type: 'text' as const, text: 'Session close requested for the end of this turn. Send the final handoff now.' }], isError: false };
        } catch (error) {
            return { content: [{ type: 'text' as const, text: `Failed to request session close: ${error instanceof Error ? error.message : String(error)}` }], isError: true };
        }
    });

    let setLinkPrVisible: ((enabled: boolean) => void) | undefined
    if (enableLinkPr !== false && enabledTools.has('link_pr')) {
        const linkPrInputSchema: z.ZodTypeAny = z.object({
            url: z.string().optional().describe('GitHub PR URL (https://github.com/owner/repo/pull/N)'),
            repo: z.string().optional().describe('owner/repo slug when not passing url'),
            number: z.number().int().positive().optional().describe('PR number when not passing url'),
            role: z.enum(['primary', 'secondary']).optional().describe('Defaults to primary'),
        });

        const linkPrTool = mcp.registerTool<any, any>('link_pr', {
            description: 'Attach the current HAPI session to a GitHub pull request. Call as soon as you open, adopt, or are handed a PR for this session\'s work. Requires hub githubPrAwareness. Self-session only.',
            title: 'Link Pull Request',
            inputSchema: linkPrInputSchema,
        }, async (args: { url?: string; repo?: string; number?: number; role?: 'primary' | 'secondary' }) => {
            if (enableLinkPr === 'dynamic') {
                const awarenessEnabled = await fetchGithubPrAwarenessEnabled();
                if (!awarenessEnabled) {
                    return {
                        content: [{
                            type: 'text' as const,
                            text: 'Failed to link PR: GitHub PR awareness is disabled in hub settings (Settings → General)',
                        }],
                        isError: true,
                    };
                }
            }

            const raw = args.url?.trim()
                || (args.repo && args.number ? `${args.repo}#${args.number}` : '')
            const parsed = parseGithubPrInput(raw)
            if (!parsed.ok) {
                return {
                    content: [{ type: 'text' as const, text: `Failed to link PR: ${parsed.error}` }],
                    isError: true,
                }
            }

            const ref = buildGithubPrExternalRef({
                repo: parsed.repo,
                number: parsed.number,
                url: parsed.url,
                role: args.role ?? 'primary',
                source: 'agent',
                linkedAt: Date.now(),
            })

            try {
                const response = await upsertSessionExternalRef(client.sessionId, ref)
                if (!response.ok) {
                    throw new Error(response.error ?? `HTTP ${response.status}`)
                }
                const persisted = response.externalRefs?.some((candidate) =>
                    isSameGithubPrIdentity(candidate, ref.repo, ref.number, new URL(ref.url).hostname)
                    && candidate.role === ref.role
                )
                if (!persisted) {
                    throw new Error('Hub did not persist the PR link (awareness may be disabled)')
                }
                return {
                    content: [{
                        type: 'text' as const,
                        text: `Linked ${parsed.repo}#${parsed.number} to this session`,
                    }],
                    isError: false,
                }
            } catch (error) {
                return {
                    content: [{
                        type: 'text' as const,
                        text: `Failed to link PR: ${error instanceof Error ? error.message : String(error)}`,
                    }],
                    isError: true,
                }
            }
        });
        if (enableLinkPr === 'dynamic') {
            linkPrTool.disable();
            // MCP SDK 1.25.1 enable()/disable() always emit tools/list_changed —
            // even when the flag is unchanged. Guard to avoid list→notify→list loops.
            setLinkPrVisible = (enabled) => {
                if (enabled === linkPrTool.enabled) return;
                if (enabled) linkPrTool.enable();
                else linkPrTool.disable();
            };
        }
    }

    registerTool('display_image', {
        description: DISPLAY_IMAGE_TOOL_DESCRIPTION,
        title: 'Display Image',
        inputSchema: displayImageInputSchema,
    }, async (args: { path: string; title?: string }) => {
        logger.debug('[hapiMCP] Display image:', args.path);

        try {
            const image = await displayInlineMedia(args, 'image', 'display_image');

            return {
                content: [
                    {
                        type: 'text' as const,
                        text: `Displayed image: ${image.fileName}`,
                    },
                ],
                isError: false,
            };
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            logger.debug('[hapiMCP] Failed to display image:', message);
            return {
                content: [
                    {
                        type: 'text' as const,
                        text: `Failed to display image: ${message}`,
                    },
                ],
                isError: true,
            };
        }
    });

    registerTool('display_video', {
        description: DISPLAY_VIDEO_TOOL_DESCRIPTION,
        title: 'Display Video',
        inputSchema: displayVideoInputSchema,
    }, async (args: { path: string; title?: string }) => {
        logger.debug('[hapiMCP] Display video:', args.path);

        try {
            const video = await displayInlineMedia(args, 'video', 'display_video');

            return {
                content: [
                    {
                        type: 'text' as const,
                        text: `Displayed video: ${video.fileName}`,
                    },
                ],
                isError: false,
            };
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            logger.debug('[hapiMCP] Failed to display video:', message);
            return {
                content: [
                    {
                        type: 'text' as const,
                        text: `Failed to display video: ${message}`,
                    },
                ],
                isError: true,
            };
        }
    });

    registerTool('display_media', {
        description: DISPLAY_MEDIA_TOOL_DESCRIPTION,
        title: 'Display Media',
        inputSchema: displayMediaInputSchema,
    }, async (args: { path: string; title?: string }) => {
        logger.debug('[hapiMCP] Display media:', args.path);

        try {
            const media = await displayInlineMedia(args, 'media', 'display_media');
            return {
                content: [{ type: 'text' as const, text: `Displayed media: ${media.fileName}` }],
                isError: false,
            };
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            logger.debug('[hapiMCP] Failed to display media:', message);
            return {
                content: [{ type: 'text' as const, text: `Failed to display media: ${message}` }],
                isError: true,
            };
        }
    });

    registerTool(SESSION_JOB_TOOL_NAME, {
        description: SESSION_JOB_TOOL_DESCRIPTION,
        title: 'Session-Attached Job',
        inputSchema: sessionJobInputSchema,
    }, async (args: SessionJobToolArgs) => {
        logger.debug('[hapiMCP] session_job:', args.action, args.jobKey);
        const result = await handleSessionJobTool(args, client.sessionId);
        return {
            content: [{ type: 'text' as const, text: result.text }],
            isError: result.isError,
        };
    });

    registerTool(SESSION_WAITING_TOOL_NAME, {
        description: SESSION_WAITING_TOOL_DESCRIPTION,
        title: 'Session Waiting (External Block)',
        inputSchema: sessionWaitingInputSchema,
    }, async (args: SessionWaitingToolArgs) => {
        logger.debug('[hapiMCP] session_waiting:', args.action, args.reason);
        const result = await handleSessionWaitingTool(args, client);
        return {
            content: [{ type: 'text' as const, text: result.text }],
            isError: result.isError,
        };
    });

    if (!peerToolsDisabled) {
        registerTool('ping_peer', {
            description: PING_PEER_TOOL_DESCRIPTION,
            title: 'Ping Peer Session',
            inputSchema: pingPeerInputSchema,
        }, async (args: { sessionIdPrefix: string; message: string; deliveryMode?: PeerDeliveryMode; requestId?: string; wake?: boolean; waitForReply?: boolean; replyVia?: PeerReplyVia }) => {
            logger.debug('[hapiMCP] ping_peer:', args.sessionIdPrefix);
            try {
                const result = await pingPeer({
                    sessionIdPrefix: args.sessionIdPrefix,
                    message: args.message,
                    deliveryMode: args.deliveryMode,
                    localId: args.requestId ? `peer:${client.sessionId}:${args.requestId}` : undefined,
                    wake: args.wake === true,
                });
                const replyNote = await settleReply(args, result);
                return {
                    content: [
                        {
                            type: 'text' as const,
                            text: result.delivery === 'accepted'
                                ? `Accepted for ${result.sessionId}${result.resumed ? ' (resumed)' : ''} (${result.name}) localId=${result.localId} — delivery shows in the recipient chat when its runtime consumes it${result.steerNote ? ` (${result.steerNote})` : ''}${replyNote}`
                                : `${result.delivery} to ${result.sessionId}${result.resumed ? ' (resumed)' : ''} (${result.name}) localId=${result.localId}${replyNote}`,
                        },
                    ],
                    isError: false,
                };
            } catch (error) {
                const message = error instanceof PingPeerError
                    ? error.message
                    : error instanceof Error
                        ? error.message
                        : String(error);
                logger.debug('[hapiMCP] ping_peer failed:', message);
                return {
                    content: [
                        {
                            type: 'text' as const,
                            text: `Failed to ping peer: ${message}`,
                        },
                    ],
                    isError: true,
                };
            }
        });

        registerTool('spawn_peer', {
            description: SPAWN_PEER_TOOL_DESCRIPTION,
            title: 'Spawn Peer Session',
            inputSchema: spawnPeerInputSchema,
        }, async (args: {
            directory: string
            message: string
            name?: string
            machine?: string
            agent?: string
            model?: string
            effort?: string
            sessionType?: 'simple' | 'worktree'
            permissionMode?: string
            waitForReply?: boolean
            replyVia?: PeerReplyVia
        }) => {
            logger.debug('[hapiMCP] spawn_peer:', args.directory, args.machine ? `machine=${args.machine}` : '');
            try {
                const metadata = client.getMetadata()
                const summaryMeta = toSessionSummaryMetadata(metadata)
                const result = await spawnPeer({
                    directory: args.directory,
                    cwd: resolveMcpSpawnPeerCwd({
                        workingDirectory,
                        skillWorkingDirectory: skillLookup?.workingDirectory,
                        sessionPath: metadata?.path,
                    }),
                    message: args.message,
                    name: args.name,
                    machine: args.machine,
                    agent: args.agent as Parameters<typeof spawnPeer>[0]['agent'],
                    model: args.model,
                    effort: args.effort,
                    sessionType: args.sessionType,
                    permissionMode: args.permissionMode as Parameters<typeof spawnPeer>[0]['permissionMode'],
                    parent: {
                        sessionId: client.sessionId,
                        name: metadata?.name ?? null,
                        agentSessionId: summaryMeta?.agentSessionId ?? null,
                    },
                    requireParent: true,
                });
                return {
                    content: [
                        {
                            type: 'text' as const,
                            text: `Spawned ${result.sessionId} (${result.name})${await settleReply(args, result)}`,
                        },
                    ],
                    isError: false,
                };
            } catch (error) {
                const message = error instanceof SpawnPeerError
                    ? error.message
                    : error instanceof Error
                        ? error.message
                        : String(error);
                logger.debug('[hapiMCP] spawn_peer failed:', message);
                return {
                    content: [
                        {
                            type: 'text' as const,
                            text: `Failed to spawn peer: ${message}`,
                        },
                    ],
                    isError: true,
                };
            }
        });

        registerTool('inspect_peer', {
            description: INSPECT_PEER_TOOL_DESCRIPTION,
            title: 'Inspect Peer Session',
            inputSchema: inspectPeerInputSchema,
        }, async (args: { sessionIdPrefix: string; messageLimit?: number; beforeAt?: number; beforeSeq?: number }) => {
            logger.debug('[hapiMCP] inspect_peer:', args.sessionIdPrefix);
            try {
                const result = await inspectPeer({
                    sessionIdPrefix: args.sessionIdPrefix,
                    messageLimit: args.messageLimit,
                    beforeAt: args.beforeAt,
                    beforeSeq: args.beforeSeq,
                });
                return {
                    content: [
                        {
                            type: 'text' as const,
                            text: formatInspectPeerReport(result),
                        },
                    ],
                    isError: false,
                };
            } catch (error) {
                const message = error instanceof PingPeerError
                    ? error.message
                    : error instanceof Error
                        ? error.message
                        : String(error);
                logger.debug('[hapiMCP] inspect_peer failed:', message);
                return {
                    content: [
                        {
                            type: 'text' as const,
                            text: `Failed to inspect peer: ${message}`,
                        },
                    ],
                    isError: true,
                };
            }
        });

        registerTool('list_peers', {
            description: LIST_PEERS_TOOL_DESCRIPTION,
            title: 'List Peer Sessions',
            inputSchema: listPeersInputSchema,
        }, async (args: { limit?: number; includeInactive?: boolean }) => {
            logger.debug('[hapiMCP] list_peers');
            try {
                const limit = args.limit ?? 30;
                const includeInactive = args.includeInactive === true;
                const sessions = await listPeerSessions({
                    limit: peerListFetchLimit(limit, { excludeCaller: true }),
                    includeInactive,
                });
                const peerCount = sessions.filter((session) => session.id !== client.sessionId).length;
                return {
                    content: [
                        {
                            type: 'text' as const,
                            text: formatPeerSessionsList(sessions, {
                                maxRows: limit,
                                hasMore: peerCount > limit,
                                excludeSessionId: client.sessionId,
                                includeInactive,
                            }),
                        },
                    ],
                    isError: false,
                };
            } catch (error) {
                const message = error instanceof PingPeerError
                    ? error.message
                    : error instanceof Error
                        ? error.message
                        : String(error);
                logger.debug('[hapiMCP] list_peers failed:', message);
                return {
                    content: [
                        {
                            type: 'text' as const,
                            text: `Failed to list peers: ${message}`,
                        },
                    ],
                    isError: true,
                };
            }
        });
    }


    if (!peerToolsDisabled) {
        registerTool('create_group', {
            title: 'Create Chat Group', description: GROUP_CREATE_DESCRIPTION, inputSchema: createGroupSchema,
        }, async (args: z.infer<typeof createGroupSchema>) => {
            try {
                return { content: [{ type: 'text' as const, text: JSON.stringify(await createGroup(client.sessionId, args), null, 2) }], isError: false };
            } catch (error) {
                return { content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }], isError: true };
            }
        });

        for (const tool of [
            { name: 'unlock_title', description: UNLOCK_TITLE_DESCRIPTION, schema: unlockTitleSchema, run: unlockTitle },
            { name: 'add_group_chat', description: ADD_GROUP_CHAT_DESCRIPTION, schema: addGroupChatSchema, run: addGroupChat },
            { name: 'arrange_group_tabs', description: ARRANGE_GROUP_TABS_DESCRIPTION, schema: arrangeGroupTabsSchema, run: arrangeGroupTabs },
        ] as const) {
            registerTool(tool.name, { description: tool.description, inputSchema: tool.schema }, async (args: any) => {
                try { return { content: [{ type: 'text' as const, text: JSON.stringify(await tool.run(client.sessionId, args), null, 2) }], isError: false }; }
                catch (error) { return { content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }], isError: true }; }
            });
        }

        registerTool('pin_group', { description: PIN_GROUP_DESCRIPTION, inputSchema: pinGroupSchema }, async (args: z.infer<typeof pinGroupSchema>) => {
            try { return { content: [{ type: 'text' as const, text: JSON.stringify(await pinGroup(client.sessionId, args), null, 2) }], isError: false }; }
            catch (error) { return { content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }], isError: true }; }
        });

        for (const tool of [
            { name: 'read_title_state', description: READ_TITLE_STATE_DESCRIPTION, schema: z.object({}), run: () => readTitleState(client.sessionId) },
            { name: 'get_group', description: GROUP_INFO_DESCRIPTION, schema: groupInfoSchema, run: (args: z.infer<typeof groupInfoSchema>) => readGroup(client.sessionId, args) },
            { name: 'list_groups', description: GROUP_LIST_DESCRIPTION, schema: z.object({}), run: () => listGroups() },
        ] as const) {
            registerTool(tool.name, { description: tool.description, inputSchema: tool.schema }, async (args: z.infer<typeof groupInfoSchema>) => {
                try {
                    return { content: [{ type: 'text' as const, text: JSON.stringify(await tool.run(args), null, 2) }], isError: false };
                } catch (error) {
                    return { content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }], isError: true };
                }
            });
        }

        for (const tool of projectTools) {
            registerTool(tool.name, {
                description: tool.description,
                inputSchema: tool.schema,
                annotations: tool.annotations,
            }, tool.run);
        }

        registerTool('list_launch_options', {
            description: LAUNCH_OPTIONS_DESCRIPTION,
            title: 'List Agent Launch Options',
            inputSchema: launchOptionsSchema,
        }, async (args: z.infer<typeof launchOptionsSchema>) => {
            try {
                return { content: [{ type: 'text' as const, text: JSON.stringify(await launcher.listOptions(args), null, 2) }], isError: false };
            } catch (error) {
                return { content: [{ type: 'text' as const, text: `Failed to discover launch options: ${error instanceof Error ? error.message : String(error)}` }], isError: true };
            }
        });

        registerTool('launch_agent', {
            description: LAUNCH_AGENT_DESCRIPTION,
            title: 'Launch Agent Session',
            inputSchema: launchAgentSchema,
        }, async (args: LaunchAgentArgs) => {
            try {
                return { content: [{ type: 'text' as const, text: JSON.stringify(await launcher.launch(args)) }], isError: false };
            } catch (error) {
                return { content: [{ type: 'text' as const, text: `Failed to launch agent: ${error instanceof Error ? error.message : String(error)}` }], isError: true };
            }
        });

    }

    registerTool('get_usage', {
        title: 'Read Collected Session Usage', description: USAGE_DESCRIPTION, inputSchema: usageSchema,
    }, async (args: UsageArgs) => {
        try {
            return { content: [{ type: 'text' as const, text: JSON.stringify(await getUsage(args), null, 2) }], isError: false };
        } catch (error) {
            return { content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }], isError: true };
        }
    });

    if (skillLookup) {
        registerTool('skill_lookup', {
            description: 'Load a HAPI skill by exact name. When a user message starts with $name, call this tool with that name before acting.',
            title: 'Look Up Skill',
            inputSchema: skillLookupInputSchema,
        }, async (args: { name: string }) => {
            logger.debug('[hapiMCP] Looking up skill:', args.name);
            try {
                const skill = await resolveSkill(args.name, skillLookup.workingDirectory, {
                    flavor: skillLookup.flavor
                });
                if (!skill) {
                    throw new Error(`Skill not found: ${args.name}`);
                }

                const header = [
                    `Skill: ${skill.name}`,
                    ...(skill.description ? [`Description: ${skill.description}`] : [])
                ].join('\n');
                return {
                    content: [
                        {
                            type: 'text' as const,
                            text: `${header}\n\n${skill.body}`,
                        },
                    ],
                    isError: false,
                };
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                logger.debug('[hapiMCP] Failed to look up skill:', message);
                return {
                    content: [
                        {
                            type: 'text' as const,
                            text: `Failed to look up skill: ${message}`,
                        },
                    ],
                    isError: true,
                };
            }
        });
    }

    return { mcp, setLinkPrVisible };
}

function readMcpSessionId(req: IncomingMessage): string | undefined {
    const raw = req.headers['mcp-session-id'];
    if (typeof raw === 'string') {
        return raw;
    }
    if (Array.isArray(raw)) {
        return raw[0];
    }
    return undefined;
}

export async function startHappyServer(client: ApiSessionClient, options: StartHappyServerOptions = {}) {
    const emitTitleSummary = options.emitTitleSummary ?? true;
    const enableChangeTitle = options.enableChangeTitle ?? true;
    // Pin false/true for tests. Production omits the option → 'dynamic': keep
    // link_pr registered and toggle list visibility without destroying sessions.
    const linkPrMode: LinkPrMode = options.enableLinkPr === undefined
        ? 'dynamic'
        : options.enableLinkPr;
    const requestedTools = options.enabledTools ? new Set(options.enabledTools) : null;
    const includeTool = (name: HapiMcpToolName): boolean =>
        requestedTools === null || requestedTools.has(name);
    const peerToolsDisabled = isPeerToolsDisabled();
    const toolNames: HapiMcpToolName[] = [];
    if (enableChangeTitle && includeTool('change_title')) toolNames.push('change_title');
    if (linkPrMode !== false && includeTool('link_pr')) toolNames.push('link_pr');
    for (const name of ['display_image', 'display_video', 'display_media'] as const) {
        if (includeTool(name)) toolNames.push(name);
    }
    if (!peerToolsDisabled) {
        for (const name of ['list_peers', 'ping_peer', 'inspect_peer', 'spawn_peer'] as const) {
            if (includeTool(name)) toolNames.push(name);
        }
    }
    if (includeTool(SESSION_JOB_TOOL_NAME)) toolNames.push(SESSION_JOB_TOOL_NAME);
    if (includeTool(SESSION_WAITING_TOOL_NAME)) toolNames.push(SESSION_WAITING_TOOL_NAME);
    if (options.skillLookup && includeTool('skill_lookup')) toolNames.push('skill_lookup');
    if (!peerToolsDisabled) {
        for (const name of ['read_title_state', 'unlock_title', 'add_group_chat', 'arrange_group_tabs', 'pin_group',
            'create_group', 'list_groups', 'get_group', 'list_launch_options', 'launch_agent', ...PROJECT_TOOL_NAMES] as const) {
            if (includeTool(name)) toolNames.push(name);
        }
    }
    for (const name of ['get_usage', 'close_session'] as const) {
        if (includeTool(name)) toolNames.push(name);
    }
    if (toolNames.length === 0) {
        throw new Error('startHappyServer requires at least one enabled tool');
    }
    const enabledTools = new Set(toolNames);
    const transports = new Map<string, StreamableHTTPServerTransport>();
    const mcps = new Map<string, McpServer>();
    const launcher = createAgentLauncher(client.sessionId);
    const linkPrVisibilitySyncers = new Set<(enabled: boolean) => void>();

    const syncLinkPrVisibility = async (): Promise<void> => {
        if (linkPrMode !== 'dynamic' || linkPrVisibilitySyncers.size === 0) return;
        const enabled = await fetchGithubPrAwarenessEnabled();
        for (const sync of linkPrVisibilitySyncers) {
            sync(enabled);
        }
    };

    const createMcpTransport = () => {
        const { mcp, setLinkPrVisible } = createHapiMcpServer(
            client,
            emitTitleSummary,
            enableChangeTitle,
            linkPrMode,
            options.skillLookup,
            options.workingDirectory,
            enabledTools,
            launcher,
            options.onChangeTitle
        );
        if (setLinkPrVisible) {
            linkPrVisibilitySyncers.add(setLinkPrVisible);
        }
        const transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => randomUUID(),
            onsessioninitialized: (sessionId) => {
                transports.set(sessionId, transport);
                mcps.set(sessionId, mcp);
            },
            onsessionclosed: (sessionId) => {
                transports.delete(sessionId);
                mcps.delete(sessionId);
                if (setLinkPrVisible) {
                    linkPrVisibilitySyncers.delete(setLinkPrVisible);
                }
                void mcp.close();
            },
        });
        void mcp.connect(transport);
        return transport;
    };

    const server = createServer(async (req, res) => {
        try {
            const sessionId = readMcpSessionId(req);
            const isNewSession = !sessionId;
            const transport = sessionId
                ? transports.get(sessionId)
                : createMcpTransport();
            // New sessions always seed visibility once. Existing sessions re-sync
            // on each request unless tests disable syncLinkPrOnRequest (poll-only).
            if (isNewSession || options.syncLinkPrOnRequest !== false) {
                await syncLinkPrVisibility();
            }

            if (!transport) {
                if (!res.headersSent) {
                    res.writeHead(404).end();
                }
                return;
            }

            await transport.handleRequest(req, res);
        } catch (error) {
            logger.debug("Error handling request:", error);
            if (!res.headersSent) {
                res.writeHead(500).end();
            }
        }
    });

    const baseUrl = await new Promise<URL>((resolve) => {
        server.listen(0, "127.0.0.1", () => {
            const addr = server.address() as AddressInfo;
            resolve(new URL(`http://127.0.0.1:${addr.port}`));
        });
    });

    const mcpUrl = baseUrl.toString();
    client.updateMetadata((metadata) => ({
        ...metadata,
        hapiMcpUrl: mcpUrl,
    }));

    // Idle HTTP clients (Claude) may never send another HAPI request after the
    // initial catalog. Poll hub awareness so enable/disable + list_changed still
    // fire when Settings flips while the session is quiet.
    const awarenessPollMs = options.awarenessPollMs ?? 15_000;
    let awarenessPollTimer: ReturnType<typeof setInterval> | undefined;
    if (linkPrMode === 'dynamic' && enabledTools.has('link_pr') && awarenessPollMs > 0) {
        awarenessPollTimer = setInterval(() => {
            void syncLinkPrVisibility();
        }, awarenessPollMs);
        awarenessPollTimer.unref?.();
    }
    return {
        url: mcpUrl,
        toolNames,
        stop: () => {
            logger.debug('[hapiMCP] Stopping server');
            if (awarenessPollTimer) {
                clearInterval(awarenessPollTimer);
                awarenessPollTimer = undefined;
            }
            for (const mcp of mcps.values()) {
                mcp.close();
            }
            transports.clear();
            mcps.clear();
            linkPrVisibilitySyncers.clear();
            server.close();
        }
    };
}
