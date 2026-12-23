import { useId } from 'react';
import remend from 'remend';
import {
  definePluginApp, Markdown,
  experimental_MESSAGE_ACTION_GROUPS as groups,
  experimental_useConversationOutline as useOutline,
  experimental_usePluginId as usePluginId,
  useBbNavigate, useComposer, useSettings,
  type ExperimentalMessageMetadataProps,
} from '@get-bb/plugin-sdk/app';
import { Icon } from './components/ui/icon';
import { draftReply, icon, parseReply, replyMention, withReply, type Reply } from './reply';
import './app.css';

function ReplyLink({ threadId, reply }: { threadId: string; reply: Reply }) {
  const navigate = useBbNavigate();
  const showDetails = useSettings().values?.showReplyDetails === true;
  const previewId = useId();
  // The stored excerpt can end inside emphasis, code or a link. Only repair the display copy.
  const preview = reply.preview.endsWith('…') ? remend(reply.preview, { linkMode: 'text-only' }) : reply.preview;
  return (
    <div className="relative flex min-w-0 items-center gap-2 py-1 text-xs text-muted-foreground hover:text-foreground">
      <Icon name={icon} className="size-3.5 shrink-0" aria-hidden />
      <div id={previewId} className="truncate" dir="auto" inert>
        {showDetails && `Reply to #${reply.seq} · ${reply.author} `}
        <Markdown className="reply-markdown inline text-xs leading-4 text-inherit"
                  content={preview.replaceAll('![', '[').replaceAll('<', '&lt;')} />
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
  const mention = draftReply(composer.draft, pluginId);
  if (!mention || composer.scope.kind !== 'thread') return null;
  const reply = parseReply(composer.text);
  const { threadId } = composer.scope;
  if (!reply || mention.id !== `${threadId}#msg=${reply.seq}`) return null;
  return (
    <div data-reply-draft="" className="order-last flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border bg-card py-1 pl-3 pr-1">
      <ReplyLink threadId={threadId} reply={reply} />
      <button type="button" aria-label="Cancel reply" title="Cancel reply"
              className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring pointer-coarse:size-9"
              onClick={() => {
                composer.replace(current => withReply(current, pluginId));
                composer.focus();
              }}>
        <Icon name="X" className="size-3.5" aria-hidden />
      </button>
    </div>
  );
}

function SentReply({ message }: ExperimentalMessageMetadataProps) {
  const { items } = useOutline(message.threadId, 'user');
  const row = items.find(item => item.id === message.id);
  const reply = row && parseReply(row.preview);
  if (!reply || reply.seq >= message.messageSeq) return null;
  return (
    <div data-reply-sent="" className="min-w-0 max-w-[70%] border-l-2 border-border pl-2 max-sm:max-w-full">
      <ReplyLink threadId={message.threadId} reply={reply} />
    </div>
  );
}

export default definePluginApp(app => {
  app.slots.messageAction({
    id: 'reply', title: 'Reply', icon,
    experimental_group: groups.compose,
    experimental_placement: 'inline',
    experimental_useData: () => usePluginId(),
    experimental_item({ composer, message, data: pluginId }) {
      if (composer?.scope.kind !== 'thread' || composer.scope.threadId !== message.threadId) return null;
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
    id: 'reply', scopes: ['thread'],
    banners: [{ id: 'source', chrome: 'bare', component: ReplyBanner }],
  });
  app.slots.experimental_messageMetadata({
    id: 'reply', placement: 'above',
    component: ({ message }) => message.role === 'user' && message.initiator === 'user' && message.messageSeq > 0
      ? <SentReply message={message} /> : null,
  });
});
