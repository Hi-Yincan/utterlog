import { test, expect } from 'bun:test';
import Markdown from 'react-markdown';
import { renderToStaticMarkup } from 'react-dom/server';
import { prepareArticle } from '../../shared/article-text';
import { articleRemarks, articlePlugins } from '../../shared/article-markdown';
import { articleMarkdown } from '../../shared/api/pictures';

const render=(source:string)=>renderToStaticMarkup(<Markdown remarkPlugins={articleRemarks} rehypePlugins={articlePlugins}>
  {prepareArticle(source)}
</Markdown>);
test('两端的清洗约定保留文章、图片组、目录与脚注往返引用',()=>{
  const html=render(articleMarkdown({title:'样文',categoryIds:[],tags:[],content:'# 山\n\n==正文==[^note]\n\n[^note]: 海。',
    images:[{url:'/uploads/1.jpg',alt:'一号',cover:true},{url:'/uploads/2.jpg',alt:'[标题] "2"',cover:false},
      {url:'/uploads/3.jpg',alt:'三号',cover:false}]}));
  expect(html).toContain('id="山"');
  expect(html).toContain('<mark>正文</mark>');
  expect(html).toContain('data-image-grid');
  expect(html).not.toContain('1.jpg');
  expect(html).toContain('data-grid-alt="[标题] &quot;2&quot;"');
  expect(html).toContain('data-grid-src="/uploads/3.jpg"');
  const refs=[...html.matchAll(/href="#([^"]+)"/g)];
  expect(refs.length).toBe(2);
  for (const ref of refs) expect(html).toContain('id="'+ref[1]+'"');
});
test('围栏中图片、短代码、相等比较逐字保留',()=>{
  const example='```ts\nif (a == b && b == c) { return true; }\n![alt](a)\n![alt](b)\n[moment id="3"][/moment]\n```';
  expect(prepareArticle(example)).toBe(example);
  expect(render(example)).not.toContain('data-moment-embed');
  expect(render('[moment id="123"][/moment]')).toContain('data-moment-embed');
});
test('不执行正文中的脚本、任意嵌套页面、表单和自定义网格协议',()=>{
  const html=render([
    '<script>bad()</script>', '<iframe src="https://unknown.example"></iframe>',
    '<img onerror="bad()" src="javascript:bad()">','<span style="background:url(https://unknown.example)">普通文字</span>',
    '<img data-grid-src="javascript:bad()">','<form method="post" action="/x"></form>',
  ].join('\n\n'));
  for (const key of ['<script','<iframe','<form','onerror','javascript:','unknown.example','background:']) {
    expect(html).not.toContain(key);
  }
  expect(html).toContain('普通文字');
  expect(render('[video]https://youtu.be/01234567890[/video]')).toContain('https://www.youtube.com/embed/01234567890');
  expect(render('[color=#0270bd]照常显示[/color]')).toContain('color:#0270bd');
});
