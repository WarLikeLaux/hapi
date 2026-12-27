[English](README.md) · [Русский](README-ru.md) · [Contents](#contents) · [Quick start](#quick-start)

# ![HAPI](assets/readme/bookshop.webp)

To learn what HAPI is and how to use it, see the [original HAPI repository](https://github.com/tiann/hapi#readme).

The examples and screenshots below show **what this fork changes and why**.

> **“Can we ship today?”**

You’re on the train home. Iris wants to know if the bookshop can ship its update. The −$2 receipt is in Telegram. The test results are in Yandex. Three agents are checking the code on your computer.

Two agents have sent reports. The third is waiting for you. **Which chat do you open first?**

In this fork, team conversations sit right next to your agent chats. Tap **Bookshop** on your phone and HAPI opens [the coupon question](#who-needs-an-answer) first. The reports can wait.

<p align="center">
  <img src="assets/readme/msg-mix-en.png" width="430" alt="Telegram and Yandex chats between GitLab CLI docs and a group of five Bookshop agents">
</p>

*Blue marks Telegram, red marks Yandex. The Bookshop group holds five agent chats. The team conversations are fictional. The Codex sessions are real.*

## Contents

- **Messengers** · [Telegram](#why-is-the-receipt-negative) · [Setup](#connect-telegram-and-yandex) · [Search](#find-a-conversation-and-check-the-order) · [Chat settings](#recent-chats-and-voice-messages)
- **Projects** · [Folders](#which-copy-of-the-shop-am-i-editing) · [Pins and colors](#pin-a-project-set-its-color-or-switch-folders)
- **Launch** · [Three checks](#start-three-checks-at-once) · [Limits](#machine-load-and-usage-limits) · [Models](#model-settings-and-minimax-code) · [Screenshots](#send-screenshots-before-and-after-launch)
- **Groups** · [Tabs](#keep-two-chats-within-reach) · [Chat protection](#protect-the-chat-name-and-keep-the-chat-open)
- **Replies** · [Questions](#who-needs-an-answer) · [Search](#find-active-agents-and-search-messages) · [Quotes](#quote-a-line-and-share-a-reply)
- **Code review** · [One reply](#what-changed-in-a-single-reply) · [Whole branch](#review-both-commits-on-your-phone) · [GitLab](#open-the-review-from-the-chat) · [Editor](#open-files-in-an-external-editor)
- **Wrap-up** · [Pause](#leave-it-until-monday) · [Group menu](#pin-rename-or-close-a-group)
- **HAPI** · [Phone](#themes-diagnostics-and-updates-on-your-phone) · [Quick start](#quick-start) · [Updates](#updates-and-compatibility) · [Documentation](#documentation)

## Why is the receipt negative?

Iris sent an example. The book costs $8 and the coupon takes $10 off. The receipt says **−$2**. Does the shop owe the customer money?

Original HAPI has a notification bot and a Telegram Mini App. In this fork, **Chats** opens the actual conversation with Iris. Leo sent a PDF while you were checking the math. Quote the original message in your reply so both teammates know which order you fixed.

<p align="center">
  <img src="assets/readme/msg-chat-en.png" width="434" alt="Telegram thread with receipt.pdf, a quoted reply confirming a zero total and two reactions">
</p>

### Connect Telegram and Yandex

Open **Chats** settings to connect either service. Both forms are empty here. MAX is currently disabled.

<p align="center">
  <img src="assets/readme/connect.png" width="405" alt="Telegram and Yandex setup with both accounts disconnected">
</p>

Pick the conversations you need for checkout and cart testing. Call one of them **Checkout team** in HAPI. Everyone else still sees the original name.

<p align="center">
  <img src="assets/readme/msg-choose.png" width="464" alt="Two Telegram chats selected with a local name for the checkout team">
</p>

[↑ Contents](#contents)

### Find a conversation and check the order

Remember who tested the order on mobile but forgot the chat name? Search **Chats** by name or @username. QA has two new messages.

<p align="center">
  <img src="assets/readme/msg-list-en.png" width="464" alt="Chats tab with search, provider badges and unread counts">
</p>

The Yandex conversation settles another question. Even after a reload, the book is still in the cart and the total is still zero.

<p align="center">
  <img src="assets/readme/msg-qa-en.png" width="464" alt="Yandex QA conversation with attachment, GIF and sticker controls">
</p>

### Recent chats and voice messages

Iris might still ask about the release after you’ve read her message. The two-hour setting keeps that conversation in **Agents** for a follow-up. Unread chats stay until you read them. Choose **Off** to keep team conversations in **Chats** only.

<p align="center">
  <img src="assets/readme/fresh.png" width="464" alt="Fresh chats in session list set to two hours">
</p>

Listening to a voice message at your desk? An experimental switch sends Play/Pause to Windows when playback starts and stops. It can start a paused player.

<p align="center">
  <img src="assets/readme/windows.png" width="464" alt="Windows playback toggle off">
</p>

[↑ Contents](#contents)

## Which copy of the shop am I editing?

Back up to the start of the investigation. Two folders are named `bookshop`. If the agent fixes the old shop, every test could pass and customers would still get a −$2 receipt. In original HAPI, the clue is `legacy` in one of the suggested paths.

<p align="center">
  <img src="assets/readme/upstream-projects.png" width="488" alt="Original HAPI suggests bookshop and legacy/bookshop for the same search">
</p>

In the fork, name the folders **Storefront** and **Legacy shop**. Pick Storefront and check the branch beside **Directory** before the agent touches a file. Here it’s `release/spring`.

<p align="center">
  <img src="assets/readme/projects-en.png" width="488" alt="Storefront selected on Studio with release/spring beside Directory">
</p>

### Pin a project, set its color or switch folders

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

[↑ Contents](#contents)

## Start three checks at once

![Three agents check the coupon, the receipt and the cart](assets/readme/checks.webp)

A correct cart total doesn’t guarantee a correct PDF. And a discount that looks right now might disappear on reload. Three agents can check these independently.

- **Coupon** · What happens to the extra $2?
- **Receipt** · What discount will the customer see in the PDF?
- **Cart** · Will the order survive a reload?

Original HAPI starts one session per web form. You can also ask an agent to [delegate to peers](docs/guide/peer-sessions.md). In this fork you can write all three prompts yourself in one form. Choose **Add another chat** (**+** on mobile).

<p align="center">
  <img src="assets/readme/launch.png" width="486" alt="Three Codex chats ready to launch. The second prompt asks how to print the receipt">
</p>

*Use **Add chat** for each extra card. The second one checks the receipt. **Launch 3 chats** starts all three. If one fails, retry just that card.*

### Machine load and usage limits

Before starting all three jobs, check how busy the computer is. Original HAPI lets you rename a machine and check its load. In the fork, use the arrows to put your usual runner first. Studio and Desk are two local runners here.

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

[↑ Contents](#contents)

### Model settings and MiniMax Code

Both versions offer model and reasoning controls. In the fork, name the **Medium** and **Fast** combination **Quick checks** and reorder the agents.

<p align="center">
  <img src="assets/readme/model.png" width="464" alt="Codex model named Quick checks with Medium effort and Fast speed">
</p>

The fork adds **MiniMax Code**. It is selected as the default here. Running it requires `mcode` on the runner. If Claude Code already uses GLM via z.ai, the switch above changes only its label and icon.

<p align="center">
  <img src="assets/readme/defaults.png" width="464" alt="MiniMax selected in agent settings alongside the GLM branding switch">
</p>

### Send screenshots before and after launch

Why does the test show up in only one of these two views? Original HAPI accepts screenshots in the chat after launch. Attach both to the initial prompt in the fork so the agent can compare them from the start.

<p align="center">
  <img src="assets/readme/initial.png" width="464" alt="Two screenshots and a question about the test in the launch form">
</p>

Forgot an image? Upstream auto-steer queues attachments. In the fork, Codex can receive the image mid-task. Look for **Sent into current turn** and the filename Codex read from the screenshot.

<p align="center">
  <img src="assets/readme/in-flight.png" width="464" alt="Codex identifies total.test.js from a screenshot sent into the current turn">
</p>

[↑ Contents](#contents)

## Keep two chats within reach

The coordinator keeps track of the remaining checks. The integrator brings the fixes together. You’ll go back to those two chats often, even as the group grows to five.

**Original HAPI** groups sessions under the leader that started the group. Expand the coordinator to see its four helpers. You can also pin a session globally.

<p align="center">
  <img src="assets/readme/upstream-group.png" width="444" alt="Original HAPI session list with four members under Coordinator">
</p>

In the fork, use **Manage → Add** to bring existing chats into a named group, even if they started separately. Pin the coordinator and integrator. Those two tabs stay first as you add more checks.

<p align="center">
  <img src="assets/readme/tabs-en.png" width="488" alt="Manage group with Coordinator and Integrator pinned first, arrows for reordering and a group picker on each row">
</p>

*These are roles you assign. Use **Mute chat** on either one to keep routine updates out of your unread count.*

Here’s the group after launch. **Coupon** needs a decision. Blue dots on **Receipts** and **Cart** mark new replies.

<p align="center">
  <img src="assets/readme/checkout-en.png" width="476" alt="Coordinator lists three checks. Coordinator and Integrator are pinned, Coupon has a question and two chats have unread replies">
</p>

### Protect the chat name and keep the chat open

Original HAPI has a separate title lock. In the fork, saving **Coordinator** by hand protects it from agent renames.

<p align="center">
  <img src="assets/readme/title.png" width="380" alt="Rename Session dialog with Coordinator selected">
</p>

While you read **Coupon**, the fork skips duplicate Telegram bot alerts for that chat. Alerts from other chats can still reach you.

Choose **Block agent from closing** to keep the chat open after the report. You can also mute it or pin it within the group or globally.

<p align="center">
  <img src="assets/readme/actions.png" width="354" alt="Chat menu with a close guard, mute and two pin options">
</p>

[↑ Contents](#contents)

## Who needs an answer?

**Receipts** and **Cart** have reports you can read later. **Coupon** needs a decision now. When the book costs $8, should the remaining $2 expire or stay on the customer’s account?

In original HAPI, **Ctrl+G** finds a waiting chat across projects. In the fork, tap **Bookshop · Checkout** on your phone to go straight to the coupon question. Here we pick the first option and cap the discount at $8.

<p align="center">
  <img src="assets/readme/answer.png" width="476" alt="Coupon asks what to do with the extra $2. The selected option caps the discount at $8">
</p>

*Questions come first, then approvals, then unread replies. With none pending, you return to your last tab on this device.*

### Find active agents and search messages

Original HAPI sorts by your latest input by default. The fork keeps that order in **Working** and sorts **Active** and **Recent** by agent activity. One of the five Bookshop agents is still working. Tap **Desk** to filter by runner.

<p align="center">
  <img src="assets/readme/busy.png" width="464" alt="A group with one busy agent above two active sessions">
</p>

Both versions search message text. In the fork, `coupon` matches one chat title and eight messages. The **Messages** tab groups the original question and the receipt calculation by chat.

<p align="center">
  <img src="assets/readme/search.png" width="420" alt="Chats and Messages results for coupon">
</p>

### Quote a line and share a reply

On desktop, select **$2.00 unused** in the reply and choose **Comment**. With the quote in the composer, ask for a separate line on the receipt.

<p align="center">
  <img src="assets/readme/excerpt.png" width="510" alt="Selected text quoted above the follow-up question">
</p>

Iris only needs the calculation. Original HAPI includes your question in the exported image. In the fork, turn on **Only agent response** to share just the answer.

<p align="center">
  <img src="assets/readme/share-dialog.png" width="464" alt="Response-only preview with Copy and Download buttons">
</p>

Both clients display images inline. In the fork, flip through the images in one message. This is the second of two.

<p align="center">
  <img src="assets/readme/gallery.png" width="464" alt="Message gallery showing Last commit and the second dot selected">
</p>

[↑ Contents](#contents)

## What changed in a single reply?

While you were deciding what to do with the coupon, Codex added a cart counter and tried it with two books. Did it touch the discount calculation in the same step?

**Original HAPI** shows tool activity and file diffs. **In the fork**, look for **Show changes** under a reply.

<p align="center">
  <img src="assets/readme/cart-step.png" width="486" alt="Codex reply with Show work and Show changes reporting three lines added">
</p>

Open **+3 −0**. You see just the three lines from this reply, without the earlier coupon fix.

<p align="center">
  <img src="assets/readme/turn-diff.png" width="486" alt="Three new lines in cart.js define count and return the cart length">
</p>

[↑ Contents](#contents)

## Review both commits on your phone

The agent says the fix is ready. You open **Changes** on your phone and see an empty list. Original HAPI shows only uncommitted changes here. The agent has already made two commits.

<p align="center">
  <img src="assets/readme/upstream-changes.png" width="456" alt="Original HAPI shows zero staged and unstaged files on fix/coupon">
</p>

Select **Last commit** in the fork. The latest commit adds a test for the right order. Where’s the fix itself?

<p align="center">
  <img src="assets/readme/last-commit.png" width="496" alt="Last commit adds six lines in total.test.js">
</p>

Open **Branch changes → Full diff** to compare both commits with `main`. The first prevents the total from dropping below zero. The test in the second uses the same $8 book and $10 coupon that Iris reported.

<p align="center">
  <img src="assets/readme/branch-review.png" width="456" alt="Two commits against main show the zero floor and the passing case for total(8, 10)">
</p>

![A developer reviews the fix on her phone on the train home](assets/readme/train.webp)

> **“Can we ship today?”**
>
> “The checkout fix is ready, Iris. The receipt shows $0, the cart survives a reload, and we’ve added a test for that order.”

You’ve reviewed both commits on your phone. You can [reply to Iris](#why-is-the-receipt-negative) before the train reaches your stop.

[↑ Contents](#contents)

## Open the review from the chat

**Original HAPI** can link to a GitHub pull request. **This fork** also finds an open GitLab merge request for the current branch when `glab` is signed in on the runner. Click the GitLab icon on desktop or choose **Open PR** from the chat menu on mobile.

When there’s no open request, **Create PR** links to the GitLab form. This example uses a local `docs/quickstart` branch in GitLab CLI. No request was submitted.

<p align="center">
  <img src="assets/readme/gitlab-link.png" width="464" alt="Create PR with the GitLab logo in the GitLab CLI docs menu">
</p>

### Open files in an external editor

Original HAPI includes a file viewer. In the fork, set **External editor** to your web editor’s URL to open file links there. Leave the field empty to keep the built-in viewer.

<p align="center">
  <img src="assets/readme/external.png" width="464" alt="Optional external editor URL field">
</p>

[↑ Contents](#contents)

## Leave it until Monday

On Monday the same agents will tackle refunds. You want to stop them for the weekend and come back to the same five tabs.

**Original HAPI** archives the leader and its members together with **Dissolve group**. Their history stays searchable.

**In the fork**, once the agents are idle, choose **Park group** to stop them. **Restore group** resumes the chats with the same tabs and pins. You can start on refunds without rebuilding the group.

<p align="center">
  <img src="assets/readme/parked.png" width="488" alt="Parked checkout group with Restore group and all five tabs still in place">
</p>

### Pin, rename or close a group

Choose **New chat** in the group menu for the next task. When the project ends, **Close group** stops the chats and keeps their history.

<p align="center">
  <img src="assets/readme/group-options.png" width="248" alt="Group menu with New chat, Pin, Rename, Park and Close">
</p>

[↑ Contents](#contents)

## Themes, diagnostics and updates on your phone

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

*Captured in the running HAPI clients on separate local Hubs using Codex, a sample bookshop and the public GitLab CLI project. Messenger data and subscription figures are fictional. No personal messenger accounts were connected. The three story illustrations were created with ImageGen.*

[↑ Contents](#contents)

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

[↑ Contents](#contents)

## Updates and compatibility

Back up the Hub, pull `origin/custom` and repeat the build steps. Update Hub, CLI and Runner together. This fork uses Web/PWA and token login. It omits native apps, passkeys, automatic Codex Desktop sync, the external Codex bridge and cross-agent branching.

Maintainers merge reviewed upstream changes into `custom`. CI runs tests and checks fixtures when relevant. Publishing and deployment are separate. [Sync policy](FORK_SYNC.md) · [Original version compared](https://github.com/tiann/hapi/commit/bd4299aa512327bfa84e13658382068d7c65b301)

### Documentation

- [CLI and Runner](cli/README.md) · [Hub](hub/README.md) · [Web](web/README.md) · [Configuration](docs/guide/configuration.md) · [Security](SECURITY.md)
- [Session list](docs/guide/session-list.md) · [Shared Codex sessions](docs/guide/codex-shared-sessions.md) · [Notifications](docs/guide/notifications.md) · [Usage and quotas](docs/guide/usage-and-quotas.md)
- [Upstream docs](https://hapi.run/docs/) · [Contributing](CONTRIBUTING.md) · [Repository workflow](AGENTS.md)

Based on [HAPI](https://github.com/tiann/hapi) and [Happy](https://github.com/slopus/happy) · [AGPL-3.0](LICENSE)

[↑ Contents](#contents)
