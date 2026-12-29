import { useEffect, useState } from 'react';
import {
  experimental_useConversationOutline as useOutline, experimental_usePluginId as usePluginId, useSdk,
  type ExperimentalConversationOutlineItem as Item, type PluginBrowserBbSdk,
} from '@get-bb/plugin-sdk/app';
import { inlineSequence, outlineExcerpt, parseReply, type Reply } from './reply';

export interface IncomingReply extends Reply {
  time: number;
}

type Replies = Map<number, IncomingReply[]>;
type Sections = Map<number, IncomingReply>;

// A directive is a block, never an inline example or part of a code fence.
function sections(item: Item, text: string, time: number): Sections {
  const result: Sections = new Map();
  const seq = item.messageSeq;
  if (item.role === 'user') {
    const reply = parseReply(text);
    if (reply) result.set(reply.seq, { seq, time, author: 'You', preview: outlineExcerpt({ ...item, preview: text }) });
    return result;
  }

  let fence = '';
  let start = 0;
  let target = 0;
  function finish(end: number) {
    if (!target || result.has(target)) return;
    const preview = outlineExcerpt({ ...item, preview: text.slice(start, end) });
    result.set(target, { seq, time, author: 'Assistant', preview });
  }
  for (const match of text.matchAll(/^ {0,3}(?:(`{3,}|~{3,})(.*)|::message-reply\{seq="([1-9]\d{0,15})"\}[ \t]*$)/gm)) {
    if (match[1]) {
      if (!fence) fence = match[1];
      else if (match[1].startsWith(fence) && !match[2].trim()) fence = '';
    } else if (!fence) {
      finish(match.index);
      target = Number(match[3]);
      start = match.index + match[0].length;
    }
  }
  finish(text.length);
  return result;
}

// The outline spans the thread, but drops times, line breaks and everything
// after 200 characters. Fetch only candidate windows, shared by all counters.
class ThreadReplies {
  readonly listeners = new Set<(index: Replies) => void>();
  readonly cache = new Map<number, { item: Item; parts: Sections }>();
  readonly controller = new AbortController();
  index: Replies = new Map();
  prompts: readonly Item[] = [];
  answers: readonly Item[] = [];
  timer?: number;
  revision = 0;

  async update(sdk: PluginBrowserBbSdk, threadId: string, pluginId: string, prompts: readonly Item[], answers: readonly Item[]) {
    const revision = ++this.revision;
    const items = [...prompts, ...answers].filter(item => item.messageSeq > 0).sort((a, b) => a.messageSeq - b.messageSeq);
    const bySeq = new Map(items.map(item => [item.messageSeq, item]));
    for (const [seq, entry] of this.cache) {
      const item = bySeq.get(seq);
      if (item?.id !== entry.item.id || item.preview !== entry.item.preview) this.cache.delete(seq);
    }
    const missing = new Set<number>();
    // The 200-character outline can end two characters early if BB trims
    // a space and avoids cutting through a surrogate pair.
    for (const item of items) {
      if (this.cache.has(item.messageSeq)) continue;
      if (item.senderThreadId) continue;
      if (item.preview.length >= 198 || (item.role === 'user' ? item.preview.includes('@')
        : item.preview.includes('::message-reply{'))) missing.add(item.messageSeq);
    }
    const { signal } = this.controller;
    // Anchor on the candidate itself: a newer, streaming row can change seq
    // between reads. Reuse the next 20 conversation rows BB returns with it.
    for (const seq of missing) {
      const page = await sdk.threads.message({ threadId, seq, after: 20, signal }).catch(error => {
        // The outline may still include a deleted message or a streaming sequence.
        if (error?.code === 'message_not_found') return null;
        throw error;
      });
      if (signal.aborted || revision !== this.revision) return;
      if (!page) continue;
      for (const row of [page.message, ...page.after]) {
        const item = bySeq.get(row.messageSeq);
        if (!item || row.threadId !== threadId || row.id !== item.id || !missing.delete(row.messageSeq)) continue;
        const parts = row.role === 'user' && row.initiator !== 'user' ? new Map<number, IncomingReply>() : sections(item, row.text, row.startedAt);
        if (row.role === 'user' && row.initiator === 'user') {
          for (const { resource, end } of row.mentions) {
            if (resource.kind !== 'plugin') continue;
            const target = inlineSequence(resource.pluginId, resource.itemId, threadId, pluginId);
            if (!target || parts.has(target)) continue;
            const preview = outlineExcerpt({ ...item, preview: row.text.slice(end).trim() || row.text });
            parts.set(target, { seq: row.messageSeq, time: row.startedAt, author: 'You', preview });
          }
        }
        this.cache.set(row.messageSeq, { item, parts });
      }
    }
    const index: Replies = new Map();
    let lastPrompt = 0;
    for (const item of items) {
      if (item.role === 'user') lastPrompt = item.messageSeq;
      const entry = this.cache.get(item.messageSeq);
      if (!entry) continue;
      for (const [target, reply] of entry.parts) {
        // Match the quote renderer: AI quotes must predate the prompt being answered.
        if (target >= lastPrompt || !bySeq.has(target)) continue;
        const list = index.get(target);
        if (list) list.push(reply);
        else index.set(target, [reply]);
      }
    }
    this.index = index;
    for (const listener of this.listeners) listener(index);
  }
}

const active = new WeakMap<PluginBrowserBbSdk, Map<string, ThreadReplies>>();

export function useReplies(threadId: string, seq: number) {
  const sdk = useSdk();
  const pluginId = usePluginId();
  const { items: prompts } = useOutline(threadId, 'user');
  const { items: answers } = useOutline(threadId, 'assistant');
  const [index, setIndex] = useState<Replies>();
  useEffect(() => {
    let threads = active.get(sdk);
    if (!threads) active.set(sdk, threads = new Map());
    let store = threads.get(threadId);
    if (!store) threads.set(threadId, store = new ThreadReplies());
    store.listeners.add(setIndex);
    setIndex(store.index);
    return () => {
      store.listeners.delete(setIndex);
      if (store.listeners.size) return;
      window.clearTimeout(store.timer);
      store.controller.abort();
      threads.delete(threadId);
    };
  }, [sdk, threadId]);
  useEffect(() => {
    const store = active.get(sdk)!.get(threadId)!;
    // All mounted rows receive the same outline changes. Coalesce them and
    // avoid a request for every token in a streaming response.
    store.prompts = prompts;
    store.answers = answers;
    if (store.timer !== undefined) return;
    store.timer = window.setTimeout(() => {
      store.timer = undefined;
      void store.update(sdk, threadId, pluginId, store.prompts, store.answers).catch(error => {
        if (!store.controller.signal.aborted) console.error('Message Reply: cannot read replies', error);
      });
    }, 250);
  }, [sdk, threadId, pluginId, prompts, answers]);
  return index?.get(seq);
}
