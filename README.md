[English](README.md) · [Русский](README-ru.md) · [Quick start](#quick-start) · [Original HAPI](https://github.com/tiann/hapi#readme)

# HAPI · Agents, Telegram and Yandex

A bug report comes in on Telegram. QA replies on Yandex. This fork puts **team chats and coding agents in one list**. Launch three checks from one form and review the whole branch on your phone.

<p align="center">
  <img src="assets/readme/msg-mix-en.png" width="430" alt="Telegram and Yandex chats between GitLab CLI docs and a group of five Bookshop agents">
</p>

*Blue and red badges identify the messengers. The conversations are fictional. The Codex sessions are live captures.*

[Launch](#start-three-checks-at-once) · [Groups](#keep-two-chats-within-reach) · [Search](#who-needs-an-answer) · [Review](#review-both-commits-on-your-phone) · [GitLab](#open-the-review-from-the-chat)

## Why is the receipt negative?

**Original HAPI** has a notification bot and a Telegram Mini App. **In the fork**, open **Chats** to reply to teammates right inside HAPI. Someone sent a receipt for −$2 on Telegram. Quote the report so everyone knows which order you fixed.

<p align="center">
  <img src="assets/readme/msg-chat-en.png" width="434" alt="Telegram thread with receipt.pdf, a quoted reply confirming a zero total and two reactions">
</p>

<details>
<summary>Yandex and Telegram · setup, chat selection and the mobile check</summary>

Open **Chats** settings to connect either service. Both forms are empty here. MAX is currently disabled.

<p align="center">
  <img src="assets/readme/connect.png" width="405" alt="Telegram and Yandex setup with both accounts disconnected">
</p>

Select the conversations to display. The name **Checkout team** applies only in HAPI. The messenger examples below use fictional data.

<p align="center">
  <img src="assets/readme/msg-choose.png" width="464" alt="Two Telegram chats selected with a local name for the checkout team">
</p>

Search **Chats** by name or @username. There are two new messages from QA.

<p align="center">
  <img src="assets/readme/msg-list-en.png" width="464" alt="Chats tab with search, provider badges and unread counts">
</p>

Open the Yandex conversation. The book stayed in the cart after a reload and the total is still zero.

<p align="center">
  <img src="assets/readme/msg-qa-en.png" width="464" alt="Yandex QA conversation with attachment, GIF and sticker controls">
</p>

Back in **Agents**, this setting keeps read chats visible for two hours. Unread chats stay until you read them. Choose **Off** to keep conversations in **Chats** only.

<p align="center">
  <img src="assets/readme/fresh.png" width="464" alt="Fresh chats in session list set to two hours">
</p>

Listening to a voice message at your desk? An experimental switch sends Play/Pause to Windows when playback starts and stops. It can start a paused player.

<p align="center">
  <img src="assets/readme/windows.png" width="464" alt="Windows playback toggle off">
</p>

</details>

## Which copy of the shop am I editing?

**Original HAPI** suggests directories as you type. Here both end in `bookshop`. Look for `legacy` in the path to tell them apart.

<p align="center">
  <img src="assets/readme/upstream-projects.png" width="488" alt="Original HAPI suggests bookshop and legacy/bookshop for the same search">
</p>

**In the fork**, save the two paths as **Storefront** and **Legacy shop**. Pick Storefront and check the branch before launch. Here it’s `release/spring`.

<p align="center">
  <img src="assets/readme/projects-en.png" width="488" alt="Storefront selected on Studio with release/spring beside Directory">
</p>

<details>
<summary>All projects · pins, colors and switching folders</summary>

Save a directory lookup next time. Pin **Storefront** and make it the default. **Projects** lists paths from both runners and lets you hide old ones.

<p align="center">
  <img src="assets/readme/projects-list.png" width="464" alt="Projects on Desk and Studio with Storefront pinned and set as default">
</p>

Give **Legacy shop** an orange badge or upload an avatar to spot it at a glance.

<p align="center">
  <img src="assets/readme/legacy.png" width="464" alt="Badge color, avatar and name for Legacy shop">
</p>

Already in a chat? Choose **Continue in another folder** to find and pin a project in the folder browser.

<p align="center">
  <img src="assets/readme/folder-list.png" width="464" alt="Browse Studio with project search and folder pins">
</p>

</details>

## Start three checks at once

**Original HAPI** starts one session per Web form. An agent can also [delegate work to peers](docs/guide/peer-sessions.md).

**In the fork**, use **Add another chat** (**+** on mobile) and give each chat a different question. What happens to the extra $2? How should the discount appear on the receipt? Will the cart survive a reload?

<p align="center">
  <img src="assets/readme/launch.png" width="486" alt="Three Codex chats ready to launch. The second prompt asks how to print the receipt">
</p>

*Use **Add chat** for each extra card. The second one checks the receipt. **Launch 3 chats** starts all three. If one fails, retry just that card.*

<details>
<summary>Before launch · machine load, limits, models and MiniMax Code</summary>

**Original HAPI** lets you rename a machine and check its load. **In the fork**, move your main runner to the top with the arrows. Studio and Desk are two local runners here.

<p align="center">
  <img src="assets/readme/order.png" width="464" alt="Reorder Studio and Desk with the arrow buttons">
</p>

Studio is using 76% of its memory. CPU and SSD temperatures appear alongside load when sensors are available.

<p align="center">
  <img src="assets/readme/capacity.png" width="464" alt="Studio load, CPU temperature and SSD temperature">
</p>

Upstream lists quotas in token usage settings. Here, tap the gauge above the sessions. In this **fictional example**, Codex has used 87% of its five-hour allowance with nearly two hours until reset.

<p align="center">
  <img src="assets/readme/limits.png" width="464" alt="Sample limits and reset times for Codex, OpenCode Go and Cursor">
</p>

Both versions offer model and reasoning controls. In the fork, name the **Medium** and **Fast** combination **Quick checks** and reorder the agents.

<p align="center">
  <img src="assets/readme/model.png" width="464" alt="Codex model named Quick checks with Medium effort and Fast speed">
</p>

The fork adds **MiniMax Code**. It is selected as the default here. Running it requires `mcode` on the runner. If Claude Code already uses GLM via z.ai, the switch above changes only its label and icon.

<p align="center">
  <img src="assets/readme/defaults.png" width="464" alt="MiniMax selected in agent settings alongside the GLM branding switch">
</p>

</details>

<details>
<summary>Attach two screenshots at launch and send another while Codex works</summary>

**Original HAPI** accepts images in chat. **In the fork**, attach them in the launch form. Here the agent needs to explain why just one of two views shows a test.

<p align="center">
  <img src="assets/readme/initial.png" width="464" alt="Two screenshots and a question about the test in the launch form">
</p>

Forgot an image? Upstream auto-steer queues attachments. In the fork, Codex can receive the image mid-task. Look for **Sent into current turn** and the filename Codex read from the screenshot.

<p align="center">
  <img src="assets/readme/in-flight.png" width="464" alt="Codex identifies total.test.js from a screenshot sent into the current turn">
</p>

</details>

## Keep two chats within reach

**Original HAPI** groups sessions under the leader that started the group. Expand the coordinator to see its four helpers. You can also pin a session globally.

<p align="center">
  <img src="assets/readme/upstream-group.png" width="444" alt="Original HAPI session list with four members under Coordinator">
</p>

**In the fork**, open **Manage → Add** to bring existing chats into a named group, even if they started separately. Pin the coordinator and integrator inside the group. When a new task comes in, those two tabs stay first.

<p align="center">
  <img src="assets/readme/tabs-en.png" width="488" alt="Manage group with Coordinator and Integrator pinned first, arrows for reordering and a group picker on each row">
</p>

*These are roles you assign. Use **Mute chat** on either one to keep routine updates out of your unread count.*

Here’s the group after launch. **Coupon** needs a decision. Blue dots on **Receipts** and **Cart** mark new replies.

<p align="center">
  <img src="assets/readme/checkout-en.png" width="476" alt="Coordinator lists three checks. Coordinator and Integrator are pinned, Coupon has a question and two chats have unread replies">
</p>

<details>
<summary>Keep the coordinator’s name and prevent the agent from closing the chat</summary>

Original HAPI has a separate title lock. In the fork, saving **Coordinator** by hand protects it from agent renames.

<p align="center">
  <img src="assets/readme/title.png" width="380" alt="Rename Session dialog with Coordinator selected">
</p>

While you read **Coupon**, the fork skips duplicate Telegram bot alerts for that chat. Alerts from other chats can still reach you.

Choose **Block agent from closing** to keep the chat open after the report. You can also mute it or pin it within the group or globally.

<p align="center">
  <img src="assets/readme/actions.png" width="354" alt="Chat menu with a close guard, mute and two pin options">
</p>

</details>

## Who needs an answer?

**Original HAPI** flags blocked sessions. **Ctrl+G** jumps to a waiting chat across projects.

**In the fork**, open **Bookshop · Checkout**. You land on **Coupon** even though two other chats have new replies. Choose the first option to cap the discount at $8.

<p align="center">
  <img src="assets/readme/answer.png" width="476" alt="Coupon asks what to do with the extra $2. The selected option caps the discount at $8">
</p>

*Questions come first, then approvals, then unread replies. With none pending, you return to your last tab on this device.*

<details>
<summary>See who is still working and find the coupon discussion</summary>

Original HAPI sorts by your latest input by default. The fork keeps that order in **Working** and sorts **Active** and **Recent** by agent activity. One of the five Bookshop agents is still working. Tap **Desk** to filter by runner.

<p align="center">
  <img src="assets/readme/busy.png" width="464" alt="A group with one busy agent above two active sessions">
</p>

Both versions search message text. In the fork, `coupon` matches one chat title and eight messages. The **Messages** tab groups the original question and the receipt calculation by chat.

<p align="center">
  <img src="assets/readme/search.png" width="420" alt="Chats and Messages results for coupon">
</p>

</details>

<details>
<summary>Ask about one line of the receipt and share just the answer</summary>

On desktop, select **$2.00 unused** in the reply and choose **Comment**. With the quote in the composer, ask for a separate line on the receipt.

<p align="center">
  <img src="assets/readme/excerpt.png" width="510" alt="Selected text quoted above the follow-up question">
</p>

Upstream exports the question and reply together as an image. Turn on **Only agent response** in the fork to share just the calculation.

<p align="center">
  <img src="assets/readme/share-dialog.png" width="464" alt="Response-only preview with Copy and Download buttons">
</p>

Both clients display images inline. In the fork, flip through the images in one message. This is the second of two.

<p align="center">
  <img src="assets/readme/gallery.png" width="464" alt="Message gallery showing Last commit and the second dot selected">
</p>

</details>

## What changed in a single reply?

**Original HAPI** shows tool activity and file diffs. **In the fork**, look for **Show changes** under a reply. Here Codex added a cart counter and checked it with two books.

<p align="center">
  <img src="assets/readme/cart-step.png" width="486" alt="Codex reply with Show work and Show changes reporting three lines added">
</p>

Open **+3 −0**. You see just the three lines from this reply, without the earlier coupon fix.

<p align="center">
  <img src="assets/readme/turn-diff.png" width="486" alt="Three new lines in cart.js define count and return the cart length">
</p>

## Review both commits on your phone

The first commit fixes the total. The second adds a test. **Original HAPI** shows staged and unstaged files in **Changes**, so this clean working tree looks empty.

<p align="center">
  <img src="assets/readme/upstream-changes.png" width="456" alt="Original HAPI shows zero staged and unstaged files on fix/coupon">
</p>

**In the fork**, select **Last commit** to see what the second commit added. Only the test appears.

<p align="center">
  <img src="assets/readme/last-commit.png" width="496" alt="Last commit adds six lines in total.test.js">
</p>

Switch to **Branch changes → Full diff** to compare both commits with `main`. Now you can check the calculation alongside the test. The $8 book with a $10 coupon costs $0.

<p align="center">
  <img src="assets/readme/branch-review.png" width="456" alt="Two commits against main show the zero floor and the passing case for total(8, 10)">
</p>

## Open the review from the chat

**Original HAPI** can link to a GitHub pull request. **This fork** also finds an open GitLab merge request for the current branch when `glab` is signed in on the runner. Click the GitLab icon on desktop or choose **Open PR** from the chat menu on mobile.

When there’s no open request, **Create PR** links to the GitLab form. This example uses a local `docs/quickstart` branch in GitLab CLI. No request was submitted.

<p align="center">
  <img src="assets/readme/gitlab-link.png" width="464" alt="Create PR with the GitLab logo in the GitLab CLI docs menu">
</p>

<details>
<summary>Open a linked file in an external editor</summary>

Original HAPI includes a file viewer. In the fork, set **External editor** to your web editor’s URL to open file links there. Leave the field empty to keep the built-in viewer.

<p align="center">
  <img src="assets/readme/external.png" width="464" alt="Optional external editor URL field">
</p>

</details>

## Leave it until Monday

**Original HAPI** archives the leader and its members together with **Dissolve group**. Their history stays searchable.

**In the fork**, once the agents are idle, choose **Park group** to stop them. **Restore group** resumes the chats with the same tabs and pins. You can start on refunds without rebuilding the group.

<p align="center">
  <img src="assets/readme/parked.png" width="488" alt="Parked checkout group with Restore group and all five tabs still in place">
</p>

<details>
<summary>Pin, rename or close the entire group</summary>

Choose **New chat** in the group menu for the next task. When the project ends, **Close group** stops the chats and keeps their history.

<p align="center">
  <img src="assets/readme/group-options.png" width="248" alt="Group menu with New chat, Pin, Rename, Park and Close">
</p>

</details>

<details>
<summary>On your phone · Telegram colors, diagnostics and app updates</summary>

Both clients support light and dark modes. In the fork, pick the **Telegram** palette separately to match the screenshots above.

<p align="center">
  <img src="assets/readme/theme.png" width="464" alt="Default and Telegram color themes">
</p>

If the keyboard covers the composer, check the visible viewport height in **Debug**. The measurements stay on your device.

<p align="center">
  <img src="assets/readme/debug.png" width="410" alt="Debug view with viewport sizes and the applied theme">
</p>

Still seeing the old interface after an update? **Clear cache & reload** fetches the client again and keeps your preferences.

<p align="center">
  <img src="assets/readme/cache.png" width="464" alt="App update check and offline cache reset">
</p>

</details>

*Captured in the running HAPI clients on separate local Hubs using Codex, a sample bookshop and the public GitLab CLI project. Messenger data and subscription figures are fictional. No personal messenger accounts were connected.*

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
