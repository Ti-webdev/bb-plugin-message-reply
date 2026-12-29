When a thread has moved on, “let’s try that” can refer to several ideas. Choose **Reply** on the message you mean, whether it came from you or the assistant.

## Write your reply

A one-line quote appears just above the editor. Choose another message to change the quote. Deleting the last character keeps the quote in place so you can start over. Press **Backspace** or **Delete** again in the empty editor to remove it.

Press **Esc** in the editor or select **Cancel reply** to remove the quote without losing your text, mentions or attachments. If suggestions are open, **Esc** closes them first.

## Quote several messages

On desktop, drag the **Reply** button into the standard BB editor. Drop it where you want the quote, or on empty padding to append it. Repeat for each earlier message in the same thread. You can also [insert quotes while editing](https://github.com/Ti-webdev/bb-plugin-message-reply/blob/v0.4.0/screenshots/inline.png) your sent or queued messages. Dragging requires a visible button, not a menu item.

## Find the original

Send or queue your reply as usual. Click a quote to jump back to the original. Turn on **Show message number and author in quotes** in the plugin settings for more detail. Inline quotes keep their original plain-text labels.

## When the assistant replies

Start a new agent session after installing or updating. The assistant can then quote several earlier messages in one answer. Each quote links to the message it addresses. The assistant chooses when to quote; the plugin does not add quotes to old answers.

## Find replies

Click **1 reply** beside the time to jump to a direct reply. If there are several, choose one by author, time and excerpt. In a multi-part assistant answer, the matching quote is highlighted. Click it to return to the original.

## Requirements and privacy

Requires BB 0.52 or later with plugin SDK 0.6.329 or later. The plugin reads messages and timestamps in the current thread to count replies. BB saves the reference and an excerpt of up to 120 characters with your reply and sends them to your agent. The agent can retrieve up to 12 earlier excerpts per request in the same thread. Original attachments are not copied. No extra account or paid service is required. Normal provider charges apply, including tokens used by history lookups.
