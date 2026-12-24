# Message Reply

Reply to a specific message in a [BB](https://getbb.app/) thread. A one-line quote stays just above the editor while you type. After you send, the quote appears above your reply and links back to the original.

![Reply to an earlier message without losing your draft](screenshots/composer.png)

## Install

Requires BB 0.52 or later with plugin SDK 0.6.329 or later. Install **Message Reply** from BB Community or install the tagged version directly:

```sh
bb plugin install 'git:https://github.com/Ti-webdev/bb-plugin-message-reply.git@v0.2.0'
```

## Use

1. In a thread, hover over a completed message from you or the assistant and choose **Reply**.
2. Type in the usual editor. Choosing **Reply** on another message replaces the quote.
3. Send or queue the message as usual. Click the quote in the conversation to return to the original message.

![A sent reply with a quote linking to the original message](screenshots/conversation.png)

To include the message number and author, turn on **Show message number and author in quotes** in the plugin settings. It is off by default.

## Editing a reply in 0.2.0

- Delete the last character and the quote stays in place. Press **Backspace** or **Delete** again in the empty editor to remove it.
- Press **Esc** in the editor or choose **Cancel reply** to remove only the quote. Your text, mentions and attachments stay in the draft. If suggestions are open, **Esc** dismisses them first.

## What gets sent

BB saves the reply reference and an excerpt of up to 120 characters with your message. The agent receives the excerpt and a reference to the original thread and message. The reference can include a filename for an attachment-only message. Replying does not reattach the original files. The display setting does not remove this information from the sent message.

The quote is a snapshot, not a live copy. It may appear as a plain mention in the queue or on clients without the plugin. The plugin needs no separate account or paid service and makes no extra model calls. Your normal provider charges still apply.

## Local development

With the BB CLI, Node.js 24 and npm installed, run:

```sh
npm ci
npm test
npm run typecheck
npm run build
```
