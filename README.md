# Message Reply

Reply to a specific message in a [BB](https://getbb.app/) thread. A one-line quote stays just above the editor while you type. After you send, the quote links back to the original. **New in 0.3.0:** assistants can quote earlier messages, and you can follow the reply count in the other direction.

![Reply to an earlier message without losing your draft](screenshots/composer.png)

## Install

Requires BB 0.52 or later with plugin SDK 0.6.329 or later. Install **Message Reply** from BB Community or install the tagged version directly:

```sh
bb plugin install 'git:https://github.com/Ti-webdev/bb-plugin-message-reply.git@v0.3.0'
```

## Use

1. In a thread, hover over a completed message from you or the assistant and choose **Reply**.
2. Type in the usual editor. Choosing **Reply** on another message replaces the quote.
3. Send or queue the message as usual. Click the quote in the conversation to return to the original message.

To include the message number and author, turn on **Show message number and author in quotes** in the plugin settings. It is off by default.

## Editing a reply

- Delete the last character and the quote stays in place. Press **Backspace** or **Delete** again in the empty editor to remove it.
- Press **Esc** in the editor or choose **Cancel reply** to remove only the quote. Your text, mentions and attachments stay in the draft. If suggestions are open, **Esc** dismisses them first.

## Assistant replies

**Start a new agent session after installing or updating** so the agent receives the reply instructions and history tool.

When an agent answers an earlier message, it can put a clickable quote before the relevant paragraph. One answer can contain several quotes. Replies to the latest prompt need no quote. The plugin asks the agent to mark the messages it is answering; it does not infer links from old conversations.

The agent can retrieve up to 12 matching excerpts at a time from the current thread. BB displays each quote from the original message, not from text supplied by the agent. If the original is no longer in the thread outline, the answer remains readable without the quote.

![An assistant answer with separate links to two earlier messages](screenshots/conversation.png)

## Find replies

Messages with replies show a count next to the time. Click **1 reply** to jump to it. For several replies, choose an excerpt from the list. In a multi-part answer, the matching quote is highlighted. Click the quote to go back.

![Choose a reply by author, time and excerpt](screenshots/replies.png)

The count includes direct user and assistant replies in the current thread, not replies to replies. An assistant answer that quotes several messages counts once for each original. The plugin reads reply text and timestamps from BB, including sections outside the short history previews. It does not save a separate copy of your conversation.

## What gets sent

BB saves the reply reference and an excerpt of up to 120 characters with your message. The agent receives the excerpt and a reference to the original thread and message. The reference can include a filename for an attachment-only message. Replying does not reattach the original files. The display setting does not remove this information from the sent message.

Your own quote is a snapshot, not a live copy. It may appear as a plain mention in the queue or on clients without the plugin. Those clients may also show the assistant's reply markers as plain text. The plugin requires no separate account or paid service. Normal provider charges apply, including tokens used by history lookups.

## Local development

With the BB CLI, Node.js 24 and npm installed, run:

```sh
npm ci
npm test
npm run typecheck
npm run build
```
