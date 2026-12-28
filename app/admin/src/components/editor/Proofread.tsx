import { useEffect, useMemo, useRef, useState } from 'react';
import { AlignLeft, Code, Expand, ListTree, Loader2, Search, Shrink, Smile, Sparkles, Undo2, UserRound, WandSparkles } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { Button, Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/shadcn';
import { applyReview, editorSelection, type ReviewError, type ReviewSource } from '../../../../shared/review';
import type { ReviewText } from './useReviewText';

const reason: Record<ReviewError, string> = {
  range: '选区无效，请重新选择。',
  empty: '请先输入或选中正文。',
  too_long: '选区过长。请在编辑器里选中一段不超过 3,000 个字符的正文。',
  split: '选区切开了一个字符，请重新选择。',
  stale: '原稿已变化，不能直接应用这条建议。',
  protected: '只有单段普通文字能直接替换。选段跨越格式标记或建议改变了受保护内容，请复制后手动核对。',
  unchanged: '建议与原文一致，无须修改。',
};

function stripEmoji(s: string) {
  return s.replace(/(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier})(?:\uFE0F|\u200D)?/gu, '');
}

export function Proofread({ editor }: { editor: ReviewText }) {
  const { t } = useI18n();
  const [source, select] = useState<ReviewSource | null>(null);
  const [result, setResult] = useState('');
  const [busy, setBusy] = useState('');
  const cancel = useRef<AbortController | null>(null);
  useEffect(() => () => cancel.current?.abort(), []);
  const choices = [
    { key: 'polish', label: t('admin.postEditor.aiAction.polish', '润色优化'), icon: WandSparkles, prompt: 'Proofread and lightly polish this Markdown article. Preserve facts, meaning, tone, language, code blocks, links, images, front matter, technical terms, and version numbers. Fix only clear grammar, spelling, punctuation, spacing, and structure issues. Do not add or remove information. Output only the complete Markdown:' },
    { key: 'formal', label: t('admin.postEditor.aiAction.formal', '正式风格'), icon: UserRound, prompt: 'Rewrite this article in a clear, professional tone. Preserve all facts, meaning, structure, links, images, code blocks, technical terms, and the original language. Do not invent information. Output only the complete Markdown:' },
    { key: 'casual', label: t('admin.postEditor.aiAction.casual', '轻松风格'), icon: Smile, prompt: 'Rewrite this article in a natural, friendly, conversational tone. Preserve all facts, meaning, structure, links, images, code blocks, technical terms, and the original language. Do not invent information. Output only the complete Markdown:' },
    { key: 'concise', label: t('admin.postEditor.aiAction.concise', '精简压缩'), icon: Shrink, prompt: 'Shorten this article while preserving its core facts, conclusions, necessary context, links, images, code blocks, and the original language. Remove repetition, not essential information. Output only the complete Markdown:' },
    { key: 'expand', label: t('admin.postEditor.aiAction.expand', '扩展丰富'), icon: Expand, prompt: 'Expand this article only where useful by clarifying existing ideas and adding practical detail without inventing facts. Preserve the original language and all existing links, images, code blocks, and technical terms. Output only the complete Markdown:' },
    { key: 'format', label: t('admin.postEditor.aiAction.format', '智能排版'), icon: AlignLeft, prompt: `Reformat this article for readability in Markdown without changing its meaning or removing information. Add a clear H2/H3 hierarchy only where the structure is implied, use lists for parallel items, tables for genuine comparisons, and blockquotes for existing quotations. Preserve front matter, links, images, code blocks, HTML, technical terms, and the original language. Output only the complete Markdown:` },
    { key: 'seo', label: t('admin.postEditor.aiAction.seo', 'SEO 优化'), icon: Search, prompt: 'Improve this article for SEO without inventing facts or changing its meaning. Clarify heading hierarchy, make key terms natural, improve the opening context, and suggest image alt text only when appropriate. Preserve the original language, links, images, code blocks, and technical terms. Output only the complete Markdown:' },
    { key: 'html2md', label: 'HTML→MD', icon: Code, prompt: 'Convert this HTML content to clean Markdown. Preserve every piece of content, heading hierarchy, links, images, tables, code blocks, and meaningful attributes. Remove presentation-only markup. Output only the Markdown:' },
    { key: 'toc', label: t('admin.postEditor.aiAction.toc', '生成目录'), icon: ListTree, prompt: 'Create a concise Markdown table of contents from the article headings, then return the complete article with a consistent heading hierarchy. Preserve all original content, links, images, code blocks, technical terms, and language. Output the TOC first and nothing else:' },
  ];
  function start() {
    const field = editor.area.current;
    const scope = editorSelection(editor.content, editor.revision, field?.selectionStart ?? 0, field?.selectionEnd ?? 0);
    if (!scope.ok) return toast.error(reason[scope.reason]);
    select(scope.value);
  }
  function close() {
    cancel.current?.abort();
    cancel.current = null;
    select(null);
    setResult('');
    setBusy('');
  }
  async function process(item: typeof choices[number]) {
    if (!source || cancel.current || editor.revision !== source.revision) return;
    const controller = new AbortController();
    cancel.current = controller;
    setBusy(item.label);
    setResult('');
    try {
      const response = await api.post<unknown, { data?: { content?: string } }>('/ai/format', {
        content: item.prompt + '\nPreserve the boundaries of this excerpt. 禁止 emoji。\n\n' + source.original,
      }, { signal: controller.signal });
      if (!controller.signal.aborted) {
        const output = response.data?.content;
        if (typeof output !== 'string' || !output.trim()) throw new Error('empty');
        setResult(stripEmoji(output));
      }
    } catch {
      if (!controller.signal.aborted) toast.error(t('admin.postEditor.toast.aiUnavailable', 'AI 服务不可用'));
    } finally {
      if (controller === cancel.current) {
        cancel.current = null;
        setBusy('');
      }
    }
  }
  const edit = useMemo(() => source && result ? applyReview(editor.content, editor.revision, source, result) : null,
    [source, result, editor.revision, editor.content]);
  const all = source?.original === editor.content;
  return <>
    <Button variant="outline" className="w-full gap-1.5 border-primary text-primary" onClick={start}>
      <Sparkles /> {t('admin.postEditor.aiProcessArticle', 'AI 处理文章')}
    </Button>
    {editor.canUndo && <Button variant="outline" className="w-full" onClick={editor.undo}><Undo2 /> 撤销上次采纳</Button>}
    {source && <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogContent finalFocus={editor.area} className="flex max-h-[90dvh] w-[min(36rem,94vw)] max-w-none flex-col gap-0 p-0">
        <DialogHeader className="shrink-0 border-b border-border px-4 py-3">
          <DialogTitle className="text-sm-plus">{all ? '校对全文' : '校对选中内容'} · {Array.from(source.original).length} 字符</DialogTitle>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto p-4">
          <p className="mb-2 text-xs text-muted-foreground">选择处理方式后，将以下原文与对应指令发送给站点配置的模型。应用只修改编辑器中的内容。</p>
          <pre className="mb-4 max-h-[24dvh] overflow-y-auto whitespace-pre-wrap break-words border border-border bg-muted p-3 font-sans text-sm">{source.original}</pre>
          {!result && !busy && <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {choices.map(item => <Button key={item.key} variant="outline" className="h-11 text-xs" onClick={() => void process(item)}
              disabled={editor.revision !== source.revision}><item.icon />{item.label}</Button>)}
          </div>}
          {busy && <p role="status" className="flex items-center gap-2 py-2 text-sm"><Loader2 className="size-4 motion-safe:animate-spin" /> 正在{busy}…</p>}
          {result && <>
            <h3 className="mb-2 text-sm font-medium">建议</h3>
            <pre className="whitespace-pre-wrap break-words font-sans text-sm">{result}</pre>
            {edit && !edit.ok && <p role="status" className="mt-3 text-xs text-muted-foreground">{reason[edit.reason]}</p>}
          </>}
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-border p-3">
          <Button variant="outline" onClick={close}>{busy ? '停止等待' : '保留原文'}</Button>
          {result && <>
            <Button variant="outline" onClick={async () => {
              try { await navigator.clipboard.writeText(result); toast.success('已复制建议'); }
              catch { toast.error('复制失败，请选中建议手动复制'); }
            }}>复制建议</Button>
            <Button disabled={!edit?.ok} onClick={() => {
              if (edit?.ok && editor.accept(edit.value)) close();
              else toast.error(reason.stale);
            }}>{all ? '应用到全文' : '只替换选区'}</Button>
          </>}
        </div>
      </DialogContent>
    </Dialog>}
  </>;
}
