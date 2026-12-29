import { useMemo } from 'react';
import Markdown, { type Components } from 'react-markdown';
import { articlePlugins, articleRemarks } from '../../../shared/article-markdown';
import { prepareArticle } from '../../../shared/article-text';
import { articleMarkdown } from '../../../shared/api/pictures';
import { Photo } from './Media';
import type { Copy, Writer } from './drafts';

// Never load an embed, third-party image or active link while editing private material.
const embedded=()=> <span className="embed">外部内容仅在原文加载</span>;
export default function Reader({copy,writer}:{copy:Copy;writer:Writer}){
  const {draft,kind}=copy;
  const body=useMemo(()=>kind==='post'?prepareArticle(articleMarkdown(draft)):'',[kind,draft]);
  const elements=useMemo<Components>(()=>({
    img({node,src,alt}){
      const grid=node?.properties;
      const url=String(grid?.dataGridSrc ?? src ?? '');
      return <Photo writer={writer} url={url} alt={String(grid?.dataGridAlt ?? alt ?? '')}/>;
    },
    div({node,children,className}){
      const tags=node?.properties??{};
      if(tags.dataImageGrid!==undefined) return <div className="gallery">{children}</div>;
      if(['dataMusicPlayer','dataMomentEmbed','dataGithubRepoCard','dataXPostEmbed'].some(k=>tags[k]!==undefined)) return embedded();
      return <div className={className}>{children}</div>;
    },
    a({href,children,id}){
      if (href?.startsWith('#')) {
        const fragment=href.slice(1);
        const footnote=/(?:^|-)fn(ref)?-(.+)$/.exec(fragment);
        return <a href={href} id={id} className={footnote?'footnote':undefined}
          aria-label={footnote?(footnote[1]?'返回正文 ':'查看脚注 ')+footnote[2]:undefined}
          onClick={e=>{
            e.preventDefault();
            const target=document.getElementById(fragment);
            if(!target || !e.currentTarget.closest('article')?.contains(target))return;
            if(target.tabIndex<0)target.tabIndex=-1;
            target.focus({preventScroll:true});
            target.scrollIntoView({block:'center'});
          }}>{children}</a>;
      }
      return <span className="muted-link" title={href}>{children}</span>;
    },
    iframe:embedded,video:embedded,audio:embedded,source:()=>null,
  }),[writer]);
  const cover=draft.images.find(i=>i.cover);
  return <article className="reading">
    {kind==='post'?<>
      <h1>{draft.title||'未命名文章'}</h1>
      {cover && <Photo url={cover.url} alt={cover.alt} writer={writer}/>}
      <Markdown remarkPlugins={articleRemarks} rehypePlugins={articlePlugins} components={elements}>{body}</Markdown>
      {draft.tags.length>0 && <p className="muted">{draft.tags.map(tag=>'#'+tag).join('　')}</p>}
    </>:<>
      <p className="preserve">{draft.content}</p>
      <div className="gallery">
        {draft.images.map((photo,i)=><Photo key={i} writer={writer} url={photo.url} alt={photo.alt}/>)}
      </div>
    </>}
  </article>;
}
