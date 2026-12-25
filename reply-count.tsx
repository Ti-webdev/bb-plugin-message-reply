import { useId, useRef, useState, type MouseEvent } from 'react';
import * as Popover from '@radix-ui/react-popover';
import {
  experimental_usePluginId as usePluginId, useBbNavigate,
  type ExperimentalMessageMetadataProps,
} from '@get-bb/plugin-sdk/app';
import { Icon } from './components/ui/icon';
import { ReplyMarkdown } from './reply-markdown';
import { useReplies, type IncomingReply } from './reply-index';

// BB handles deep links and virtualized rows. Once its reveal has settled,
// refine the destination to our own quote, not the start of a long answer.
const pending = new WeakMap<Element, () => void>();
function followSection(trigger: HTMLElement, original: number, reply: number) {
  const pane = trigger.closest('[data-thread-window]') ?? trigger.closest('[data-timeline-row-list]');
  if (!pane) return;
  pending.get(pane)?.();
  const target = `[data-reply-message="${reply}"][data-reply-for="${original}"]`;
  let revealed: Element | undefined;
  let section: HTMLElement | null = null;
  const observer = new MutationObserver(changes => {
    // A previous row may still be flashing. Wait for BB's new reveal, then
    // for the matching directive if its Markdown is still mounting.
    for (const { type, target } of changes) {
      if (type === 'attributes' && target instanceof Element && target.matches('[data-timeline-row-id].bb-search-flash')) {
        revealed = target;
      }
    }
    section = revealed?.querySelector<HTMLElement>(target) ?? null;
    if (!section) return;
    observer.disconnect();
    window.clearTimeout(timer);
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    section.scrollIntoView({ block: 'center', inline: 'nearest', behavior: reduced ? 'instant' : 'smooth' });
    section.setAttribute('data-reply-highlight', '');
    timer = window.setTimeout(stop, 1800);
  });
  const stop = () => {
    observer.disconnect();
    window.clearTimeout(timer);
    section?.removeAttribute('data-reply-highlight');
    pending.delete(pane);
  };
  let timer = window.setTimeout(stop, 8000);
  pending.set(pane, stop);
  observer.observe(pane, { childList: true, attributes: true, attributeFilter: ['class'], subtree: true });
}

const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

function ReplyTime({ timestamp }: { timestamp: number }) {
  const date = new Date(timestamp);
  const now = new Date();
  const day = date.toDateString() === now.toDateString() ? '' : date.toLocaleDateString(undefined, {
    month: 'short', day: 'numeric', year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
  return (
    <time dateTime={date.toISOString()} title={date.toLocaleString()} className="text-muted-foreground tabular-nums">
      {day && `${day}, `}{clock.format(date)}
    </time>
  );
}

const control = 'inline-flex h-5 items-center gap-1 rounded-sm text-xs font-medium text-muted-foreground hover:text-foreground hover:underline focus-visible:ring-1 focus-visible:ring-ring';

export function ReplyCount({ message }: ExperimentalMessageMetadataProps) {
  const { threadId, messageSeq } = message;
  const replies = useReplies(threadId, messageSeq);
  const navigate = useBbNavigate();
  const pluginId = usePluginId();
  const listId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  if (!replies?.length) return null;
  const count = replies.length === 1 ? '1 reply' : `${replies.length} replies`;
  const label = <><Icon name="CornerDownRight" className="size-3.5 shrink-0" aria-hidden />{count}</>;
  function link(reply: IncomingReply) {
    return {
      href: navigate.experimental_threadHref(threadId, { messageSeq: reply.seq }),
      onClick(event: MouseEvent<HTMLAnchorElement>) {
        if (event.defaultPrevented || event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        followSection(trigger.current ?? event.currentTarget, messageSeq, reply.seq);
        setOpen(false);
      },
    };
  }
  if (replies.length === 1) return (
    <a data-reply-count="" className={control} {...link(replies[0])}>{label}</a>
  );
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger ref={trigger} data-reply-count="" className={control}>{label}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content data-bb-plugin-root="" data-bb-plugin={pluginId} data-bb-portaled-overlay=""
          aria-label={count} sideOffset={6} align={message.role === 'user' ? 'end' : 'start'} collisionPadding={12}
          className="z-50 w-80 max-w-[calc(100vw-24px)] overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-lg outline-none">
          <div className="border-b border-border px-3 py-2 text-xs font-medium">{count}</div>
          <div className="max-h-[min(18rem,45vh)] overflow-y-auto overscroll-contain p-1">
            {replies.map(reply => (
              <div key={reply.seq} className="relative rounded-lg px-2 py-2 hover:bg-state-hover focus-within:bg-state-hover">
                <div id={`${listId}-${reply.seq}`} inert>
                  <div className="mb-0.5 flex items-baseline justify-between gap-2 text-xs">
                    <span className="font-medium">{reply.author}</span>
                    <ReplyTime timestamp={reply.time} />
                  </div>
                  <div className="line-clamp-2 break-words text-muted-foreground" dir="auto">
                    <ReplyMarkdown text={reply.preview} />
                  </div>
                </div>
                <a {...link(reply)} aria-labelledby={`${listId}-${reply.seq}`}
                   className="absolute inset-0 rounded-lg focus-visible:ring-1 focus-visible:ring-ring" />
              </div>
            ))}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
