// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, fireEvent, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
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

afterEach(cleanup);

async function openComposer(initial = draft, submittingBlockedReason?: string) {
  const app = await loadPluginApp(definition, { pluginId });
  const Banner = app.composerCustomizations.flatMap(c => c.banners ?? [])[0]?.component;
  const registration = app.messageActions.find(a => a.experimental_placement !== 'menu');
  let composer!: PluginComposerApi;
  let data: unknown;
  const slot = renderSlot({ component() {
    composer = useComposer();
    data = registration?.experimental_useData?.({ threadId });
    return createElement('div', { 'data-promptbox-shell': '' },
      Banner && createElement(Banner),
      createElement('div', { 'data-composer-box': '' },
        createElement('form', { 'data-promptbox': '' },
          createElement('div', { 'data-promptbox-editor-content': '' },
            createElement('div', { contentEditable: true, role: 'textbox' })))));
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

it('does not enable unstable message links or touch a queued message editor', async () => {
  const { action, slot } = await openComposer();
  expect(action({ ...original, experimental_settled: false })?.disabled).toBe(true);
  await slot.behavior.setComposerScope({ kind: 'queued-message', threadId, queuedMessageId: 'q1', projectId: 'p', environmentId: null });
  expect(action()).toBeNull();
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
    allow: [/^react$/, /^remend$/, /^@testing-library\/react$/, /^vitest\/config$/],
  });
  expect(scan.violations).toEqual([]);
  expect(scan.privateDependencies).toEqual([]);
});
