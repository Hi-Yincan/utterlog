import { describe, expect, test } from 'bun:test';
import {
  builtinPagePathForHref,
  builtinPageVisibility,
  filterMenuForVisibility,
  isBuiltinPageEnabled,
  isBuiltinPagePathDisabled,
} from '../../shared/page-visibility';

describe('内置页面开关', () => {
  test('缺省视为启用，足迹需要严格 true 才启用', () => {
    const defaults = builtinPageVisibility({});
    expect(defaults['/about']).toBe(true);
    expect(defaults['/moments']).toBe(true);
    expect(defaults['/footprints']).toBe(false);

    expect(isBuiltinPageEnabled('/about', { page_about: 'false' })).toBe(false);
    expect(isBuiltinPageEnabled('/about', { page_about: 'true' })).toBe(true);
    expect(isBuiltinPageEnabled('/footprints', { footprint_enabled: 'true' })).toBe(true);
    expect(isBuiltinPageEnabled('/footprints', { footprint_enabled: true })).toBe(true);
    expect(isBuiltinPageEnabled('/footprints', { footprint_enabled: 'false' })).toBe(false);
    expect(isBuiltinPageEnabled('/footprints', {})).toBe(false);
  });

  test('路径归一只认站内绝对路径，/films 子路径归到 /films', () => {
    expect(builtinPagePathForHref('/about')).toBe('/about');
    expect(builtinPagePathForHref('/about/')).toBe('/about');
    expect(builtinPagePathForHref('/moments?page=2#top')).toBe('/moments');
    expect(builtinPagePathForHref('/films/42')).toBe('/films');
    expect(builtinPagePathForHref('https://example.com/about')).toBeNull();
    expect(builtinPagePathForHref('//example.com/about')).toBeNull();
    expect(builtinPagePathForHref('/categories/default')).toBeNull();
    expect(builtinPagePathForHref('/peace-of-mind')).toBeNull();
  });

  test('isBuiltinPagePathDisabled 按选项判断', () => {
    const opts = { page_about: 'false', page_films: 'false', page_moments: 'true' };
    expect(isBuiltinPagePathDisabled('/about', opts)).toBe(true);
    expect(isBuiltinPagePathDisabled('/about/', opts)).toBe(true);
    expect(isBuiltinPagePathDisabled('/films/42', opts)).toBe(true);
    expect(isBuiltinPagePathDisabled('/moments', opts)).toBe(false);
    expect(isBuiltinPagePathDisabled('/random-post', opts)).toBe(false);
    expect(isBuiltinPagePathDisabled('/', opts)).toBe(false);
  });

  test('filterMenuForVisibility 过滤已关闭页面并保留其他条目与子菜单', () => {
    const menu = [
      { label: '首页', href: '/', type: 'page' },
      { label: '关于', href: '/about', type: 'page' },
      { label: '好物', href: '/goods', type: 'page' },
      {
        label: '更多',
        href: '#',
        children: [
          { label: '归档', href: '/archives', type: 'page' },
          { label: '音乐', href: '/music', type: 'page' },
        ],
      },
    ];
    const filtered = filterMenuForVisibility(menu, {
      page_about: 'false',
      page_goods: 'false',
      page_music: 'false',
      page_archives: 'true',
    });
    expect(filtered.map((item) => item.label)).toEqual(['首页', '更多']);
    expect(filtered[1].children?.map((item) => item.label)).toEqual(['归档']);
  });
});
