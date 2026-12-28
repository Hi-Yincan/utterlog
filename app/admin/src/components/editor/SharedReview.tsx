import { useReducer, useRef } from 'react';
import { useAuthStore } from '@/lib/store';
import { AuthorClient, AuthorFailure, newKey } from '../../author/client';
import { ReviewTool } from '../../author/ReviewTool';
import type { AuthorDocument, AuthorDraft } from '../../../../shared/api/author';
import type { ReviewText } from './useReviewText';

const client = new AuthorClient(() => useAuthStore.getState().accessToken);
type Version = { documentId: string; revision: number };
export function useSharedDraft(postId?: number) {
  const [, redraw] = useReducer((n:number)=>n+1,0);
  const ref = useRef<{ id: number | undefined; link: Version | undefined; redraw: () => void }>({id:postId,link:undefined,redraw});
  if (ref.current.id !== postId) ref.current = {id:postId,link:undefined,redraw};
  return ref;
}
type Props = {
  editor: ReviewText;
  binding: ReturnType<typeof useSharedDraft>;
  title: string;
  categoryId: number | '';
  tagInput: string;
  coverUrl: string;
};

export function SharedReview({ editor,binding,title,categoryId,tagInput,coverUrl }: Props) {
  function remember(info: AuthorDocument) {
    binding.current.link = { documentId:info.documentId,revision:info.revision };
    binding.current.redraw();
  }
  async function persist(mode: 'sync' | 'load') {
    const {id:postId,link} = binding.current;
    const current: AuthorDraft = {
      title,content:editor.content,categoryIds:categoryId ? [categoryId] : [],
      tags:tagInput.split(/[,，]/).map(s=>s.trim()).filter(Boolean),
      images:coverUrl ? [{url:coverUrl,alt:'',cover:true}] : [],
    };
    let doc: AuthorDocument;
    if (link) {
      doc = await client.document(link.documentId);
    } else if (postId) {
      const opened = await client.save(newKey(),0,{edit:'open',kind:'post',sourceId:postId});
      doc = await client.document(opened.documentId!);
    } else {
      if (mode === 'load') throw new AuthorFailure(404,'NO_DRAFT','这份稿件还没有接续记录。');
      const saved = await client.save(newKey(),0,{edit:'save',kind:'post',draft:current});
      doc = await client.document(saved.documentId!);
      if (doc.revision !== saved.revision) throw new AuthorFailure(412,'CHANGED','工作副本已变化，请重新核对。');
      remember(doc);
      return doc;
    }
    if (doc.conflict || (doc.source?.id ?? undefined) !== postId || doc.kind !== 'post') {
      throw new AuthorFailure(412,'CHANGED','原文或发布状态已改变，请重新打开核对。');
    }
    if (doc.changed && link?.revision !== doc.revision && doc.draft.content !== current.content) {
      if (mode === 'load') return doc;
      throw new AuthorFailure(412,'CHANGED','另一台设备保存了不同内容。请在作者端核对工作副本，当前编辑器内容仍然保留。');
    }
    if (mode === 'sync' && doc.draft.content !== current.content) {
      const saved = await client.save(doc.documentId,doc.revision,{
        edit:'save',kind:'post',draft:{...doc.draft, content:current.content},
      });
      doc = await client.document(doc.documentId);
      if (doc.revision !== saved.revision) throw new AuthorFailure(412,'CHANGED','有新版，请先核对。');
    }
    remember(doc);
    return doc;
  }
  return <ReviewTool client={client} title={title} text={editor.content} area={editor.area} persist={persist}
    adopt={(next,previous)=>{
      if (editor.content !== previous) return;
      remember(next);
      editor.setContent(next.draft.content);
    }} />;
}
