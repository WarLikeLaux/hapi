# hapi CLI

Choose a supported coding agent from your terminal and control its sessions remotely through the hapi hub. See the [supported agents](../docs/guide/agents.md).

## What it does

- Starts Claude Code sessions and registers them with hapi-hub.
- Starts Codex mode for OpenAI-based sessions.
- Starts Cursor Agent mode for Cursor CLI sessions.
- Starts Grok Build locally or via ACP for remote sessions.
- Starts OpenCode mode via ACP and its plugin hook system.
- Starts DeepSeek Harness through an external ACP stdio server.
- Provides an MCP stdio bridge for external tools.
- Manages a background runner for long-running sessions.
- Includes diagnostics and auth helpers.

## Typical flow

1. Start the hub and set env vars (see ../hub/README.md).
2. Set the same CLI_API_TOKEN on this machine or run `hapi auth login`.
3. Run `hapi` to choose an agent, or `hapi <agent>` to start one directly.
4. Use the web app or Telegram Mini App to monitor and control.

## Commands

### Session commands

- `hapi` - Choose an agent interactively. Unavailable agents are shown with a reason and cannot be selected.
- `hapi claude` - Start a Claude Code session (passes through Claude CLI flags).
- `hapi codex` - Start Codex mode. See `src/codex/runCodex.ts`.
- `hapi codex resume <native-thread-id>` - Resume a Codex conversation by its native thread ID. For a HAPI session ID, use `hapi resume <id>`.
- `hapi cursor` - Start Cursor Agent mode. See `src/cursor/runCursor.ts`.
  Supports `hapi cursor resume <chatId>`, `hapi cursor --continue`, `--mode plan|ask`, `--yolo`, `--model`.
  Local and remote modes supported; new remote sessions use `agent acp`. Pre-ACP sessions retain the legacy `agent -p` stream-json resume path.
- `hapi grok` - Start Grok Build mode. See `src/grok/runGrok.ts`.
- `hapi copilot` - Start GitHub Copilot mode.
- `hapi kimi` - Start Kimi mode.
- `hapi agy` - Start Antigravity mode (remote-only).
- `hapi pi` - Start Pi mode (remote-only).
- `hapi opencode` - Start OpenCode mode via ACP. See `src/opencode/runOpencode.ts`.
  Note: OpenCode supports local and remote modes; local mode streams via OpenCode plugins.
- `hapi dsh` - Start DeepSeek Harness through ACP. See `src/dsh/runDsh.ts`.
  DSH is remote-only and its ACP server must be configured separately.
- `hapi resume [sessionId]` - List resumable sessions for this machine or resume one locally.
- `hapi ping-peer <session-id-prefix> <message>` - Resume (if needed) and message another session. Prefer this or MCP `ping_peer` / `list_peers` over reinventing JWT+curl. Use `--local-id <stable-id>` to make retries idempotent. Also supports `--message-file` / `--list`.
- `hapi get usage [--range 7d|30d|all] [--session <id-or-prefix>] [--time-zone <IANA-zone>] [--json]` - Read collected session token usage from the configured hub (owner/default namespace only).
- `hapi inspect-peer <session-id-or-prefix>` - Read-only peer metadata + message history (no resume). Prefer this or MCP `inspect_peer` when a user cites `[title](/sessions/<id>)` or Copy-reference `See session "…" (/sessions/<id>) for context`. `/sessions/<id>` is a hub path, not a local file. `--limit` counts text messages (tool calls skipped; default 30, max 200). Page further back with the `--before-at` / `--before-seq` pair from the previous run's "older page" footer.
- `hapi search-peers <query>` - Keyword search for sessions (name/summary/path/agentSessionId) beyond `list_peers` recency. Prefer MCP `search_peers` in-session.
- `hapi usage [--since 24h|7d|<ISO>|<ms>] [--until …] [--json]` - When agents were working across every machine on the hub, from `GET /api/activity`. `--json` prints one `hapi.activity.v1` report for other tools (time trackers); errors go to stderr with exit codes 2 (arguments), 3 (no token or refused), 4 (hub too old), 1 (other).
- `hapi set-mode <session-id-or-prefix> <mode>` - Change the permission mode of an existing session, like the web permission picker. Active sessions switch immediately; inactive ones use it on next resume. An invalid mode prints the modes allowed for that agent.
- `hapi job set|update|clear|list|run` - Attach long-running outliving work to a session so the list UI shows progress while the agent is idle (`tiann/hapi#1404`). Prefer `"$HAPI_SESSION_ID"`. Heartbeat via `update` (or `run`); honest `--remaining` or `--done`/`--total` (omit counts if unknown — never invent a percent). Late-attach clock fix: `set --started-at <epoch-ms>` or clear+set. See `docs/guide/session-jobs.md` and `hapi job --help`.

Peer messages default to `auto`: use the target's live capabilities and turn
state to steer an active, eligible turn; otherwise queue. Inactive peers require explicit `wake: true`; awakened peers enter the ordinary queue. This applies to every steering-supported
flavor: remote Claude, Pi, Codex, OpenCode, Antigravity on agy acp, and Cursor ACP.
Unsupported agents and legacy Cursor sessions queue instead. Prefer auto for routine collaboration
when queueing is an acceptable fallback.

Use explicit `queue` for non-urgent updates that can wait. Use `steer` for
important, time-sensitive findings the peer needs to know now, not after its
current turn: a correction that invalidates its assumptions, a blocker, or a
result that changes its next action. State why it matters now and what the peer
should adjust. Steer requires an active turn in a supported agent protocol (Pi, Codex, Cursor ACP, MiniMax, Claude or OpenCode). It does not abort that turn or guarantee an immediate response. MCP `ping_peer` accepts
the same optional `deliveryMode: "auto" | "queue" | "steer"` field. Auto is
resolved by the peer sender; ordinary web/native chat delivery is unchanged.

In remote OpenCode v2 sessions, Steer asks OpenCode to move eligible blocking
tools into the background once it sees the pending input. The work continues
and OpenCode reports its result later. Generation and tools that cannot run
in the background still have to reach the next model call. HAPI enables
experimental Full Code Mode for these sessions so `execute` can also run in
the background. To opt out, set `"experimental": { "full_codemode": false }`
in `opencode.jsonc` or use `OPENCODE_FLAGS=-full_codemode` before launch.
Local OpenCode sessions and ordinary queued messages keep their usual behavior.

```bash
hapi ping-peer <session-id> 'The dependency is ready' --delivery-mode auto
hapi ping-peer <session-id> 'Run the next check' --delivery-mode queue
hapi ping-peer <session-id> 'Use the corrected input path' --delivery-mode steer
```

Every submission retains one `ping-peer-` localId. Auto first stores an ordinary
queued message, then tries the existing queued-message Steer action when the
live target is eligible. A steer rejection or unconfirmed steer response retains
that same accepted message without resending or retrying the action. The
receipt and progress output say whether steering was not attempted, rejected by
the Hub, or not confirmed with delivery unresolved. An
`accepted` receipt proves Hub acceptance, not whether the message remains queued
or has already been consumed. Actual runtime acknowledgements determine delivery.

Steer success reports `steered`, or `invoked` when consumption won the race.
Explicit steer still reports an error if steering cannot be confirmed after
acceptance, including the original localId. Initial send failures or ACK loss
are never converted into successful auto fallback. Inspect the target before
retrying an unconfirmed send; do not automatically resend the prompt.

The picker lists agents alphabetically by command name. Use Up/Down and Enter
to choose; Esc or Ctrl-C cancels. It appears on every bare invocation, even
when only one agent is available. No default agent or selection is saved.

Scripts and non-interactive shells must specify an agent. Old implicit-Claude
commands such as `hapi --yolo`, `hapi --resume`, and `hapi "prompt"` now report
an error; use `hapi claude --yolo`, `hapi claude --resume`, or
`hapi claude "prompt"` instead.

`hapi --help`, `hapi -h`, and `hapi help` show only HAPI's help, without starting
a session or requiring an installed agent. `hapi --version` / `hapi -v` show
HAPI's version. Flags after an agent name are handled by that agent's existing
integration; supported flags vary by agent. HAPI does not translate or append
agent help text.

### Resume a remote session locally

```bash
hapi resume
hapi resume <session-id>
```

`hapi resume` lists resumable sessions for the current machine. `hapi resume <session-id>` hands off an active remote session and opens the same HAPI session in the local terminal.

For Codex, the terminal and Web stay usable at the same time. Closing the
original terminal stops a terminal-started run, but its history remains
resumable. Sessions started from the Web run under the Runner; closing a
terminal attached later does not stop them. **End session** archives the
selected conversation. See [Codex usage and limits](../docs/guide/codex-shared-sessions.md)
for details.

### Answer local Claude prompts from HAPI

In a local Claude session started by `hapi claude`, main-session `AskUserQuestion`
questions and tool permission prompts can also be answered from the web app.
The terminal dialog stays usable; answering does not restart Claude or switch
the session to remote mode. Claude arbitrates terminal/web races, and HAPI
records the native result rather than assuming the web response won.

The bridge uses Claude's `PermissionRequest` hook, not a blocking
`PreToolUse` approval gate. An unanswered remote request expires after one
hour; expiration, disconnection, or bridge failure leaves the native prompt
available. Local answers/cancellation, session changes, and mode switches
withdraw stale web controls. Cancellation detection may wait for the next
transcript scan.

Verified with Claude Code **2.1.221**. Background subagents, `ExitPlanMode`,
and requests that cannot be unambiguously matched to a native tool call remain
terminal-only. Earlier Claude versions have not been verified.

### Authentication

- `hapi auth status` - Show authentication configuration and token source.
- `hapi auth login` - Interactively enter and save CLI_API_TOKEN.
- `hapi auth logout` - Clear saved credentials.

See `src/commands/auth.ts`.

### Runner management

- `hapi runner start` - Replace any existing runner and start a detached process with the supplied flags/environment.
- `hapi runner stop` - Stop runner gracefully; agent sessions stay alive.
- `hapi runner start-sync` - Run in the foreground (for a process supervisor).
- `hapi runner status` - Show runner diagnostics.
- `hapi runner list` - List active sessions managed by runner.
- `hapi runner stop-session <sessionId>` - Terminate specific session.
- `hapi runner logs` - Print path to latest runner log file.

Both `start` and `start-sync` accept repeatable `--workspace-root <path>` (or `--workspace-root=<path>`). When set:

- The web `/browse` page surfaces scoped file trees rooted at those paths.
- The runner refuses `list-directory` and `spawn-session` requests for paths outside the configured roots.
- The runner can serve read-only file, Git, and ripgrep requests for inactive
  sessions through its machine-scoped `workspace-file-access` capability.
- `~` and `~/foo` are expanded.

Omitting the flag keeps manual session spawning unrestricted and leaves the
web `/browse` feature disabled. Machine directory lookups used by session
autocomplete and native pickers are still available, but are limited to the
runner's home directory.

See `src/runner/run.ts`.

### Diagnostics

- `hapi doctor` - Show full diagnostics (version, runner status, logs, processes).
- `hapi doctor clean` - Kill runaway HAPI processes.

See `src/ui/doctor.ts`.

### Other

- `hapi mcp` - Start MCP stdio bridge. See `src/codex/happyMcpStdioBridge.ts`.
- `hapi hub` - Start the bundled hub (single binary workflow).
- `hapi server` - Alias for `hapi hub`.

### Codex round timing

Completed live Codex turns persist their duration in the message stream, so Web
and PWA response details keep the same Round duration after refresh or a cached
tail reload. Local transcript timing uses the original start and completion
timestamps; imported history and turns without an observed live start do not
receive a new duration.

### Codex model catalog

To use an existing static Codex model catalog, set
`HAPI_CODEX_MODEL_CATALOG_JSON` on the CLI/runner machine to an absolute path
or `~/...`. HAPI passes it as `-c model_catalog_json=...` to standalone and
shared app-servers, including resumed sessions. This explicit HAPI setting
has precedence over Codex configuration files; an explicit launch
`-c 'model_catalog_json="/path/to/catalog.json"'` takes precedence over HAPI.

When unset, HAPI adds no catalog override and Codex uses its normal configuration
and discovery. You can also configure `model_catalog_json` directly in Codex's
`config.toml`. HAPI does not inspect, generate, refresh or copy catalogs or
credentials, and does not start extra processes to prepare them. Codex validates
catalog contents during its normal startup and reports invalid files itself.
Use a complete catalog appropriate for the current provider/account and update
it when availability changes; a static catalog bypasses native discovery.

Paths support macOS, Linux and Windows, including spaces. Restart the runner
after changing its environment; existing servers use the new setting after
they are safely stopped and resumed. Inference traffic is unaffected.

### Codex MCP servers

Codex sessions keep the MCP servers configured in the user's Codex
`config.toml`. HAPI adds its own `hapi` bridge without replacing other user
servers. When a runner spawn supplies a Codex auth token, it copies only
`config.toml` into a temporary `CODEX_HOME` and writes the supplied `auth.json`,
preserving MCP settings without copying unrelated authentication state.
Without a supplied token, Codex uses the runner's normal Codex home/auth.
The `hapi` server name is reserved by HAPI.

On Windows, known package-manager shims (`uvx`, `npx`, `npm`, `pnpm`, `yarn`,
`bunx`, and `.cmd`/`.bat` commands) use a short-lived HAPI stdio compatibility
proxy before reaching the configured MCP server. The proxy keeps the original
command and arguments in a session-temporary file and forwards MCP JSON-RPC
bytes without putting environment-variable values into arguments or that file.
Secret and network variables still need to be listed in the MCP entry's
`env_vars` (or supplied through `env`); HAPI does not forward the whole host
environment automatically.

## Configuration

See `src/configuration.ts` for all options.

DeepSeek Harness ACP uses the official `dsh` CLI with `--profile acp` by default
(the ACP profile ships with `@deepseek-ai/dsh` since 0.2.0). Override the
executable or its arguments without shell parsing:

```bash
export HAPI_DSH_ACP_COMMAND=dsh-acp-demo
export HAPI_DSH_ACP_CONFIG=/path/to/deepseek-harness/examples/acp-agent/cordis.yml
hapi dsh
```

`HAPI_DSH_ACP_CONFIG` maps to `--config` for the configured server. Without
`HAPI_DSH_ACP_COMMAND` it instead applies to the official CLI, which has no
`--config` flag — the path is passed as a `--patch` overlay on top of
`--profile acp`.

For a source checkout, use JSON arguments:

```bash
export HAPI_DSH_ACP_COMMAND=pnpm
export HAPI_DSH_ACP_ARGS_JSON='["--dir", "/path/to/deepseek-harness", "run", "demo:acp"]'
```

The DSH ACP profile can restore native context through `session/resume` when
advertised; Hub history remains the transcript source. A legacy server may
fall back to a fresh session with a visible notice. Model catalogs are exposed
through `ListDshModels` and selected per turn via `session/set_config_option`.
DSH owns MCP injection, live tool/reasoning telemetry and permission policy.

### Required

- `CLI_API_TOKEN` - Shared secret; must match the hub. Can be set via env or `~/.hapi/settings.json` (env wins).

### Optional

- `HAPI_API_URL` - Hub base URL (default: http://localhost:3006; also configurable as `apiUrl` in settings).
- `HAPI_HOME` - Config/data directory (default: ~/.hapi).
- `HAPI_EXPERIMENTAL` - Enable experimental features (true/1/yes).
- `HAPI_EXTRA_HEADERS_JSON` - JSON object of extra headers to send on CLI → hub requests, e.g. `{"Cookie":"CF_Authorization=..."}`. Can also be set as the `extraHeaders` object in `~/.hapi/settings.json` (environment variable wins).
- `HAPI_CLAUDE_PATH` - Path to a specific `claude` executable.
- `HAPI_DSH_ACP_COMMAND` - ACP server executable for `hapi dsh` (default: `dsh` with `--profile acp`).
- `HAPI_DSH_ACP_CONFIG` - Optional config path for the configured DSH ACP server (`--config` with `HAPI_DSH_ACP_COMMAND`, `--patch` overlay on the default official CLI).
- `HAPI_DSH_ACP_ARGS_JSON` - Optional JSON array of ACP server arguments.
- `HAPI_HTTP_MCP_URL` - Default MCP target for `hapi mcp`.

### Runner

- `HAPI_RUNNER_HEARTBEAT_INTERVAL` - Heartbeat interval in ms (default: 60000).
- `HAPI_RUNNER_HTTP_TIMEOUT` - HTTP timeout for runner control in ms (default: 10000).
- `HAPI_RUNNER_WEBHOOK_TIMEOUT_MS` - Session-start webhook timeout in ms (default: 15000); raise for slow agent startup/resume.
- `HAPI_DISABLE_VERSION_HANDOFF` - Set to `1` to disable automatic runner replacement on CLI binary changes.
- `HAPI_RUNNER_SUPERVISED` - Set to `1` only when a supervisor restarts the runner after exit; enables the web Restart control's supervised path.

### Worktree (set by runner)

- `HAPI_WORKTREE_BASE_PATH` - Base repository path.
- `HAPI_WORKTREE_BRANCH` - Current branch name.
- `HAPI_WORKTREE_NAME` - Worktree name.
- `HAPI_WORKTREE_PATH` - Full worktree path.
- `HAPI_WORKTREE_CREATED_AT` - Creation timestamp (ms).

### Set for the wrapped agent

- `HAPI_SESSION_ID` - The current HAPI session ID, available inside agent shells. Use it in scripts that target the current conversation without listing sessions.
- An explicitly configured `HAPI_API_URL` is also made available to agent shells. HAPI does not copy settings-backed `CLI_API_TOKEN` secrets into the agent environment; credentials already present in the parent environment may still be inherited. Web Terminal PTYs (session Terminal button) strip hub secrets and agent-context markers (`HAPI_AGENT_CONTEXT`, `CURSOR_AGENT`, …) and set `HAPI_USER_TERMINAL=1` so operator tools treat that shell as human-facing.

For peer discovery and messaging, use the session's MCP `list_peers`, `search_peers`, `inspect_peer`, and `ping_peer` tools, or the corresponding CLI commands. MCP `ping_peer` accepts an optional `requestId`. Reuse it when retrying the same message so the hub can acknowledge an already consumed message without delivering it again.
On a remote runner host, configure the matching hub URL and token so shell
commands reach the same hub (`hapi auth login` saves the token).

For example, this source-checkout helper displays an image in the current
session when MCP is unavailable:

```bash
bun scripts/tooling/hapi-display-image.mjs /absolute/path/to/image.png "optional title"
```

## Launching agents through MCP

Use `list_launch_options` to discover online runners, project directories and installed agents in the session's hub namespace. Projects come from recent sessions and directories under the runner's workspace roots, like the web + picker. Discovery reports unavailable agents and directory errors instead of hiding them. Pass `machineId` to narrow the list to one runner.

Call `launch_agent` with a project, task and unique request ID:

```json
{
    "project": "/home/user/code/my-project",
    "agent": "codex",
    "message": "Implement the requested change and verify it",
    "requestId": "implement-settings-1"
}
```

`project` accepts an absolute directory path or an unambiguous project name from discovery. `agent` defaults to Codex. `machineId` defaults to the caller's runner, or the only online runner when the caller has no runner binding. The agent starts in remote mode with maximum permissions supported by its flavor. Model and effort use native defaults, so neither is required. Browser-local saved picker preferences do not apply to MCP launches. Optional `model`, `effort`, `permissionMode` and `worktreeName` override these defaults. Agents without a separate effort option reject that override.

Pass `muted: true` to suppress notifications and unread indicators for the new chat. It defaults to `false` and applies from the start of the session.

For Codex, pass `serviceTier: "fast"`, `serviceTier: "ultrafast"`, or `serviceTier: "standard"` to select the tier from the initial launch. Fast maps to Codex's native `priority` service and Ultrafast maps to `ultrafast`. Standard explicitly clears the speed override. Omitting `serviceTier` keeps native defaults. The effective tier is synchronized back to the HAPI session by Codex. Fast and Ultrafast availability still depends on the active model and account ([Codex configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference)). Other executors reject an explicit `serviceTier`; their own model/speed options are separate contracts. HAPI does not apply a pricing multiplier to these tiers.

The result contains `sessionId`, a `/sessions/<id>` link and `messageDelivered: true`. Use `inspect_peer` to read progress and `ping_peer` for follow-up tasks. Launching remains subject to the caller's normal MCP permissions, even though the new session defaults to maximum permissions.

Reuse the same `requestId` and identical arguments when retrying. During the caller's MCP server lifetime, concurrent calls share one launch and completed calls return the original receipt. If task delivery fails, the error includes the created session link, and a retry sends to that session with the same message ID. If the spawn response is lost, HAPI refuses to spawn again for that request and asks the caller to inspect `list_peers`. Receipts are kept for up to 100 distinct launch requests per caller server and do not survive a caller process restart. After a restart or uncertain spawn, inspect existing sessions before launching a replacement.

## Collected usage through CLI and MCP

```bash
hapi get usage
hapi get usage --range all --session <session-id-or-prefix> --json
hapi get usage --range 30d --time-zone Asia/Omsk --json
```

The default is the last 7 days across sessions in the authenticated namespace, with daily buckets in UTC. `--session` resolves a unique session ID prefix and reads that chat without resuming it. `--range` accepts `7d`, `30d` or `all`; the first two are rolling windows. `--time-zone` changes daily bucket boundaries. Unknown or ambiguous session prefixes fail instead of returning a broader summary.

MCP `get_usage({ range: "all", sessionIdPrefix: "<session-id-or-prefix>", timeZone: "Asia/Omsk" })` returns the same JSON as `hapi get usage --json`. All arguments are optional. JSON contains `range`, `totals`, `daily`, `byAgent`, `byModel`, `updatedAt` and the resolved `sessionId` (`null` for a namespace summary). Text output shows totals and up to 10 entries per agent/model breakdown; JSON includes all entries and daily buckets.

Both entry points reuse the configured hub credentials and its existing Usage summary endpoint. That endpoint requires the hub owner's `default` namespace and returns 403 for other namespaces. It never reads another namespace's sessions, including when an exact session ID is supplied. MCP follows the caller's ordinary approval policy, like `inspect_peer`.

These are token counts collected from session messages, with cache reads/writes included in input. `totalTokens` is input plus output; `uncachedTokens` is input minus cache reads plus output. Recorded requests and sessions count only usage events included in the window. Missing provider usage is not estimated: zero means no usage was collected for that selection, not proof that a provider consumed nothing. The endpoint supplies no monetary cost, price, subscription balance or remaining quota.

### Updating tools in running agents

The HTTP MCP server and stdio bridge load their tool schemas when those processes start. An updated hub alone does not add `serviceTier` or `get_usage` to an already running agent. New agent sessions started with the updated CLI receive both. An existing session needs its HAPI wrapper/MCP bridge recreated from the updated CLI, followed by client tool rediscovery; clients may cache schemas until reconnect or resume. Do this at a user-approved stopping point. HAPI does not restart working sessions to update their tools. A fresh CLI invocation can already use `hapi get usage` once the CLI and hub are updated.

## Chat groups through MCP

Groups are user-managed workspaces containing equal, independent chats. They can span projects, agents and many tasks. Membership does not create parent/child relationships, merge histories or alter permissions, acceptance or session lifecycle. HAPI does not group chats automatically by directory.

Use `list_groups` to discover groups in the caller's hub namespace. Call `get_group` without arguments for the current chat's group, or pass an exact `groupId`. The response includes the group name, version, persisted tab order and pins, plus each chat's ordinary session summary (agent, lifecycle, working state and pending requests). Closing or archiving a chat removes it from the group while preserving its history. Reopening leaves it standalone until the user adds it again. An ungrouped caller receives `group: null`.

Create an empty group with `create_group({ name: "HAPI", requestId: "hapi-workspace-1" })`. It returns `{ groupId, group }`, ready for `get_group` and `launch_agent`. Names are trimmed and must contain 1–120 characters. Reuse the same request ID and original name after a timeout or lost response. The hub durably remembers the result within the caller's namespace, scoped to that MCP caller session, including across restarts. A different name with the same ID returns an error. A different ID creates a separate group even if the name is identical. Creation does not move any existing chats or change the caller's membership. Group creation follows the agent's normal approval policy, like launching a chat.

The web Create Session page can optionally create a named group with its first chat. New chat inside an existing group starts with the first tab's project, runner and agent. These remain editable. Empty groups use the ordinary form defaults. If the first runner or agent is unavailable, the form explains the fallback to available choices. Directory validation still applies.

Use `add_group_chat` with a group ID to add the current chat, or provide an exact session ID to move another existing chat. To pin or order tabs, call `get_group` and pass its version and complete member list to `arrange_group_tabs`. The operation rejects stale versions and membership changes. `pin_group` controls the group in the chat list independently of tab pins. Only reorganize chats or remove title protection when authorized by the user.

Read a listed chat with `inspect_peer({ sessionIdPrefix: sessionId })`. Its existing `beforeAt`/`beforeSeq` pagination reads older context without resuming the chat. Group membership grants no additional namespace access.

To launch a chat in a group, pass `groupId` from `create_group`, `get_group` or `list_groups` to `launch_agent` together with the usual project, message and request ID. The hub assigns membership before starting the runner, so the new agent's first `get_group` already sees its workspace. Omit `groupId` for a standalone chat. Retry rules and launch permissions remain the same as for other launches. Existing agents need a restarted MCP bridge to discover the new tools.

## Pinning the session title through MCP

Call `change_title` with `{ "title": "Координатор", "pin": true }` to set a title and protect it from later agent renames, native title updates and automatic naming. Omit `pin` for ordinary task naming. `pin: false` behaves like an ordinary rename and does not unpin a title. The protection is stored with the session and survives continuation or restart.

An existing protected title cannot be replaced through `change_title`, even with `pin: true`. Repeating the same pinned title is safe. The user can rename the session through HAPI and the new title remains protected. If the user explicitly requests removing protection from the current chat, use `read_title_state` and then `unlock_title` with the returned exact name and owner. Unlocking keeps the name and permits future automatic changes. A changed name or owner is rejected.

HAPI coordinator and integrator sessions use the pinned titles `Координатор` and `Интегратор` as required by `AGENTS.md`. Ordinary workers continue to use descriptive task titles.

## Closing the current session through MCP

The `close_session` tool requests archive of its own HAPI session after the current turn finishes. It takes no arguments and cannot target a peer. Complete the checks and delivery first, call it as the last tool, then send the final handoff. The wrapper waits for a stable idle boundary and flushes final messages to the hub before archiving. New user input cancels the request. If the flush or archive fails, the session stays open and reports the failure in the conversation. History remains available for inspection and reopening.

Shared Codex sessions apply this side effect only from a live, successful tool receipt in the root thread. Child calls and historical replay cannot archive the root. Existing sessions need a restarted wrapper to expose the new tool.

## Session lifecycle invariants

- Runner preserves the fork's 120-second startup budget, overridable with `HAPI_RUNNER_WEBHOOK_TIMEOUT_MS`. A Codex deadline returns an unconfirmed result and keeps its process tracked. A late webhook completes the same session. Wait for that row or explicitly stop it before creating another one. Process exit and explicit stop clean up the child. The Hub allows 130 seconds for session spawn RPCs.

When changing agent bootstrap, handoff, or shared-session plumbing:

- One conversation keeps one HAPI session id. `HAPI_SESSION_ID` is exported into the agent process at bootstrap and cannot change afterwards, so a resume must pick the HAPI session *before* the agent starts. Terminal `hapi claude --resume <id>` / `--continue` look up the owning session (`GET /cli/sessions/resume-target-by-agent`, which also matches rotated-away ids in `claudeSessionIdHistory`) and reopen it with `--existing-session-id`, handing an active remote session over first, asking the hub to clear a hub-authored archive on an inactive one (`POST /cli/sessions/:id/prepare-local-resume`; bootstrap still refuses hub-archived rows), and refusing one already controlled by another terminal; bare `--resume` uses the `hapi resume` picker filtered to Claude. `--fork-session` and conversations unknown to HAPI start a new session. Implementation: `src/claude/resumeIdentity.ts`, `src/commands/resume.ts` (`prepareLocalResume`).
- Hub agent-id dedup remains the safety net for older CLIs and races. Every merge that deletes a row writes a `session_redirects` entry, so a merged-away id keeps resolving to the survivor for callers that rebind to the returned id: CLI REST always, web `/api` requests via the `x-hapi-follow-session-redirects: 1` opt-in (native clients omit it and get the plain 404). Sockets and job ownership use the strict lookup.
- Handoff-capable integrations use `local` (terminal) and `remote` (web-controlled) ownership modes. Codex instead supports concurrent clients without ownership switching; see [Codex shared sessions](../docs/guide/codex-shared-sessions.md).
- Ordinary wrappers export `HAPI_SESSION_ID` after bootstrap. Shared Codex uses a per-root MCP bridge and `shell_environment_policy.set.HAPI_SESSION_ID`; never put one root's ID into the shared app-server environment. Implementation: `src/codex/shared/root.ts`, `src/codex/shared/runtime.ts`.
- Gemini remains a historical wire flavor, not a launchable integration. Use the [supported-agent guide](../docs/guide/agents.md) for the launchable set.

## Storage

Data is stored in `~/.hapi/` (or `$HAPI_HOME`):

- `settings.json` - User settings (machineId, token, onboarding flag). See `src/persistence.ts`.
- `runner.state.json` - Runner state (pid, port, version, heartbeat).
- `logs/` - Log files.

## Requirements

- Install and authenticate the agent you want to use. Claude CLI (`claude` on PATH) is required only for `hapi claude`.
- Cursor Agent CLI installed (`agent` on PATH) for `hapi cursor`. Install: `curl https://cursor.com/install -fsS | bash` (macOS/Linux), `irm 'https://cursor.com/install?win32=true' | iex` (Windows).
- Grok Build CLI installed (`grok` on PATH) for `hapi grok`. Authenticate with `grok login --device-auth` on headless runner machines, or set `XAI_API_KEY`.
- OpenCode CLI installed (`opencode` on PATH).
- Bun 1.4.4 for building from source.

## Build from source

From the repo root:

```bash
bun install
bun run build:cli                 # Type-check the CLI; no executable output
bun run --cwd cli build:exe       # Host-platform executable in cli/dist-exe/<target>/
```

For an all-in-one binary that also embeds the web app:

```bash
bun run build:single-exe
```

## Large Codex thread recovery

Cold resumes and established internal subscriptions exclude inline turns; HAPI
reads history separately. The initial root subscription retains the existing
response behavior so empty native threads can initialize their history source.
This does not truncate the native rollout or reduce the context restored by Codex.

Set `HAPI_CODEX_LAZY_HISTORY_IDS` in the Runner environment before starting the
Runner. Use `HAPI_CODEX_LAZY_HISTORY_IDS=*` for all HAPI-managed Codex sessions, or
a comma-separated list of native Codex thread IDs for selected sessions. An unset
or empty value keeps full replay. During recovery, selected paginated roots
replay only their newest turn. Selected legacy roots without pagination still
replay all of their own turns. Selected roots in either mode skip replaying
historical child transcripts to the Hub. External desktop bridges are unaffected.
Descendant discovery and subscriptions to loaded children are retained, including
after reconnect, so pending questions and live child events can still reach HAPI.

This option favors recovery latency over Hub history completeness. It does not
implement UI-driven pagination or asynchronous backfill. Older turns and child
traces missing from the Hub may remain missing after reconnect; messages with an
uncertain delivery state may need manual inspection if their acceptance evidence
is in an older turn. Native rollout files remain intact. Historical fork checks
still read complete history when the message-to-turn mapping is already known;
older messages without that mapping cannot be forked through the Hub. A single
turn can still be large, so this is a turn limit rather than a byte limit.

## Source structure

- `src/api/` - Hub communication (Socket.IO + REST).
- `src/claude/` - Claude Code integration.
- `src/codex/` - Codex mode integration.
- `src/cursor/` - Cursor Agent integration.
- `src/grok/` - Grok Build native TUI + ACP integration.
- `src/agent/` - Shared support for ACP-compatible agents.
- `src/opencode/` - OpenCode ACP + hook integration.
- `src/runner/` - Background service.
- `src/commands/` - CLI command handlers.
- `src/ui/` - User interface and diagnostics.
- `src/modules/` - Tool implementations (ripgrep, difftastic, git).

## Releasing

From the repository root, `bun run release-all <version>` updates the CLI package,
and shared app version before building and publishing. Use `--dry-run` to preview
without changing files or publishing. This fork does not ship the upstream iOS
or Android projects, so the release flow has no mobile app version or store-build
steps.

## Related docs

- `../hub/README.md`
- `../web/README.md`
