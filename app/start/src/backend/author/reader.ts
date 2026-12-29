import type { Root, RootContent } from 'hast';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import type { AuthorDraft, DocumentKind, ReaderBlock, ReaderSpan } from '../../../../shared/api/author';
import { articleMarkdown, pictureId } from '../../../../shared/api/pictures';
import { articlePlugins, articleRemarks } from '../../../../shared/article-markdown';
import { prepareArticle } from '../../../../shared/article-text';
import { reject } from './domain';

// Same processing order as the web reader. Only the final, sanitized tree is
// translated. No client receives HTML, web actions, styles or external targets.
const reader=unified().use(remarkParse).use(articleRemarks)
  .use(remarkRehype,{allowDangerousHtml:true}).use(articlePlugins);
const marks:Record<string,number>={strong:1,b:1,em:2,i:2,code:4,del:8,s:8,mark:16,a:32};
const embeds=['dataMusicPlayer','dataMomentEmbed','dataGithubRepoCard','dataXPostEmbed'];
const blocks=new Set(['p','pre','div','figure','figcaption','section','blockquote','ul','ol','li','table','tr']);
const tooComplex=():never=>reject(422,'PREVIEW_COMPLEX','文稿排版过于复杂，请改用网页预览');
type Context={kind:ReaderBlock['kind'];flags:number;level?:number;anchor?:string;target?:string;ref?:string};

function imageBlock(src:string,alt:string):ReaderBlock{
  if(pictureId(src) || /^\/uploads\/[a-zA-Z\d/_.%-]+$/.test(src) && !/(?:\\|\.\.|%2e|%2f|%5c)/i.test(src)){
    return {kind:'image',url:src,alt,spans:[]};
  }
  return {kind:'embed',spans:[],alt};
}

function toBlocks(tree:Root){
  const out:ReaderBlock[]=[];
  let spans:ReaderSpan[]=[];
  let parent:Context={kind:'text',flags:0};
  let count=0;
  const push=(block:ReaderBlock)=>{
    if(out.length>=12_000)tooComplex();
    out.push(block);
  };
  function flush(){
    if(spans.length && spans.some(s=>s.text.trim() || s.anchor)){
      const {kind,level,anchor}=parent;
      push({kind,spans,...(level?{level}:{}),...(anchor?{anchor}:{})});
      // One anchor per paragraph even if an inline image splits it.
      parent.anchor=undefined;
    }
    spans=[];
  }
  const append=(ctx:Context,text:string)=>{
    if(!text || (!spans.length && !text.trim() && ctx.kind!=='code'))return;
    if(!spans.length)parent=ctx;
    const span:ReaderSpan={text,marks:ctx.flags};
    if(ctx.target)span.target=ctx.target;
    if(ctx.ref)span.anchor=ctx.ref;
    spans.push(span);
  };
  function visit(node:RootContent,ctx:Context,depth:number){
    if(++count>60_000 || depth>96)tooComplex();
    if(node.type==='text'){
      if(ctx.kind==='row' && !node.value.trim())return;
      append(ctx,node.value);
      return;
    }
    if(node.type!=='element')return;
    const tag=node.tagName;
    const p=node.properties;
    if(tag==='h2' && p.id==='user-content-footnote-label'){
      flush();
      push({kind:'heading',level:2,spans:[{text:'脚注',marks:0}]});
      return;
    }
    if(tag==='img'){
      flush();
      push(imageBlock(String(p.dataGridSrc ?? p.src ?? ''),String(p.dataGridAlt ?? p.alt ?? '')));
      return;
    }
    if(['iframe','video'].includes(tag) || embeds.some(k=>p[k]!==undefined)){
      flush();
      push({kind:'embed',spans:[]});
      return;
    }
    if(tag==='hr'){flush();push({kind:'line',spans:[]});return;}
    if(tag==='br'){append(ctx,'\n');return;}
    if(tag==='input'){append(ctx,p.checked?'[x] ':'[ ] ');return;}
    const heading=/^h[1-6]$/.test(tag);
    const boundary=blocks.has(tag) || heading;
    if(boundary)flush();
    const next:Context={...ctx,flags:ctx.flags | (marks[tag]??0)};
    const ref=typeof p.id==='string' && p.id.length<=256 ? p.id : undefined;
    if(ref && boundary)next.anchor=ref;
    if(heading){next.kind='heading';next.level=Number(tag.slice(1));}
    else if(tag==='pre')next.kind='code';
    else if(tag==='blockquote')next.kind='quote';
    else if(tag==='li')next.kind='list';
    else if(tag==='tr')next.kind='row';
    else if(tag==='th' || tag==='td'){
      if(spans.length)append(ctx,'  ·  ');
      if(tag==='th')next.flags|=1;
    }else if(tag==='a'){
      if(ref)next.ref=ref;
      if(typeof p.href==='string' && p.href.startsWith('#') && p.href.length<=257)next.target=p.href.slice(1);
    }
    for(const child of node.children)visit(child, next, depth+1);
    if(boundary)flush();
  }
  for(const child of tree.children)visit(child,{kind:'text',flags:0},0);
  flush();
  return out;
}

export function readerBlocks(kind:DocumentKind,draft:AuthorDraft):ReaderBlock[]{
  if(kind==='moment'){
    return [{kind:'text',spans:[{text:draft.content,marks:0}]},...draft.images.map(p=>imageBlock(p.url,p.alt))];
  }
  const source=prepareArticle(articleMarkdown(draft));
  try{
    const root=reader.runSync(reader.parse(source));
    return toBlocks(root as Root);
  }catch{
    return tooComplex();
  }
}
