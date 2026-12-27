[English](README.md) · [Русский](README-ru.md)

# HAPI

HAPI runs coding agents on your machines and lets you chat with them from any browser.

This fork of [tiann/hapi](https://github.com/tiann/hapi#readme) is for developers juggling several agents on one feature. **Launch multiple chats together, pin them as tabs and review the entire branch from your phone.**

[Quick start](#quick-start) · [Supported agents](docs/guide/agents.md) · [Upstream docs](https://hapi.run/docs/)

![Three coding agents send their work to a phone](assets/readme/orbit.webp)

## One bug, three chats

Clear the search box and the catalog lists every book. You want an empty list.

1. **Split the work.** Start three independent chats in a group called *Catalog search*. Give **Search** the fix, ask **Tests** to check whitespace and have **Review** look for regressions.
2. **Find the question.** Pin **Search** and arrange the other tabs. When you reopen the group, HAPI looks for questions first, then permission requests, then unread replies. If nothing needs attention, you return to your last tab on that device.
3. **Check both commits.** The last commit only adds a test. Open **Branch changes → Full diff** to see the fix and the test together against `main`, even with a clean working tree.

<p align="center">
  <img src="assets/readme/chat-tabs.png" width="320" alt="Catalog search group with Search pinned next to Tests and Review">
  <img src="assets/readme/branch-diff.png" width="320" alt="Two commits on fix/search compared with main, showing the blank query check">
</p>

*Actual Web client with demo conversations and code.*

## Quick start

Install [Bun](https://bun.sh/) 1.4.4 and sign in to a supported agent such as Codex or Claude Code. Build `custom` to get this fork. The upstream packages, releases and updater install upstream HAPI.

```bash
git clone --branch custom \
  https://github.com/WarLikeLaux/hapi.git
cd hapi
bun install --frozen-lockfile
bun run build:single-exe
```

Add the directory containing `cli/dist-exe/<target>/hapi` (`hapi.exe` on Windows) to your `PATH`. Start the Hub with the built-in Web client.

```bash
hapi hub --no-relay
```

Open `http://127.0.0.1:3006` and sign in with the token printed on first launch. In a second terminal, run `hapi codex` for a single session. To launch chats from the browser, point a Runner at your projects.

```bash
hapi runner start \
  --workspace-root ~/projects
```

> **Check permissions before starting Codex in Web.** A fresh form defaults to YOLO, which disables the agent sandbox and routine tool approvals. Runner workspace roots limit browsing and launches, but do not sandbox the agent.

**On your phone**, set up [authenticated HTTPS access](docs/guide/deployment.md) to your Hub and open its [Web app](docs/guide/pwa.md). The public relay QR code opens the upstream client by default. This fork ships Web/PWA and omits the native iOS and Android apps.

<details>
<summary>Updates and compatibility</summary>

Back up the Hub data, run `git pull --ff-only origin custom` on `custom` and repeat the install and build steps. Update the Hub, Runner and CLI together. Existing Linux user services can use the [local deployment script](scripts/deploy-local-hub.sh).

[Shared Codex sessions](docs/guide/codex-shared-sessions.md) support terminal and Web access. This fork omits automatic Codex Desktop sync, the external Codex bridge and cross-agent branching. Use a Hub token for sign-in. Upstream passkeys are unavailable here.

Maintainers review and merge upstream history into `custom`. CI runs **Test** and checks **fixtures** when relevant. Releases and deployment are separate. [Sync policy](FORK_SYNC.md) · [Upstream snapshot after 0.37.4](https://github.com/tiann/hapi/commit/bd4299aa512327bfa84e13658382068d7c65b301)

</details>

<details>
<summary>Configuration, integrations and development</summary>

- [CLI and Runner](cli/README.md) · [Configuration](docs/guide/configuration.md) · [Security](SECURITY.md) · [Namespaces](docs/guide/namespace.md)
- [Web client](web/README.md) · [Peer sessions](docs/guide/peer-sessions.md) · [History import](docs/guide/import-local-sessions.md) · [Usage and quotas](docs/guide/usage-and-quotas.md)
- [Notifications](docs/guide/notifications.md) · [Telegram connector](connectors/telegram/README.md) · [Hub](hub/README.md)
- [Contributing](CONTRIBUTING.md) · [Repository workflow](AGENTS.md) · [UI previews](scripts/tooling/README.md)

Keep tokens and messenger credentials private. Optional title generation sends recent messages to the configured provider on request. [Prompt translation](docs/guide/configuration.md#translating-input-to-english) uses a separate provider.

For development, install Node.js 22.12+ alongside Bun and run `HAPI_HOME="$HOME/.hapi-dev" bun run dev` from the repository root. Open the Vite URL and use the development Hub token.

</details>

Based on [HAPI](https://github.com/tiann/hapi) and [Happy](https://github.com/slopus/happy) · [AGPL-3.0](LICENSE)
