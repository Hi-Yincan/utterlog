import { add, choice, fields, file, id, loose, none, number, ok, paging, param, response, textList } from './definition';
import { array, boolean, integer, nullable, object, ref, string } from './openapi';

const geo = { latitude: { type: ['number', 'string', 'null'] }, longitude: { type: ['number', 'string', 'null'] } };
const place = { country_name: string, country_code: string, city_name: string, ...geo };
const point = {
  ...place, place_id: integer, route_id: integer, route_name: string, route_order: integer, keywords: string, note: string,
  visited_at: { type: ['string', 'integer'] }, cover_url: string,
};
for (const path of ['/footprints', '/admin/footprints']) {
  add('GET ' + path, {
    params: [param('city', '城市'), param('country', '国家或地区'), param('route', '路线'),
      param('keyword', '关键词'), param('search', '兼容 keyword')],
    data: array(object({ id: integer, post_id: integer, title: string, status: string,
      ...fields(['city_name', 'country_name', 'route_name'], nullable('string')), ...geo }, ['id', 'post_id'])),
  });
}
add('GET /admin/footprints/places', {
  params: [param('search', '地点关键词')], data: array(object({ id: integer, ...place, visit_count: integer }, ['id'])),
});
add('PUT /admin/footprints/{id}', { body: loose(point), data: none, errors: [400, 404], note: '按足迹记录 ID 传完整表单，省略的路线、备注等会重置。' });
add('POST /admin/footprints/geocode', {
  body: loose({ query: string, country: string, city: string }),
  data: object({ ...place, query: string, address: string, provider: string }, ['query', 'provider']),
  note: '优先使用 query，缺省时拼接 country 与 city。需要外部地理服务。', errors: [400, 502],
});
add('GET /location/reverse', {
  params: [param('lat', '纬度', { ...number, minimum: -90, maximum: 90 }, true),
    param('lng', '经度', { ...number, minimum: -180, maximum: 180 }, true)],
  data: loose(fields(['location', 'city', 'region', 'country', 'provider'])), errors: [400, 429],
  note: '经纬度必须同时填写。可能调用计费地图服务，避免自动重复请求。',
});
add('GET /admin/link-emails', {
  data: object({ suggestions: array(object({ linkId: integer, linkName: string, linkUrl: string, currentEmail: string,
    suggestedEmail: string, authorName: string, commentCount: integer, conflicting: textList })) }),
  note: '候选地址来自既有评论，逐项核对后再选择保存。',
});
add('PUT /admin/link-emails', {
  body: object({ updates: array(object({ linkId: integer, email: string })) }), data: object({ saved: integer }),
});
add('POST /admin/link-icons', { data: object({ total: integer, ok: integer, failed: integer, results: array({ type: 'object' }) }) });
add('POST /links/apply', {
  body: object({ name: string, url: string, description: string, logo: string, avatar: string, email: string, rss_url: string }, ['name', 'url']),
  data: object({ received: boolean, id: integer }, ['received']), errors: [400, 409, 413, 429],
});
add('GET /albums/{id}/photos', { params: paging, paginated: true, data: array(ref('Media')), errors: [400, 404] });
add('POST /albums/{id}/photos', {
  body: object({ media_ids: array(integer) }), data: object({ added: integer, photo_count: integer }), errors: [400, 404],
  note: 'added 是提交的正整数 ID 数，实际相片数量以 photo_count 为准。',
});
add('DELETE /albums/{id}/photos/{mediaId}', { data: object({ removed: boolean, photo_count: integer }), errors: [400, 404] });

const song = loose(fields(['name', 'title', 'artist', 'album', 'cover', 'cover_url', 'url', 'play_url']));
add('POST /playlists/import', {
  body: loose({ title: string, playlist_id: { type: ['string', 'integer'] }, server: string, songs: array(song) }),
  data: object({ id: integer, imported: integer }), errors: [400],
  note: '创建已发布的歌单，歌曲由请求提供。只传外部编号不会自动同步曲目。',
});
add('GET /music/search', {
  params: [param('q', '关键词', string, true), param('platform', '平台'), param('server', '兼容 platform'),
    paging[0]!, param('limit', '每页默认 20，最多 50', { ...integer, minimum: 1, maximum: 50 })],
  data: { description: '平台返回的检索结果，字段取决于上游。', anyOf: [{ type: 'object' }, array({ type: 'object' })] }, errors: [400],
});
const asset = { description: '按资源类型返回媒体字节或文本', content: {
  'audio/*': { schema: file }, 'image/*': { schema: file }, 'text/plain': { schema: string },
  'application/octet-stream': { schema: file },
} };
add('GET /music/proxy/{platform}/songs/{id}/{asset}', {
  params: [param('Range', '分段请求范围（源站支持时）', string, false, 'header')],
  responses: { 200: asset, 206: asset }, errors: [400, 404, 502],
});

const mediaInfo = loose(fields(['title', 'cover_url', 'url', 'platform', 'artist', 'album', 'type']));
add('POST /media/parse', { body: object({ url: string }), data: mediaInfo, errors: [400] });
add('POST /media/douban-import', {
  body: object({ douban_id: string, type: choice('movie', 'book', 'music') }, ['douban_id']),
  data: object({ message: string, douban_url: string, profile: { anyOf: [mediaInfo, none] }, tip: string }),
  note: '仅返回资料和指引，未批量写入收藏。', errors: [400],
});
add('GET /media/exif', {
  params: [param('urls', '以逗号分隔，最多 50 个 URL', string, true)],
  data: { type: 'object', additionalProperties: true, description: '键为已命中的原 URL，值为 EXIF 解析结果或原始文本。' }, errors: [400],
});
add('GET /media/random-cover', {
  params: [param('r', '封面种子'), param('id', '兼容种子'), param('s', '兼容种子')],
  responses: { 200: response('image/*', '封面图片，失败时回退到 SVG', file) },
});
add('GET /media/stats', {
  data: object({ files: integer, size: integer, drivers: { type: 'object', additionalProperties: object({ files: integer, size: integer }) },
    disk: { type: ['object', 'null'] }, total: integer, total_size: integer }),
});
add('POST /media/test-connection', {
  body: object({ driver: choice('s3', 'r2'), bucket: string, endpoint: string, region: string,
    access_key: { ...string, writeOnly: true }, secret_key: { ...string, writeOnly: true } }, ['driver', 'bucket', 'access_key', 'secret_key']),
  data: object({ message: string, driver: string, bucket: string }), errors: [400],
});
add('POST /media/upload-branding', {
  form: object({ file, purpose: choice('logo', 'dark-logo', 'favicon') }, ['file']),
  data: object({ url: string, filename: string, purpose: string, generated: textList, format: string, width: integer, height: integer },
    ['url', 'filename', 'purpose']), errors: [400], note: '仅传图片。purpose 默认 logo。站点图标返回生成的文件列表。',
});
