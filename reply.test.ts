// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  createFakePluginHost, experimental_makeActionContext, experimental_scanPublicSdkOnly,
  makeMessageDispatchHookContext,
} from '@get-bb/plugin-sdk/testing';
import { loadPluginApp, renderSlot } from '@get-bb/plugin-sdk/testing/app';
import {
  useComposer, type ComposerDraftSnapshot, type PluginComposerApi, type ThreadChatMessageReference,
} from '@get-bb/plugin-sdk/app';
import activate from './server';
import definition from './app';

const pluginId = 'message-reply';
const threadId = 'thr_example';
const original: ThreadChatMessageReference = {
  id: 'msg_1', threadId, role: 'assistant', text: 'First option:\n  keep the default',
  sourceSeqEnd: 81, experimental_messageSeq: 42, experimental_settled: true,
  experimental_attachments: [], experimental_imageUrls: [],
};
const draft: ComposerDraftSnapshot = {
  text: 'Yes @readme',
  mentions: [{ kind: 'path', path: 'readme', label: 'readme', source: 'workspace', entryKind: 'file', from: 4, to: 11 }],
  attachments: [{ type: 'localFile', path: 'notes.txt', name: 'notes.txt' }],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openComposer(initial = draft, submittingBlockedReason?: string) {
  const app = await loadPluginApp(definition, { pluginId });
  const Banner = app.composerCustomizations.flatMap(c => c.banners ?? [])[0]?.component;
  const registration = app.messageActions.find(a => a.experimental_placement !== 'menu');
  let composer!: PluginComposerApi;
  let data: unknown;
  const slot = renderSlot({ component() {
    composer = useComposer();
    data = registration?.experimental_useData?.({ threadId });
    return createElement('div', { 'data-thread-window': '' },
      createElement('div', { 'data-promptbox-shell': '' },
        Banner && createElement(Banner),
        createElement('div', { 'data-composer-box': '' },
          createElement('form', { 'data-promptbox': '' },
            createElement('div', { 'data-promptbox-editor-content': '' },
              createElement('div', { contentEditable: true, role: 'textbox' }))))));
  } }, {}, { pluginId, context: { threadId, projectId: 'p' }, composer: { ...initial, submittingBlockedReason } });

  function action(message = original, target: PluginComposerApi | null = composer) {
    return registration?.experimental_item?.({
      ...experimental_makeActionContext({ composer: target }), message, requestEdit: null, data,
    });
  }
  async function reply(message = original) {
    const item = action(message);
    expect(item?.label).toBe('Reply');
    expect(item?.disabled).not.toBe(true);
    await act(async () => item!.run({ invokedFrom: 'button', confirm() {} }));
  }
  return { slot, composer, action, reply, editor: within(slot.container).getByRole('textbox') };
}

async function renderHistory(preview: string, id: 'sent' | 'plain' = 'sent', settings?: { showReplyDetails: boolean }) {
  const app = await loadPluginApp(definition, { pluginId });
  const messageSeq = id === 'sent' ? 95 : 96;
  return renderSlot(app.messageMetadata[0], {
    message: { id, threadId, messageSeq, createdAt: 1, role: 'user', initiator: 'user', turnId: null },
  }, { pluginId, settings, conversationOutlines: { [threadId]: { user: [
    { id: 'sent', messageSeq: 95, role: 'user', preview: preview.replace(/\s+/g, ' ').slice(0, 200), senderThreadId: null, attachmentSummary: null },
    { id: 'plain', messageSeq: 96, role: 'user', preview: draft.text, senderThreadId: null, attachmentSummary: null },
  ] } } });
}

function row(messageSeq: number, role: 'user' | 'assistant', preview: string) {
  return { id: `message-${messageSeq}`, messageSeq, role, preview, senderThreadId: null, attachmentSummary: null };
}

const historyRows = [
  row(3, 'user', 'How do we deploy?'),
  row(7, 'assistant', 'Start with **10%** of traffic.'),
  row(12, 'user', '@Reply to #7 · Assistant: «Start with 10%» What about rollback?'),
  row(20, 'user', 'Answer my earlier questions.'),
  row(24, 'assistant', 'The answers'),
  row(30, 'user', 'A later message'),
];

async function renderAssistant(targets: string[], showReplyDetails = false) {
  const app = await loadPluginApp(definition, { pluginId });
  const Quote = app.messageDirectives.find(d => d.id === 'message-reply')!.component;
  const message = { id: 'message-24', threadId, turnId: 'turn', projectId: 'project' };
  return renderSlot({ component: () => createElement('section', null,
    targets.map(seq => createElement(Quote, {
      key: seq, attributes: { seq }, message, source: `::message-reply{seq="${seq}"}`, openWorkspaceFile: null,
    }))) }, {}, { pluginId, settings: { showReplyDetails }, conversationOutlines: { [threadId]: {
      user: historyRows.filter(r => r.role === 'user'), assistant: historyRows.filter(r => r.role === 'assistant'),
    } } });
}

it('links each answer in a single assistant message to its own earlier prompt, in answer order', async () => {
  const slot = await renderAssistant(['12', '3']);
  expect(slot.getAllByRole('link').map(a => a.getAttribute('href'))).toEqual([
    '/threads/thr_example#msg=12', '/threads/thr_example#msg=3',
  ]);
  expect(slot.getByRole('link', { name: 'What about rollback?' }).getAttribute('href')).toBe('/threads/thr_example#msg=12');
  expect(slot.getByRole('link', { name: 'How do we deploy?' }).getAttribute('href')).toBe('/threads/thr_example#msg=3');
});

it('can also quote an earlier assistant message, respecting the author setting', async () => {
  const slot = await renderAssistant(['7'], true);
  expect(slot.getByRole('link', { name: /Reply to #7 · Assistant Start with .*10%/ }).getAttribute('href'))
    .toBe('/threads/thr_example#msg=7');
});

it('never links to the latest prompt at answer time, itself, future, missing or forged targets', async () => {
  const slot = await renderAssistant(['20', '24', '30', '9', '3e0', '03', '3#msg=7', '9007199254740992']);
  expect(slot.queryAllByRole('link')).toEqual([]);
});

it('looks up exact earlier sequences in the calling thread, even when older than the recent window', async () => {
  const rows = [
    ...historyRows.slice(0, 3),
    ...Array.from({ length: 50 }, (_, i) => row(20 + i, 'user', 'More')),
    row(90, 'user', 'Can you answer my earlier rollback question?'),
    row(91, 'assistant', 'Checking the rollback plan.'),
  ];
  const { bb, harness } = createFakePluginHost({ pluginId, sdk: { threads: {
    conversationOutline: async ({ threadId: id }) => ({ maxSeq: 91, items: id === threadId ? rows : [] }),
  } } });
  try {
    await activate(bb);
    const lookup = (query?: string) => harness.behavior.callAgentTool('message_reply_history', query ? { query } : {}, { threadId });
    expect(JSON.parse(String(await lookup('ROLLBACK')))).toEqual([
      { seq: 12, role: 'user', preview: 'What about rollback?' },
    ]);
    const recent = JSON.parse(String(await lookup()));
    expect(recent[0].seq).toBe(69);
    expect(recent.length).toBeLessThan(50);
    expect(recent).not.toContainEqual(expect.objectContaining({ seq: 90 }));
  } finally {
    await harness.lifecycle.dispose();
  }
});

it('quotes the actual assistant answer when the user replies to a multi-part answer', async () => {
  const { slot, reply } = await openComposer();
  await reply({ ...original, text: '::message-reply{seq="3"}\n\nRoll out in stages.\n\n::message-reply{seq="12"}\n\nKeep the old index.' });
  expect(slot.getByRole('link', { name: 'Roll out in stages. Keep the old index.' }).getAttribute('href'))
    .toBe('/threads/thr_example#msg=42');
});

// BB only includes the first 200 characters in the outline, not necessarily all
// the directives. Supply the complete messages separately, as the client does.
const longAnswer = `::message-reply{seq="12"}\n\nKeep the previous index. ${'Details. '.repeat(25)}\n\n::message-reply{seq="3"}\n\nRoll out in stages.`;

function conversation(item: (typeof historyRows)[number]) {
  const { messageSeq, id, preview: text } = item;
  const startedAt = new Date(2020, 0, 1, 14, messageSeq).getTime();
  const base = { id, threadId, messageSeq, kind: 'conversation' as const, text, startedAt, createdAt: startedAt,
    sourceSeqStart: messageSeq, sourceSeqEnd: messageSeq, turnId: null, attachments: null };
  return item.role === 'assistant'
    ? { ...base, role: 'assistant' as const, turnRequest: null }
    : { ...base, role: 'user' as const, initiator: 'user' as const, senderThreadId: null, mentions: [],
      systemMessageKind: 'unlabeled' as const, systemMessageSubject: null,
      turnRequest: { isGrouped: false, kind: 'message' as const, status: 'accepted' as const } };
}

async function counters(rows = [...historyRows.slice(0, 4), row(24, 'assistant', longAnswer)], missingSeq?: number,
  mentions: { start: number; end: number; resource: { kind: 'plugin'; pluginId: string; itemId: string; label: string } }[] = []) {
  const app = await loadPluginApp(definition, { pluginId });
  const Counter = app.messageMetadata.find(slot => slot.placement === 'actionRow')!.component;
  const messages = rows.map(conversation);
  if (mentions.length) Object.assign(messages.at(-1)!, { mentions });
  const outline = rows.map(r => ({ ...r, preview: r.preview.replace(/\s+/g, ' ').slice(0, 200) }));
  const slot = renderSlot({ component: () => createElement('div', { 'data-timeline-row-list': 'top-level' },
    messages.map(message => createElement('div', { 'data-timeline-row-id': message.id, key: message.id },
      createElement(Counter, { message })))) }, {}, { pluginId,
    conversationOutlines: { [threadId]: {
      user: outline.filter(r => r.role === 'user'), assistant: outline.filter(r => r.role === 'assistant'),
    } },
    sdk: { threads: { message: async ({ seq, before = 0, after = 0, threadId: requested }) => {
      const i = messages.findIndex(m => m.messageSeq === seq && m.threadId === requested);
      if (i < 0 || seq === missingSeq) throw Object.assign(Error('Message not found'), { code: 'message_not_found' });
      return { message: messages[i], before: messages.slice(Math.max(0, i - before), i), after: messages.slice(i + 1, i + after + 1) };
    } } },
  });
  const at = (seq: number) => within(slot.container.querySelector<HTMLElement>(`[data-timeline-row-id="message-${seq}"]`)!);
  return { at, slot };
}

it('leaves ordinary messages alone, but links both user and assistant originals to their single reply', async () => {
  const { at, slot } = await counters();
  const href = async (seq: number) => (await at(seq).findByRole('link', { name: '1 reply' })).getAttribute('href');
  expect(await href(3)).toBe('/threads/thr_example#msg=24');
  expect(await href(12)).toBe('/threads/thr_example#msg=24');
  expect(await href(7)).toBe('/threads/thr_example#msg=12');
  expect(at(20).queryByText(/repl/i)).toBeNull();
  expect(at(24).queryByText(/repl/i)).toBeNull();
  expect(slot.inspection.sdkCalls).toHaveLength(1);
});

it('lists direct replies in time order with each author, timestamp and relevant excerpt, without navigating on open', async () => {
  // Radix measures the popover in a browser; jsdom has no layout engine.
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  const { at } = await counters([...historyRows.slice(0, 4), row(24, 'assistant', longAnswer),
    row(30, 'user', '@Ответ на #3 · Вы: «How do we deploy?» I can deploy now. ![Plan](https://example.org/plan.png)'),
    row(32, 'user', '@Reply to #30 · You: «I can deploy now.» Nested reply')]);
  const toggle = await at(3).findByRole('button', { name: '2 replies' });
  expect(toggle.hasAttribute('href')).toBe(false);
  const page = within(document.body);
  expect(page.queryByRole('dialog')).toBeNull();
  fireEvent.click(toggle);
  const list = within(await page.findByRole('dialog', { name: '2 replies' }));
  const links = list.getAllByRole('link');
  expect(links.map(link => link.getAttribute('href'))).toEqual(['/threads/thr_example#msg=24', '/threads/thr_example#msg=30']);
  expect(list.getByRole('link', { name: /Assistant.*Roll out in stages\./ })).toBe(links[0]);
  expect(list.getByRole('link', { name: /You.*I can deploy now\./ })).toBe(links[1]);
  // As in the quote itself, do not fetch an image from the excerpt.
  expect(list.queryByText(/!\[Plan\]/)).toBeNull();
  const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  for (const [index, minute] of [24, 30].entries()) {
    const sent = new Date(2020, 0, 1, 14, minute);
    const time = links[index].parentElement?.querySelector('time');
    expect(time?.dateTime).toBe(sent.toISOString());
    expect(time?.textContent).toBe(`${day.format(sent)}, ${clock.format(sent)}`);
  }
  expect(list.queryByText(/How do we deploy\?/)).toBeNull();
  expect(at(30).getByRole('link', { name: '1 reply' }).getAttribute('href')).toBe('/threads/thr_example#msg=32');
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => expect(page.queryByRole('dialog')).toBeNull());
  fireEvent.click(toggle);
  const reopened = await page.findByRole('dialog');
  const selection = within(reopened).getAllByRole('link')[1];
  document.addEventListener('click', e => e.preventDefault(), { once: true });
  fireEvent.click(selection);
  await waitFor(() => expect(page.queryByRole('dialog')).toBeNull());
});

it('counts one message per original, ignoring code samples, the current prompt, and future references', async () => {
  const { at } = await counters([row(1, 'user', 'First'), row(2, 'user', 'Second'), row(3, 'user', 'Latest'),
    row(4, 'assistant', '```md\n::message-reply{seq="1"}\n```\n\n::message-reply{seq="3"}\n\n::message-reply{seq="2"}\n\nYes\n\n::message-reply{seq="2"}\n\nAlso yes'),
    row(5, 'user', '@Reply to #6 · You: «Invalid» Not a reply'), row(6, 'user', 'Future')]);
  expect((await at(2).findByRole('link', { name: '1 reply' })).getAttribute('href')).toBe('/threads/thr_example#msg=4');
  for (const seq of [1, 3, 4, 5, 6]) expect(at(seq).queryByText(/repl/i)).toBeNull();
});

it('still finds a reply past the outline cutoff if another candidate was removed', async () => {
  const { at } = await counters([row(1, 'user', 'First'), row(2, 'user', 'Second'),
    row(3, 'user', '@Reply to #2 · You: «Second» Deleted during loading'),
    row(4, 'assistant', `${'Intro. '.repeat(40)}\n\n::message-reply{seq="1"}\n\nAn older detail.`)], 3);
  expect((await at(1).findByRole('link', { name: '1 reply' })).getAttribute('href')).toBe('/threads/thr_example#msg=4');
  expect(at(2).queryByRole('link')).toBeNull();
});

it('includes distant replies even when the next quote is outside both the history window and the preview', async () => {
  const { at } = await counters([
    row(1, 'user', 'First'), row(2, 'user', '@Reply to #1 · You: «First» A follow-up'),
    ...Array.from({ length: 42 }, (_, i) => row(3 + i, 'user', 'Another question')),
    row(45, 'assistant', `${'Intro. '.repeat(500)}\n\n::message-reply{seq="1"}\n\nAnother answer.`),
  ]);
  expect((await at(1).findByRole('button', { name: '2 replies' })).getAttribute('aria-expanded')).toBe('false');
});

it('after BB reveals a long answer, scrolls to and highlights only the section for the chosen original', async () => {
  const { slot, at } = await counters();
  const link = await at(3).findByRole('link', { name: '1 reply' });
  const quotes = await renderAssistant(['12', '3']);
  const answer = slot.container.querySelector<HTMLElement>('[data-timeline-row-id="message-24"]')!;
  answer.append(quotes.container);
  const [first, second] = Array.from(quotes.container.querySelectorAll<HTMLElement>('[data-reply-sent]'));
  first.scrollIntoView = vi.fn();
  second.scrollIntoView = vi.fn();
  document.addEventListener('click', event => event.preventDefault(), { once: true });
  fireEvent.click(link);
  answer.classList.add('bb-search-flash');
  await waitFor(() => expect(second.scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'smooth' })));
  expect(first.scrollIntoView).not.toHaveBeenCalled();
  expect(second.hasAttribute('data-reply-highlight')).toBe(true);
  expect(first.hasAttribute('data-reply-highlight')).toBe(false);
  expect(within(second).getByRole('link').getAttribute('href')).toBe('/threads/thr_example#msg=3');

  // Jump to another section of the same answer before the first flash fades.
  document.addEventListener('click', event => event.preventDefault(), { once: true });
  fireEvent.click(at(12).getByRole('link', { name: '1 reply' }));
  answer.classList.remove('bb-search-flash');
  answer.classList.add('bb-search-flash');
  await waitFor(() => expect(first.hasAttribute('data-reply-highlight')).toBe(true));
  expect(second.hasAttribute('data-reply-highlight')).toBe(false);
});

async function startReplyDrag() {
  const app = await loadPluginApp(definition, { pluginId });
  const Actions = app.messageMetadata.find(s => s.placement === 'actionRow')!.component;
  const message = conversation(historyRows[1]);
  const source = renderSlot({ component: () => createElement('div', { 'data-timeline-row-id': message.id },
    createElement('div', { 'data-message-action-metadata': '' }, createElement(Actions, { message })),
    createElement('div', {}, createElement('button', { 'aria-label': 'Reply' }))) }, {}, {
    pluginId, conversationOutlines: { [threadId]: { assistant: [historyRows[1]] } },
  });
  const button = within(source.container).getByRole('button');
  const dataTransfer = { setData: vi.fn(), types: [] as string[] };
  dataTransfer.setData.mockImplementation((type: string) => dataTransfer.types.push(type));
  expect(button.draggable).toBe(true);
  fireEvent.dragStart(button, { dataTransfer });
  return (target: HTMLElement, type = 'drop') => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 135, clientY: 48 });
    return fireEvent(target, Object.assign(event, { dataTransfer }));
  };
}

it.each(['text', 'blank padding'])('drops an inline quote on %s without replacing the old selection', async area => {
  const { editor, composer, slot, reply } = await openComposer({ ...draft, text: '', mentions: [] });
  const select = vi.fn(() => true);
  const posAtCoords = vi.fn(() => area === 'text' ? { pos: 1 } : null);
  const scroll = editor.closest('form')!;
  scroll.setAttribute('data-promptbox-editor-scroll', '');
  Object.assign(editor, { editor: { state: { doc: { content: { size: 2 } } }, view: { posAtCoords }, commands: { setTextSelection: select } } });
  const drop = await startReplyDrag();
  drop(area === 'text' ? editor : scroll);
  expect(posAtCoords).toHaveBeenCalledWith({ left: 135, top: 48 });
  expect(select).toHaveBeenCalledWith(1);
  expect(composer.draft.mentions[0]).toMatchObject({ kind: 'plugin', id: 'inline:thr_example#msg=7', from: 0 });
  expect(composer.draft.mentions[0]).toMatchObject({ icon: 'ArrowTurnBackward', label: 'Start with 10% of traffic.' });
  expect(composer.text).not.toContain('**');
  expect(slot.container.querySelector('[data-reply-draft]')).toBeNull();
  const dropped = composer.draft;
  await reply();
  fireEvent.keyDown(editor, { key: 'Escape' });
  expect(composer.draft).toEqual(dropped);
});

it.each(['text', 'blank padding'])('inserts into the sent-message edit at %s, not the main draft', async area => {
  const { editor, composer } = await openComposer();
  // BB portals this shell into the timeline, without composer banner slots.
  const host = document.createElement('div');
  host.setAttribute('data-sent-message-inline-editor-host', '');
  host.innerHTML = '<div data-promptbox-shell><div data-promptbox-editor-scroll><div contenteditable="true">Left Right</div></div></div>';
  editor.closest('[data-thread-window]')!.prepend(host);
  const edit = host.querySelector<HTMLElement>('[contenteditable]')!;
  const insertContentAt = vi.fn(() => true);
  const focus = vi.fn();
  Object.assign(edit, { editor: {
    state: { doc: { content: { size: 12 } } },
    view: { posAtCoords: () => area === 'text' ? { pos: 6 } : null, coordsAtPos: () => ({ left: 135, top: 48, bottom: 68 }), focus },
    commands: { insertContentAt },
  } });
  const drop = await startReplyDrag();
  const target = area === 'text' ? edit : edit.parentElement!;
  expect(drop(target, 'dragover')).toBe(false);
  expect(insertContentAt).not.toHaveBeenCalled();
  drop(target);
  expect(insertContentAt).toHaveBeenCalledExactlyOnceWith(area === 'text' ? 6 : 11, {
    type: 'mention', attrs: {
      serializedText: '@Start with 10% of traffic.',
      mention: { kind: 'plugin', pluginId, provider: 'reply', icon: 'ArrowTurnBackward', id: 'inline:thr_example#msg=7', label: 'Start with 10% of traffic.' },
    },
  });
  expect(focus).toHaveBeenCalledOnce();
  expect(composer.draft).toEqual(draft);
});

it('counts inline targets beyond the outline but ignores unlinked text', async () => {
  const text = 'x'.repeat(250) + ' @Excerpt';
  const { at } = await counters([...historyRows.slice(0, 2), row(14, 'user', text)], undefined, [
    { start: 251, end: text.length, resource: { kind: 'plugin', pluginId, itemId: 'reply:inline:thr_example#msg=7', label: 'Excerpt' } },
  ]);
  expect((await at(7).findByRole('link')).getAttribute('href')).toBe('/threads/thr_example#msg=14');
  expect(at(3).queryByRole('link')).toBeNull();
});

it('offers inline replies on user and assistant messages, replacing the target without stacking', async () => {
  const { slot, reply, composer } = await openComposer();
  expect(slot.queryByRole('link')).toBeNull();
  await reply();
  expect(slot.inspection.composer.focusCount).toBe(1);
  expect(slot.getByRole('link', { name: 'First option: keep the default' }).getAttribute('href'))
    .toBe('/threads/thr_example#msg=42');
  await reply({ ...original, role: 'user', id: 'msg_2', experimental_messageSeq: 64, text: 'Second option' });
  expect(slot.queryByText(/First option/)).toBeNull();
  expect(slot.getByRole('link', { name: 'Second option' }).getAttribute('href')).toBe('/threads/thr_example#msg=64');
  expect(composer.draft.attachments).toEqual(draft.attachments);
  const path = composer.draft.mentions.find(m => m.kind === 'path')!;
  expect(composer.text.slice(path.from, path.to)).toBe('@readme');
  fireEvent.click(slot.getByRole('button', { name: 'Cancel reply' }));
  expect(slot.queryByRole('link')).toBeNull();
  expect(composer.draft).toEqual(draft);
});

it.each(['Backspace', 'Delete'])('keeps the reply through the last edit, then cancels on a fresh %s', async key => {
  const { editor, slot, composer, reply } = await openComposer({ text: 'x', mentions: [], attachments: [] });
  await reply();
  const prefix = composer.text.slice(0, -1);
  expect(fireEvent.keyDown(editor, { key })).toBe(true);
  await slot.behavior.setComposerText(prefix);
  fireEvent.keyDown(editor, { key, repeat: true });
  expect(slot.getByRole('link').getAttribute('href')).toBe('/threads/thr_example#msg=42');
  expect(composer.text).toBe(prefix);
  expect(fireEvent.keyDown(editor, { key })).toBe(false);
  expect(slot.queryByRole('link')).toBeNull();
  expect(composer.text).toBe('');
  expect(composer.draft.mentions).toEqual([]);
  expect(fireEvent.keyDown(editor, { key })).toBe(true);
});

it('keeps the reply when an editor deletes the entire selection including the hidden mention', async () => {
  const { editor, composer, reply, slot } = await openComposer();
  await reply();
  const reference = composer.draft.mentions[0];
  fireEvent.keyDown(editor, { key: 'Backspace' });
  await slot.behavior.setComposerText('');
  expect(composer.draft).toEqual({ text: `@${reference.label}\n`, mentions: [reference], attachments: draft.attachments });
  act(() => composer.insert('Rewritten', { at: 'end' }));
  await act(async () => composer.submit());
  expect(slot.queryByRole('link')).toBeNull();
  expect(composer.text).toBe('');
});

it('keeps the reply and remaining text if a selection also covered the hidden mention', async () => {
  const { editor, composer, reply, slot } = await openComposer({ text: 'Red fox', mentions: [], attachments: [] });
  await reply();
  fireEvent.keyDown(editor, { key: 'Delete' });
  await slot.behavior.setComposerText('fox');
  expect(slot.getByRole('link').getAttribute('href')).toBe('/threads/thr_example#msg=42');
  fireEvent.keyDown(editor, { key: 'Escape' });
  expect(composer.text).toBe('fox');
});

it('handles a software keyboard deleting in an empty reply without a keydown', async () => {
  const { editor, composer, reply } = await openComposer({ text: '', mentions: [], attachments: [] });
  await reply();
  const erase = new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'deleteContentBackward' });
  expect(fireEvent(editor, erase)).toBe(false);
  expect(composer.draft).toEqual({ text: '', mentions: [], attachments: [] });
});

it('Escape preserves text typed before the hidden line break in Chromium', async () => {
  const { editor, composer, reply, slot } = await openComposer({ text: '', mentions: [], attachments: [] });
  await reply();
  await slot.behavior.setComposerText(composer.text.slice(0, -1) + ' ok\n');
  fireEvent.keyDown(editor, { key: 'Escape' });
  expect(composer.text).toBe('ok');
});

it('does not restore a quote on submit after a deletion that changed nothing', async () => {
  const { editor, composer, reply } = await openComposer();
  await reply();
  fireEvent.keyDown(editor, { key: 'Delete' });
  fireEvent.keyUp(editor, { key: 'Delete' });
  await act(async () => composer.submit());
  expect(composer.text).toBe('');
});

it('Escape cancels just this reply, after suggestions and IME, without losing the latest draft', async () => {
  const { editor, slot, reply, composer } = await openComposer();
  const other = await openComposer();
  await other.reply();
  await reply();
  act(() => composer.insert('!', { at: 'end' }));
  const menu = document.createElement('div');
  menu.setAttribute('data-promptbox-typeahead-menu', '');
  editor.closest('form')!.append(menu);
  expect(fireEvent.keyDown(editor, { key: 'Escape' })).toBe(true);
  menu.remove();
  expect(fireEvent.keyDown(editor, { key: 'Escape', isComposing: true })).toBe(true);
  expect(fireEvent.keyDown(editor, { key: 'Escape' })).toBe(false);
  expect(slot.container.querySelector('a')).toBeNull();
  expect(composer.draft).toEqual({ ...draft, text: draft.text + '!' });
  expect(other.slot.container.querySelector('a')?.hash).toBe('#msg=42');
  expect(fireEvent.keyDown(editor, { key: 'Escape' })).toBe(true);
});

it('keeps the target on the sent message itself, through queueing and remount, not on the next draft', async () => {
  const { composer, slot, reply } = await openComposer({ text: '', mentions: [], attachments: [] });
  await reply();
  act(() => composer.insert('I agree', { at: 'end' }));
  const sent = composer.draft;
  await act(async () => composer.submit({ experimental_mode: 'queue-if-active' }));
  expect(slot.queryByRole('link')).toBeNull();
  expect(composer.text).toBe('');
  slot.lifecycle.unmount();

  // BB displays the persisted plugin mention's label even with the plugin disabled.
  const pill = sent.mentions[0];
  expect(pill).toMatchObject({ kind: 'plugin', pluginId });
  expect(pill.label).toMatch(/Reply to #42 · Assistant.*First option: keep the default/);
  expect(sent.text.slice(pill.to)).toBe('\nI agree');
  const history = await renderHistory(sent.text);
  expect(history.getByRole('link', { name: 'First option: keep the default' }).getAttribute('href'))
    .toBe('/threads/thr_example#msg=42');
  expect(history.inspection.sdkCalls).toEqual([]);
  history.lifecycle.unmount();
  expect((await openComposer(sent)).slot.getByRole('link').getAttribute('href')).toBe('/threads/thr_example#msg=42');
});

it('keeps a clipped Markdown quote readable and linked to the original in both places', async () => {
  const { reply, composer, slot } = await openComposer();
  const text = 'Use **the weekly schedule** to keep a copy of the project and its settings on a separate drive. [Backup instructions for the team](https://example.org)';
  await reply({ ...original, text });
  const preview = composer.text;
  const name = /^Use .*Backup instructions.*…$/;
  const link = slot.getByRole('link', { name });
  expect(link.getAttribute('href')).toBe('/threads/thr_example#msg=42');
  expect(slot.queryByText(/\[Backup/)).toBeNull();
  slot.lifecycle.unmount();
  const history = await renderHistory(preview);
  expect(history.getByRole('link', { name }).getAttribute('href')).toBe('/threads/thr_example#msg=42');
  expect(history.queryByText(/\[Backup/)).toBeNull();
});

it('shows the number and author on existing replies only when enabled', async () => {
  // A persisted pre-release mention must still link back without rewriting the user's quote.
  const text = '@Ответ на #42 · Вы: «First option»\nAgreed';
  const compact = await renderHistory(text, 'sent', { showReplyDetails: false });
  expect(compact.getByRole('link', { name: 'First option' }).getAttribute('href')).toBe('/threads/thr_example#msg=42');
  compact.lifecycle.unmount();
  const detailed = await renderHistory(text, 'sent', { showReplyDetails: true });
  const link = detailed.getByRole('link', { name: 'Reply to #42 · You First option' });
  expect(link.getAttribute('href')).toBe('/threads/thr_example#msg=42');
});

it('supplies the exact source reference to the agent without copying the whole prompt or attachments', async () => {
  const { composer, reply } = await openComposer();
  await reply({ ...original, text: 'A'.repeat(5000) });
  const pill = composer.draft.mentions[0];
  if (pill.kind !== 'plugin') throw new Error('Missing reply');
  expect(pill.label.length).toBeLessThan(180);
  const { bb, harness } = createFakePluginHost({ pluginId });
  try {
    await activate(bb);
    const provider = harness.inspection.registrations.mentionProviders.find(p => p.id === pill.provider)!;
    const { context } = await provider.resolve(pill.id);
    expect(context).toContain('@thread:thr_example#msg=42');
    expect(context).not.toContain('A'.repeat(5000));
    expect((await provider.resolve(`inline:${pill.id}`)).context).toContain('@thread:thr_example#msg=42');
    await expect(async () => provider.resolve('invalid#msg=-1\nmore text')).rejects.toThrow();
  } finally {
    await harness.lifecycle.dispose();
  }
});

it('supports attachment-only originals and keeps the reply local to the matching composer', async () => {
  const { action, slot, reply, composer } = await openComposer();
  expect(action(original, null)).toBeNull();
  expect(action({ ...original, threadId: 'thr_elsewhere' })).toBeNull();
  await reply({ ...original, role: 'user', text: '', experimental_attachments: [
    { type: 'localFile', path: 'hidden/path/report.csv', name: 'report.csv' },
  ] });
  expect(slot.getByRole('link', { name: 'report.csv' }).getAttribute('href')).toBe('/threads/thr_example#msg=42');
  expect(composer.draft.attachments).toEqual(draft.attachments);
  expect(composer.text).not.toContain('hidden/path');
  act(() => composer.replace(draft));
  expect(slot.queryByRole('link')).toBeNull();
});

it('quotes the actual answer, not the previous reply header, when replying to a reply', async () => {
  const { reply, composer, slot } = await openComposer();
  await reply();
  await reply({ ...original, role: 'user', text: composer.text, experimental_messageSeq: 63 });
  const link = slot.getByRole('link', { name: 'Yes @readme' });
  expect(link.getAttribute('href')).toBe('/threads/thr_example#msg=63');
});

it('allows dragging a settled reply into a queued edit in the same thread only', async () => {
  const { action, slot, editor, composer } = await openComposer({ ...draft, text: '', mentions: [] });
  await slot.behavior.setComposerScope({ kind: 'queued-message', threadId, queuedMessageId: 'q1', projectId: 'p', environmentId: null });
  expect(action({ ...original, experimental_settled: false })?.disabled).toBe(true);
  expect(action({ ...original, threadId: 'thr_elsewhere' })).toBeNull();
  expect(action()?.label).toBe('Reply');
  Object.assign(editor, { editor: { view: { posAtCoords: () => ({ pos: 1 }) }, commands: { setTextSelection: () => true } } });
  const drop = await startReplyDrag();
  drop(editor);
  expect(composer.draft.mentions[0]).toMatchObject({ kind: 'plugin', id: 'inline:thr_example#msg=7' });
  expect(composer.draft.attachments).toEqual(draft.attachments);
});

it('targets the invoking pane even with another composer open for the same thread', async () => {
  const left = await openComposer();
  const right = await openComposer();
  await left.reply();
  expect(left.slot.inspection.composer.focusCount).toBe(1);
  expect(right.slot.inspection.composer.focusCount).toBe(0);
  expect(right.composer.draft).toEqual(draft);
  expect(right.slot.container.querySelector('a')).toBeNull();
});

it('keeps a remote image private when previewing an image-only message', async () => {
  const { slot, reply, composer } = await openComposer();
  await reply({ ...original, text: '', experimental_imageUrls: ['https://example.org/private.png'] });
  expect(slot.getByRole('link', { name: 'Image' }).getAttribute('href')).toBe('/threads/thr_example#msg=42');
  expect(composer.text).not.toContain('private.png');
});

it('preserves the target after a failed send and cancels without losing subsequent edits', async () => {
  const { reply, composer, slot } = await openComposer(draft, 'Upload failed');
  await reply();
  act(() => composer.insert('!', { at: 'end' }));
  await expect(composer.submit()).rejects.toThrow('Upload failed');
  fireEvent.click(slot.getByRole('button', { name: 'Cancel reply' }));
  expect(composer.draft).toEqual({ ...draft, text: draft.text + '!' });
});

it('never attaches a nearby reply to a plain message with identical body text', async () => {
  const { reply, composer, slot } = await openComposer();
  await reply();
  const preview = composer.text;
  slot.lifecycle.unmount();
  const history = await renderHistory(preview, 'plain');
  expect(history.queryByRole('link')).toBeNull();
});

it('blocks only a reply without a body, not a file reply or a regular message', async () => {
  const { composer, reply } = await openComposer({ text: '', mentions: [], attachments: [] });
  await reply();
  const pill = composer.draft.mentions[0];
  if (pill.kind !== 'plugin') throw new Error('Missing reply');
  const blocks = [{ type: 'text' as const, text: composer.text.trim(), mentions: [{
    start: 0, end: pill.to,
    resource: { kind: 'plugin' as const, pluginId, itemId: `${pill.provider}:${pill.id}`, label: pill.label },
  }] }];
  const { bb, harness } = createFakePluginHost({ pluginId });
  try {
    await activate(bb);
    const dispatch = harness.inspection.registrations.hooks['message.dispatch']!;
    const ctx = makeMessageDispatchHookContext({ initiator: 'user', input: { text: blocks[0].text, blocks } });
    const empty = { action: 'reject', message: 'Write a reply or attach a file.' };
    const hidden = { type: 'text' as const, visibility: 'agent-only' as const, text: 'Context', mentions: [] };
    const withFile = [...blocks, ...draft.attachments];
    const retry = withFile.map(block => ({ ...block, visibility: 'agent-only' as const }));
    expect(await dispatch(ctx)).toEqual(empty);
    expect(await dispatch({ ...ctx, input: { ...ctx.input, blocks: [hidden, ...blocks] } })).toEqual(empty);
    expect(await dispatch({ ...ctx, input: { ...ctx.input, blocks: withFile } })).toEqual({ action: 'proceed' });
    expect(await dispatch({ ...ctx, input: { ...ctx.input, blocks: retry } })).toEqual({ action: 'proceed' });
    const plain = { type: 'text' as const, text: 'Message', mentions: [] };
    expect(await dispatch({ ...ctx, input: { text: plain.text, blocks: [plain] } })).toEqual({ action: 'proceed' });
  } finally {
    await harness.lifecycle.dispose();
  }
});

it('does not fabricate a link from a malformed reference or leak the reply body into a quote', async () => {
  const invalid = await renderHistory('@Reply to #9007199254740992 · You: «No»');
  expect(invalid.queryByRole('link')).toBeNull();
  invalid.lifecycle.unmount();
  const { reply, composer, slot } = await openComposer();
  await reply({ ...original, text: 'Compare «A» and «B»?\nAnother paragraph.' });
  const preview = composer.text;
  slot.lifecycle.unmount();
  const history = await renderHistory(preview);
  expect(history.getByRole('link', { name: /^Compare .*Another paragraph\.$/ }).getAttribute('href')).toBe('/threads/thr_example#msg=42');
});

it('keeps the target when the line break is deleted and text follows the mention immediately', async () => {
  const { reply, composer, slot } = await openComposer({ text: '', mentions: [], attachments: [] });
  await reply();
  const pill = composer.draft.mentions[0];
  const text = composer.text.slice(0, pill.to) + '!';
  await slot.behavior.setComposerText(text);
  expect(slot.getByRole('link').getAttribute('href')).toBe('/threads/thr_example#msg=42');
  fireEvent.click(slot.getByRole('button', { name: 'Cancel reply' }));
  expect(composer.text).toBe('!');
  slot.lifecycle.unmount();
  const history = await renderHistory(text);
  expect(history.getByRole('link', { name: 'First option: keep the default' }).getAttribute('href'))
    .toBe('/threads/thr_example#msg=42');
});

it('keeps the native quote as fallback while the outline has no matching row', async () => {
  const app = await loadPluginApp(definition, { pluginId });
  const history = renderSlot(app.messageMetadata[0], {
    message: { id: 'missing', threadId, messageSeq: 95, createdAt: 1, role: 'user', initiator: 'user', turnId: null },
  }, { pluginId });
  expect(history.container.querySelector('[data-reply-sent]')).toBeNull();
});

it('skips a reference pointing to the message itself or a later message', async () => {
  const { reply, composer, slot } = await openComposer();
  await reply({ ...original, experimental_messageSeq: 95 });
  const text = composer.text;
  slot.lifecycle.unmount();
  expect((await renderHistory(text)).queryByRole('link')).toBeNull();
});

it('can be installed independently of the bb checkout', () => {
  const scan = experimental_scanPublicSdkOnly(import.meta.dirname, {
    allow: [/^react$/, /^remend$/, /^@radix-ui\/react-popover$/, /^@testing-library\/react$/, /^vitest\/config$/],
  });
  expect(scan.violations).toEqual([]);
  expect(scan.privateDependencies).toEqual([]);
});
