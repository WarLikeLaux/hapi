[English](README.md) · [Русский](README-ru.md) · [Quick start](#quick-start) · [Original HAPI](https://github.com/tiann/hapi#readme)

# HAPI · One project, five chats

In this fork you can **launch three tasks from one form** and pin the coordinator and integrator in their own tabs. From your phone, jump to the agent with a question and review the entire branch.

<p align="center">
  <img src="assets/readme/checkout-en.png" width="484" alt="Bookshop checkout with two pinned tabs, a question on Coupon, an approval on Receipts and an unread reply on Cart">
</p>

*Coupon has a question, Receipts needs approval and Cart has a new reply. Real Web clients, demo data.*

## Which copy of the shop am I editing?

**Original HAPI** offers recent directories and a folder browser. Both copies of this shop have a folder called `bookshop`.

**In the fork**, save them as **Storefront** and **Legacy shop**. Pin Storefront and check the branch beside Directory before starting an agent. Here it’s `release/spring`.

<p align="center">
  <img src="assets/readme/projects-en.png" width="488" alt="Studio runner showing the selected bookshop path, release/spring branch and three named project shortcuts">
</p>

## Give Codex and Claude different jobs

**Original HAPI** starts one session per Web form. An agent can also [delegate work to peers](docs/guide/peer-sessions.md).

**In the fork**, use **Add another chat** (**+** on mobile) to prepare all three jobs in one form. Ask Codex to check coupons, Claude to put the discount on receipts and a second Codex to keep the cart after a reload.

<p align="center">
  <img src="assets/readme/launch-en.png" width="468" alt="Three chat cards with the first custom prompt expanded and the Launch 3 chats button enabled">
</p>

*Each card can override the shared prompt. If one launch fails, retry just that card.*

## Keep two chats within reach

**Original HAPI** groups sessions under the leader that started the group. Expand the coordinator to see its four helpers. You can also pin a session globally.

<p align="center">
  <img src="assets/readme/upstream-group-en.png" width="444" alt="Original HAPI session list with four members under Coordinator">
</p>

**In the fork**, open **Manage → Add** to bring existing chats into a named group, even if they started separately. Pin the coordinator and integrator inside the group. When a new task comes in, those two tabs stay first.

<p align="center">
  <img src="assets/readme/tabs-en.png" width="488" alt="Manage group with Coordinator and Integrator pinned first, arrows for reordering and a group picker on each row">
</p>

*These are roles you assign. Use **Mute chat** on either one to keep routine updates out of your unread count.*

## Who needs an answer?

A customer applies a ten-dollar coupon to an $8 order. The total drops below zero.

**Original HAPI** flags blocked sessions and lets you jump to questions across projects with **Ctrl+G**. **In the fork**, opening just the checkout group takes you to **Coupon** first, even though **Receipts** needs approval and **Cart** has replied.

<p align="center">
  <img src="assets/readme/answer-en.png" width="476" alt="Coupon selected with the reply Yes, set the total to $0 ready to submit while Receipts and Cart still have indicators">
</p>

*On entry, questions come first, then approvals, then unread replies. When all three are clear, you return to your last tab on this device.*

## Review both commits on your phone

The first commit fixes the total. The second adds a test. **Original HAPI** shows staged and unstaged files in **Changes**, so the clean working tree looks empty.

<p align="center">
  <img src="assets/readme/upstream-changes.png" width="456" alt="Original HAPI shows zero staged and unstaged files on fix/coupon">
</p>

**In the fork**, select **Branch changes → Full diff**. Compare both commits with `main` and check that the new test actually covers the $8 order.

<p align="center">
  <img src="assets/readme/branch-review.png" width="456" alt="Two commits against main showing a zero floor on the total and the test for an oversized coupon">
</p>

## Open the GitLab review

**Original HAPI** can link a chat to a GitHub pull request. **This fork** also finds an open GitLab merge request for the current branch when `glab` is signed in on the runner.

<p align="center">
  <img src="assets/readme/gitlab-en.png" width="488" alt="GitLab icon beside the file controls for fix/coupon, with the agent reporting merge request 42">
</p>

*On desktop, click the GitLab icon to go straight to !42. On touchscreens, choose **Open PR** from the chat menu.*

## Leave it until Monday

**Original HAPI** archives the leader and its members together with **Dissolve group**. Their history stays searchable.

**In the fork**, once the agents are idle, choose **Park group** to stop them. **Restore group** resumes the chats with the same tabs and pins. You can start on refunds without rebuilding the group.

<p align="center">
  <img src="assets/readme/parked-en.png" width="488" alt="Parked checkout group with Restore group and all five tabs still in place">
</p>

## Quick start

Sign in to a [supported agent](docs/guide/agents.md). Build this fork with [Bun](https://bun.sh/) 1.4.4. Upstream packages, releases and the updater install the original HAPI.

Clone this fork with `git clone --branch custom https://github.com/WarLikeLaux/hapi.git`.

```bash
cd hapi
bun ci
bun run build:single-exe
```

Add `cli/dist-exe/<target>` to your `PATH`. Run `hapi hub --no-relay` and, in another terminal, `hapi runner start --workspace-root ~/projects`. Open `http://127.0.0.1:3006` and enter the token shown on first launch.

> **Check permissions before launch.** The Web form defaults to YOLO for Codex, disabling its sandbox and routine approvals. Runner roots restrict launch paths. They don’t sandbox the agent.

On your phone, open your Hub’s [Web app](docs/guide/pwa.md) over [authenticated HTTPS](docs/guide/deployment.md). The public relay QR code defaults to the upstream client.

<details>
<summary>Updates, compatibility and documentation</summary>

Back up the Hub, pull `origin/custom` and repeat the build steps. Update Hub, CLI and Runner together. This fork uses Web/PWA and token login. It omits native apps, passkeys, automatic Codex Desktop sync, the external Codex bridge and cross-agent branching.

Maintainers merge reviewed upstream changes into `custom`. CI runs tests and checks fixtures when relevant. Publishing and deployment are separate. [Sync policy](FORK_SYNC.md) · [Original version compared](https://github.com/tiann/hapi/commit/bd4299aa512327bfa84e13658382068d7c65b301)

- [CLI and Runner](cli/README.md) · [Hub](hub/README.md) · [Web](web/README.md) · [Configuration](docs/guide/configuration.md) · [Security](SECURITY.md)
- [Session list](docs/guide/session-list.md) · [Shared Codex sessions](docs/guide/codex-shared-sessions.md) · [Notifications](docs/guide/notifications.md) · [Usage and quotas](docs/guide/usage-and-quotas.md)
- [Upstream docs](https://hapi.run/docs/) · [Contributing](CONTRIBUTING.md) · [Repository workflow](AGENTS.md)

</details>

Based on [HAPI](https://github.com/tiann/hapi) and [Happy](https://github.com/slopus/happy) · [AGPL-3.0](LICENSE)
