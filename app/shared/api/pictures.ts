import type { AuthorDraft } from './author';

export const pictureRoot='/api/v1/pictures/';
export const pictureUrl=(id:string)=>pictureRoot+id;
export const pictureId=(url:string)=>/^\/api\/v1\/pictures\/([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/.exec(url)?.[1] ?? null;
export const maxImageBytes=16*1024*1024;
export const imageTypes=['image/jpeg','image/png','image/webp','image/heic','image/heif'] as const;
export const maxPictures=20;

export function imageMarkdown(alt:string,url:string) {
  const safe=alt.replace(/[\\`*_[\]<>~!&"']/g,c=>'&#'+c.charCodeAt(0)+';');
  const src=url.replaceAll('(','%28').replaceAll(')','%29');
  return `![${safe}](${src})`;
}

// Explicit inline references stay in the author's paragraph. Other attachments form an
// ordered gallery after the text. The cover is independent. Preview uses the same serializer.
export function articleMarkdown(draft:AuthorDraft) {
  const attachments=draft.images.filter(image=>!image.cover).map(image=>imageMarkdown(image.alt,image.url));
  return [draft.content,...attachments].filter(Boolean).join('\n\n');
}
