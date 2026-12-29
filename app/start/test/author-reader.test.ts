import { expect,test } from 'bun:test';
import { readerBlocks } from '../src/backend/author/reader';
import { readerBlock, type AuthorDraft } from '../../shared/api/author';

const read=(content:string,images:AuthorDraft['images']=[])=>readerBlocks('post',{content,title:'春日',tags:[],categoryIds:[],images});
const photo='/api/v1/pictures/15b25b4c-e34f-4ac0-9a17-3995b4819bb4';

test('原生阅读块只保留可复核的排版、表格与双向脚注',()=>{
  const blocks=read('# 山路\n\n脚步 **很轻**，可听见 `a!=b`。[^1]\n\n[^1]: 回到开头。\n\n|甲|乙|\n|---|---|\n|1|2|');
  for(const block of blocks)expect(readerBlock.safeParse(block).success).toBeTrue();
  expect(blocks[0]).toMatchObject({kind:'heading',level:1,spans:[{text:'山路',marks:0}]});
  const spans=blocks.flatMap(b=>b.spans);
  expect(spans).toContainEqual({text:'很轻',marks:1});
  expect(spans).toContainEqual({text:'a!=b',marks:4});
  const links=spans.filter(s=>s.target);
  expect(links.length).toBe(2);
  const anchors=[...blocks,...spans].map(s=>s.anchor).filter(Boolean);
  for(const link of links)expect(anchors).toContain(link.target);
  const rows=blocks.filter(b=>b.kind==='row').map(b=>b.spans.map(s=>s.text).join(''));
  expect(rows).toEqual(['甲  ·  乙','1  ·  2']);
});

test('原生预览排除脚本、外部媒体和外链目标，保留文字、示例及站内相册顺序',()=>{
  const blocks=read(
    '看看 [普通链接](https://outside.invalid/go)\n\n'+
    '<script>alert("lost")</script>\n\n![隐私](https://outside.invalid/webbug)\n\n'+
    '<iframe src="https://www.youtube.com/embed/aaaaaaaaaaa"></iframe>\n\n'+
    '```ts\nconst a = "==保留示例==";\n```',
    [{url:'/uploads/cover.png',cover:true,alt:'封面'},
      {url:photo,cover:false,alt:'路上'}, {url:'/uploads/2026/end.png',cover:false,alt:'到达'}]);
  const text=JSON.stringify(blocks);
  for(const value of ['outside.invalid','youtube.com','alert','封面'])expect(text).not.toContain(value);
  expect(text).toContain('普通链接');
  expect(text).toContain('==保留示例==');
  expect(blocks.filter(b=>b.kind==='image').map(b=>b.url)).toEqual([photo,'/uploads/2026/end.png']);
  expect(blocks.some(b=>b.kind==='embed')).toBeTrue();
  expect(blocks.some(b=>b.kind==='code')).toBeTrue();
});
test('说说保留纯文本，外部和非法相册引用不生成资源请求',()=>{
  const result=readerBlocks('moment',{content:'**普通文字**',title:'',tags:[],categoryIds:[],
    images:['/uploads/../files/x','/uploads/%2E%2e/x','//other/1',photo].map(url=>({url,cover:false,alt:''}))});
  expect(result[0]?.spans[0]?.text).toBe('**普通文字**');
  expect(result.map(b=>b.kind)).toEqual(['text','embed','embed','embed','image']);
});
