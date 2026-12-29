import type { ComposerDraftSnapshot, ComposerMention, ThreadChatMessageReference } from '@get-bb/plugin-sdk/app';

export const provider = 'reply';
export const icon = 'ArrowTurnBackward';

export function inlineSequence(owner: string, itemId: string, threadId: string, pluginId: string) {
  const prefix = `${provider}:inline:${threadId}#msg=`;
  if (owner !== pluginId || !itemId.startsWith(prefix)) return null;
  const seq = Number(itemId.slice(prefix.length));
  return Number.isSafeInteger(seq) && seq > 0 && itemId === prefix + seq ? seq : null;
}

// BB's outline retains the first 200 characters, with line breaks collapsed.
// Keep the entire reference in that prefix so history needs no per-message fetch.
// Pre-release drafts and messages used Russian labels. Read both formats.
const header = /^@(?:Reply to|Ответ на) #(0|[1-9]\d{0,15}) · (You|Assistant|Вы|Ассистент): «([^»\r\n]{1,120})»/u;

export interface Reply {
  seq: number;
  author: string;
  preview: string;
}

export function parseReply(text: string): Reply | null {
  const match = header.exec(text);
  if (!match || !Number.isSafeInteger(Number(match[1]))) return null;
  const author = match[2] === 'You' || match[2] === 'Вы' ? 'You' : 'Assistant';
  return { seq: Number(match[1]), author, preview: match[3] };
}

// BB collapses line breaks in the outline. Don't quote the reply markers themselves.
function excerpt(role: 'user' | 'assistant', text: string, fallback: string) {
  const body = role === 'user' ? text.replace(header, '')
    : text.replace(/(^|\s)::message-reply\{seq="\d+"\}(?=\s|$)/gu, '$1');
  const line = (body.trim() || fallback).replace(/\s+/gu, ' ');
  return line.length > 120 ? line.slice(0, 119).replace(/[\uD800-\uDBFF]$/, '') + '…' : line;
}

export function outlineExcerpt(item: { role: 'user' | 'assistant'; preview: string; attachmentSummary: { imageCount: number; fileCount: number } | null }) {
  const files = item.attachmentSummary;
  return excerpt(item.role, item.preview, files?.fileCount ? 'Attachment' : files?.imageCount ? 'Image' : 'Message without text');
}

export function replyMention(message: ThreadChatMessageReference, pluginId: string): ComposerMention {
  const seq = message.experimental_messageSeq;
  const author = message.role === 'user' ? 'You' : 'Assistant';
  const fallback = message.experimental_attachments[0]?.name ||
    (message.experimental_imageUrls.length ? 'Image' : 'Message without text');
  const preview = excerpt(message.role, message.text, fallback).replaceAll('«', '“').replaceAll('»', '”');
  const label = `Reply to #${seq} · ${author}: «${preview}»`;
  return {
    kind: 'plugin', pluginId, provider, icon, id: `${message.threadId}#msg=${seq}`,
    from: 0, to: label.length + 1, label,
  };
}

export function draftReply(draft: ComposerDraftSnapshot, pluginId: string) {
  const first = draft.mentions[0];
  return first?.kind === 'plugin' && first.from === 0 && first.pluginId === pluginId &&
    first.provider === provider && !first.id.startsWith('inline:') ? first : null;
}

// Replace only our leading pill and its separator. The editor owns all other
// text, mentions and uploads, including edits made after picking a target.
export function withReply(draft: ComposerDraftSnapshot, pluginId: string, next?: ComposerMention) {
  const previous = draftReply(draft, pluginId);
  if (!previous && !next) return draft;
  let end = previous?.to ?? 0;
  let text = draft.text;
  if (previous && text[end] === '\n') end++;
  else if (previous && text.endsWith('\n')) {
    // Chromium can insert text before the hidden break. BB then adds a space
    // between the mention and a word during serialization.
    if (text[end] === ' ') end++;
    text = text.slice(0, -1);
  }
  const prefix = next ? `@${next.label}\n` : '';
  const delta = prefix.length - end;
  const mentions = next ? [next] : [];
  for (const item of draft.mentions) {
    if (item === previous) continue;
    mentions.push(delta ? { ...item, from: item.from + delta, to: item.to + delta } : item);
  }
  return { text: prefix + text.slice(end), mentions };
}
