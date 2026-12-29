import { useLayoutEffect, useRef } from 'react';
import {
  experimental_useConversationOutline as useOutline, experimental_usePluginId as usePluginId,
  experimental_readPromptMentionClipboard as readPill,
  useBbNavigate, useSettings, type ExperimentalComposerMentionTarget, type ExperimentalMessageMetadataProps, type PluginComposerApi,
} from '@get-bb/plugin-sdk/app';
import { icon, inlineSequence, outlineExcerpt, provider } from './reply';

const mime = 'application/x-bb-inline-reply';
let drag: { threadId: string; seq: number; label: string } | undefined;

// BB owns the action button. Its adjacent metadata slot stays mounted even
// when the action bar measures and replaces the inline buttons.
export function ReplyDrag({ message }: ExperimentalMessageMetadataProps) {
  const anchor = useRef<HTMLSpanElement>(null);
  const { threadId, messageSeq, role, id } = message;
  const { items } = useOutline(threadId, role);
  const details = useSettings().values?.showReplyDetails;
  const pluginId = usePluginId();
  const navigate = useBbNavigate();
  useLayoutEffect(() => {
    const bar = anchor.current?.closest('[data-message-action-metadata]')?.parentElement;
    if (!bar || messageSeq <= 0) return;
    const selector = 'button[aria-label="Reply"]';
    function attach() {
      const button = bar?.querySelector<HTMLButtonElement>(selector);
      if (button && !button.draggable) button.draggable = true;
    }
    attach();
    const observer = new MutationObserver(attach);
    observer.observe(bar, { childList: true, subtree: true });
    const controller = new AbortController();
    const { signal } = controller;
    bar.addEventListener('dragstart', event => {
      if (!(event.target instanceof Element) || !event.target.closest(selector) || !event.dataTransfer) return;
      const item = items.find(row => row.id === id && row.messageSeq === messageSeq);
      if (!item || event.target.closest('button:disabled')) return event.preventDefault();
      const prefix = details ? `#${messageSeq} · ${role === 'user' ? 'You' : 'Assistant'}: ` : '';
      // Native editor pills are plain text, not Markdown containers.
      const preview = outlineExcerpt(item).replace(/!?\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/(\*\*|__|~~|`|\*)(.+?)\1/g, '$2');
      drag = { threadId, seq: messageSeq, label: `${prefix}${preview}` };
      event.dataTransfer.setData(mime, String(messageSeq));
      event.dataTransfer.effectAllowed = 'copy';
      window.addEventListener('dragend', () => { drag = undefined; }, { once: true, capture: true });
    }, { signal });
    const row = bar.closest('[data-timeline-row-id]');
    if (role === 'user' && row) {
      const linkQuotes = () => {
        for (const pill of Array.from(row.querySelectorAll<HTMLElement>('[data-message-column] [data-prompt-mention-resource*="reply:inline:"]'))) {
          if (pill.hasAttribute('data-reply-message')) continue;
          const mention = readPill(pill)?.mention;
          if (mention?.kind !== 'plugin') continue;
          const seq = inlineSequence(mention.pluginId, `${mention.provider}:${mention.id}`, threadId, pluginId);
          if (!seq || seq >= messageSeq) continue;
          pill.dataset.replyMessage = String(messageSeq);
          pill.dataset.replyFor = String(seq);
          pill.tabIndex = 0;
          pill.setAttribute('role', 'link');
          const open = (event: Event) => {
            event.stopPropagation();
            navigate.toThread(threadId, { messageSeq: seq });
          };
          pill.addEventListener('click', open, { signal });
          pill.addEventListener('keydown', event => { if (event.key === 'Enter') open(event); }, { signal });
          signal.addEventListener('abort', () => {
            delete pill.dataset.replyMessage;
            delete pill.dataset.replyFor;
            pill.removeAttribute('role');
            pill.removeAttribute('tabindex');
          });
        }
      };
      linkQuotes();
      const links = new MutationObserver(linkQuotes);
      links.observe(row, { childList: true, subtree: true });
      signal.addEventListener('abort', () => links.disconnect());
    }
    return () => {
      controller.abort();
      observer.disconnect();
      bar.querySelector(selector)?.removeAttribute('draggable');
    };
  }, [threadId, messageSeq, role, id, items, details, navigate, pluginId]);
  return <span hidden ref={anchor} />;
}

// BB exposes insert-at-cursor, but not point-to-cursor conversion. Use the
// mounted Tiptap view so line wraps and atomic mentions use editor positions.
type EditorElement = HTMLElement & { editor?: {
  view: {
    posAtCoords(point: { left: number; top: number }): { pos: number } | null;
    coordsAtPos(pos: number): { left: number; top: number; bottom: number };
    focus(): void;
  };
  state: { doc: { content: { size: number } } };
  commands: {
    setTextSelection(pos: number): boolean;
    insertContentAt(pos: number, node: {
      type: 'mention'; attrs: { mention: ExperimentalComposerMentionTarget; serializedText: string };
    }): boolean;
  };
} };

export function useReplyDrop(composer: PluginComposerApi, threadId: string | null, pluginId: string) {
  const anchor = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const shell = anchor.current?.closest<HTMLElement>('[data-promptbox-shell]');
    if (!shell || !threadId) return;
    // Sent edits have no plugin slots. Delegate from the thread window; queued
    // editors mount their own banner and handle only their own shell.
    const root = composer.scope.kind === 'thread' ? shell.closest<HTMLElement>('[data-thread-window]') ?? shell : shell;
    const caret = document.createElement('span');
    caret.style.cssText = 'position:fixed;pointer-events:none;width:2px;background:currentColor;z-index:100';
    const clear = () => caret.remove();
    function handle(event: DragEvent) {
      if (!drag || !event.dataTransfer?.types.includes(mime) || !(event.target instanceof Element)) return;
      const el = event.target.closest('[data-promptbox-editor-scroll], [data-promptbox-editor-content]')
        ?.querySelector<EditorElement>('[contenteditable="true"]');
      if (!el) return;
      const targetShell = el.closest('[data-promptbox-shell]');
      const sentEdit = targetShell !== shell;
      if (sentEdit && (!targetShell?.closest('[data-sent-message-inline-editor-host]') ||
          targetShell.closest('[data-thread-window]') !== root)) return;
      event.preventDefault();
      event.stopPropagation();
      const editor = el.editor;
      if (drag.threadId !== threadId || !editor) {
        event.dataTransfer.dropEffect = 'none';
        return;
      }
      // Padding has no document position. Preview and insert at the end in that case.
      const pos = editor.view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos
        ?? editor.state.doc.content.size - 1;
      event.dataTransfer.dropEffect = 'copy';
      if (event.type === 'dragover') {
        const { left, top, bottom } = editor.view.coordsAtPos(pos);
        Object.assign(caret.style, { left: `${left}px`, top: `${top}px`, height: `${bottom - top}px` });
        if (!caret.isConnected) document.body.append(caret);
        return;
      }
      clear();
      const { seq, label } = drag;
      drag = undefined;
      const mention = { kind: 'plugin' as const, pluginId, provider, icon, id: `inline:${threadId}#msg=${seq}`, label };
      if (sentEdit) {
        // composer belongs to the bottom draft. Insert BB's native mention node
        // directly in the edit so its own onUpdate and undo history run.
        if (editor.commands.insertContentAt(pos, { type: 'mention', attrs: { mention, serializedText: `@${label}` } })) {
          editor.view.focus();
        }
        return;
      }
      if (!editor.commands.setTextSelection(pos)) return;
      composer.insert({ ...mention, from: 0, to: label.length + 1 }, { at: 'cursor' });
    }
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    root.addEventListener('dragover', handle, options);
    root.addEventListener('drop', handle, options);
    root.addEventListener('dragleave', clear, options);
    window.addEventListener('dragend', clear, options);
    return () => { clear(); controller.abort(); };
  }, [composer, threadId, pluginId]);
  return anchor;
}
