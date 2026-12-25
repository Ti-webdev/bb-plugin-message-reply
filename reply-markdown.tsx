import { Markdown } from '@get-bb/plugin-sdk/app';
import remend from 'remend';

export function ReplyMarkdown({ text }: { text: string }) {
  // The stored excerpt can end inside emphasis, code or a link. Only repair the display copy.
  const preview = text.endsWith('…') ? remend(text, { linkMode: 'text-only' }) : text;
  return <Markdown className="reply-markdown inline text-xs leading-4 text-inherit"
                   content={preview.replaceAll('![', '[').replaceAll('<', '&lt;')} />;
}
