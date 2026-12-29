import { useCallback, useId, useLayoutEffect, useRef } from 'react';
import {
  definePluginApp,
  experimental_MESSAGE_ACTION_GROUPS as groups,
  experimental_useConversationOutline as useOutline,
  experimental_usePluginId as usePluginId,
  useBbNavigate, useComposer, useSettings,
  type ComposerMention, type ExperimentalMessageMetadataProps, type PluginMessageDirectiveProps,
} from '@get-bb/plugin-sdk/app';
import { Icon } from './components/ui/icon';
import { ReplyCount } from './reply-count';
import { ReplyDrag, useReplyDrop } from './reply-drag';
import { ReplyMarkdown } from './reply-markdown';
import { draftReply, icon, outlineExcerpt, parseReply, replyMention, withReply, type Reply } from './reply';
import './app.css';

function ReplyLink({ threadId, reply }: { threadId: string; reply: Reply }) {
  const navigate = useBbNavigate();
  const showDetails = useSettings().values?.showReplyDetails === true;
  const previewId = useId();
  return (
    <div className="relative flex min-w-0 items-center gap-2 py-1 text-xs text-muted-foreground hover:text-foreground">
      <Icon name={icon} className="size-3.5 shrink-0" aria-hidden />
      <div id={previewId} className="truncate" dir="auto" inert>
        {showDetails && `Reply to #${reply.seq} · ${reply.author} `}
        <ReplyMarkdown text={reply.preview} />
      </div>
      {/* Markdown can contain links. Keep a single navigation target over the whole preview. */}
      <a href={navigate.experimental_threadHref(threadId, { messageSeq: reply.seq })}
         aria-labelledby={previewId} title="Go to original message"
         className="absolute inset-0 rounded-sm focus-visible:ring-1 focus-visible:ring-ring" />
    </div>
  );
}

function ReplyBanner() {
  const composer = useComposer();
  const pluginId = usePluginId();
  const draft = composer.draft;
  const mention = draftReply(draft, pluginId);
  const threadId = 'threadId' in composer.scope ? composer.scope.threadId : null;
  const reply = mention && parseReply(draft.text);
  const active = !!threadId && !!mention && !!reply && mention.id === `${threadId}#msg=${reply.seq}`;
  const banner = useRef<HTMLDivElement>(null);
  const dropAnchor = useReplyDrop(composer, threadId, pluginId);
  const deleting = useRef<ComposerMention | null>(null);
  const cancel = useCallback(() => {
    composer.replace(current => withReply(current, pluginId));
    composer.focus();
  }, [composer, pluginId]);

  // A selection or Chromium's last-character deletion can take the hidden pill
  // with it. Only the draft change caused by that deletion may restore it.
  useLayoutEffect(() => {
    const saved = deleting.current;
    deleting.current = null;
    if (!saved || mention || !threadId || saved.kind !== 'plugin' || !saved.id.startsWith(`${threadId}#msg=`)) return;
    composer.replace(current => withReply(current, pluginId, saved));
    if (!draft.text) composer.focus();
  }, [draft, mention, composer, pluginId, threadId]);

  useLayoutEffect(() => {
    if (!active) return;
    const box = banner.current?.closest('[data-promptbox-shell]')?.querySelector<HTMLElement>(
      ':scope > :is([data-follow-up-composer-anchor], [data-composer-box])',
    );
    if (!box) return;
    function reset() { deleting.current = null; }
    function handle(event: KeyboardEvent | InputEvent) {
      reset();
      if (event.defaultPrevented || event.isComposing) return;
      const escape = event instanceof KeyboardEvent && event.key === 'Escape';
      if (event instanceof KeyboardEvent) {
        if (!escape && event.key !== 'Backspace' && event.key !== 'Delete') return;
      } else if (!event.inputType.startsWith('delete')) return;
      const target = event.target;
      if (!(target instanceof HTMLElement) || !target.matches('[data-promptbox-editor-content] [contenteditable="true"]')) return;
      if (escape && target.closest('[data-promptbox]')?.querySelector('[data-promptbox-typeahead-menu]')) return;
      const current = composer.draft;
      const pill = draftReply(current, pluginId);
      if (!pill) return;
      const start = pill.to + (current.text[pill.to] === '\n' ? 1 : 0);
      if (!escape && current.text.length > start) {
        deleting.current = pill;
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (!(event instanceof KeyboardEvent && event.repeat)) cancel();
    }
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    box.addEventListener('keydown', handle, options);
    box.addEventListener('beforeinput', handle, options);
    box.addEventListener('keyup', reset, options);
    box.addEventListener('focusout', reset, options);
    return () => controller.abort();
  }, [active, composer, pluginId, cancel]);

  return <>
    <span hidden ref={dropAnchor} />
    {active && <div ref={banner} data-reply-draft="" className="order-last flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border bg-card py-1 pl-3 pr-1">
      <ReplyLink threadId={threadId} reply={reply} />
      <button type="button" aria-label="Cancel reply" title="Cancel reply (Esc)" aria-keyshortcuts="Escape"
              className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring pointer-coarse:size-9"
              onClick={cancel}>
        <Icon name="X" className="size-3.5" aria-hidden />
      </button>
    </div>}
  </>;
}

function SentReply({ message }: ExperimentalMessageMetadataProps) {
  const { items } = useOutline(message.threadId, 'user');
  const row = items.find(item => item.id === message.id);
  const reply = row && parseReply(row.preview);
  if (!reply || reply.seq >= message.messageSeq) return null;
  return <ReplyQuote threadId={message.threadId} messageSeq={message.messageSeq} reply={reply} />;
}

function AssistantReply({ attributes, message }: PluginMessageDirectiveProps) {
  const { threadId } = message;
  const { items: prompts } = useOutline(threadId, 'user');
  const { items: answers } = useOutline(threadId, 'assistant');
  if (!/^[1-9]\d{0,15}$/.test(attributes.seq)) return null;
  const seq = Number(attributes.seq);
  if (!Number.isSafeInteger(seq)) return null;
  // Check the prompt at the time of this answer, not the end of today's history.
  const answer = answers.find(item => item.id === message.id);
  if (!answer || !prompts.some(item => item.messageSeq > seq && item.messageSeq < answer.messageSeq)) return null;
  const target = prompts.find(item => item.messageSeq === seq) ?? answers.find(item => item.messageSeq === seq);
  if (!target) return null;
  return <ReplyQuote threadId={threadId} messageSeq={answer.messageSeq} reply={{
    seq, author: target.role === 'user' ? 'You' : 'Assistant', preview: outlineExcerpt(target),
  }} />;
}

function ReplyQuote({ threadId, messageSeq, reply }: { threadId: string; messageSeq: number; reply: Reply }) {
  return (
    <div data-reply-sent="" data-reply-message={messageSeq} data-reply-for={reply.seq}
         className="min-w-0 max-w-[70%] border-l-2 border-border pl-2 max-sm:max-w-full">
      <ReplyLink threadId={threadId} reply={reply} />
    </div>
  );
}

export default definePluginApp(app => {
  app.slots.messageDirective({ id: 'message-reply', component: AssistantReply });
  app.slots.messageAction({
    id: 'reply', title: 'Reply', icon,
    experimental_group: groups.compose,
    experimental_placement: 'inline',
    experimental_useData: () => usePluginId(),
    experimental_item({ composer, message, data: pluginId }) {
      if (!composer || !('threadId' in composer.scope) || composer.scope.threadId !== message.threadId) return null;
      return {
        label: 'Reply', disabled: !message.experimental_settled,
        run() {
          const target = replyMention(message, pluginId);
          composer.replace(current => withReply(current, pluginId, target));
          composer.focus();
        },
      };
    },
  });
  app.composer.customize({
    id: 'reply', scopes: ['thread', 'queued-message'],
    banners: [{ id: 'source', chrome: 'bare', component: ReplyBanner }],
  });
  app.slots.experimental_messageMetadata({
    id: 'reply', placement: 'above',
    component: ({ message }) => message.role === 'user' && message.initiator === 'user' && message.messageSeq > 0
      ? <SentReply message={message} /> : null,
  });
  app.slots.experimental_messageMetadata({
    id: 'reply-count', placement: 'actionRow', component: props => <><ReplyDrag {...props} /><ReplyCount {...props} /></>,
  });
});
