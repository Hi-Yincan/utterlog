import type { Element, Root } from 'hast';
import type { Options } from 'react-markdown';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema, type Options as Schema } from 'rehype-sanitize';
import rehypeSlug from 'rehype-slug';
import remarkGfm from 'remark-gfm';

const defaults=defaultSchema.attributes ?? {};
const cardClass=/^(md-download-(btn|card|icon|info|title|desc)|fa-solid|fa-download)$/;
const schema:Schema={
  ...defaultSchema,
  tagNames:[...defaultSchema.tagNames??[],'mark','video','iframe','figure','figcaption'],
  attributes:{
    ...defaults,
    a:[...defaults.a??[],['className',cardClass]],
    i:[['className',cardClass]],
    span:[...defaults.span??[],'style'],
    img:[...defaults.img??[],'dataGridSrc','dataGridAlt','loading'],
    div:[['className',cardClass],'dataImageGrid','dataCount','dataCols','dataMusicPlayer','dataPlatform','dataId',
      'dataTitle','dataArtist','dataCover','dataUrl','dataMomentEmbed','dataGithubRepoCard','dataOwner','dataRepo','dataXPostEmbed'],
    iframe:['src','allowFullScreen'],
    video:['src','controls','poster'],
    source:['src','type'],
  },
  protocols:{...defaultSchema.protocols,src:['https','http'],poster:['https','http']},
};

// Keep only Utterlog's media targets. Custom data attributes are not handled by
// react-markdown's URL transformer, so they require their own allowlist.
function safeMedia(value:unknown) {
  if(typeof value!=='string' || /[\p{Cc}\\]/u.test(value)) return false;
  if(value.startsWith('/') && !value.startsWith('//')) return true;
  try { const url=new URL(value);return ['https:','http:'].includes(url.protocol) && !url.username && !url.password; }
  catch {return false;}
}
function validateElement(node:Element) {
  const p=node.properties;
  if (node.tagName==='iframe') {
    if(!/^https:\/\/(?:www\.youtube\.com\/embed\/[\w-]{11}|player\.bilibili\.com\/player\.html\?bvid=BV[\da-zA-Z]+&autoplay=0)$/.test(String(p.src))) {
      node.tagName='span';
      node.properties={};
      node.children=[];
      return;
    }
    p.loading='lazy';
    p.referrerPolicy='no-referrer';
    p.style='display:block;width:100%;aspect-ratio:16/9;border:none';
  } else if (node.tagName==='video') {
    p.style='display:block;width:100%;height:auto';
    p.preload='none';
  } else if(node.tagName==='span' && p.style) {
    if(!/^color:\s*(?:#[\da-f]{3,8}|[a-z]{1,22})\s*;?$/i.test(String(p.style))) delete p.style;
  }
  if(node.tagName==='a' && typeof p.href==='string' && /^#user-content-fn/.test(p.href)) {
    p.href='#'+defaultSchema.clobberPrefix+p.href.slice(1);
  }
  for (const attr of ['dataGridSrc','dataCover','dataUrl']) {
    if(p[attr]!==undefined && !safeMedia(p[attr])) delete p[attr];
  }
  if (p.dataXPostEmbed!==undefined && !/^https:\/\/(?:x\.com|(?:mobile\.)?twitter\.com)\/[\w-]+\/status(?:es)?\/\d+(?:[/?#][^\s]*)?$/i.test(String(p.dataUrl))) {
    delete p.dataXPostEmbed;
  }
  if(p.dataGithubRepoCard!==undefined) {
    if(!/^[a-z\d-]+$/i.test(String(p.dataOwner)) || !/^[a-z\d._-]+$/i.test(String(p.dataRepo))) delete p.dataGithubRepoCard;
    else p.dataUrl='https://github.com/'+p.dataOwner+'/'+p.dataRepo;
  }
  if (p.dataMomentEmbed!==undefined && !/^[1-9]\d*$/.test(String(p.dataId))) delete p.dataMomentEmbed;
}

function validateMedia() {
  return (tree:Root)=>{
    const stack: (Root|Element)[]=[tree];
    while(stack.length) {
      const node=stack.pop()!;
      if(node.type==='element') validateElement(node);
      for(const item of node.children) if(item.type==='element') stack.push(item);
    }
  };
}
export const articleRemarks:NonNullable<Options['remarkPlugins']>=[remarkGfm];
export const articlePlugins:NonNullable<Options['rehypePlugins']>=[
  rehypeRaw,[rehypeSanitize,schema],validateMedia,rehypeSlug,
];
