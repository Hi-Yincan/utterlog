import { describe, expect, test } from 'bun:test';
import { feedHeat, feedMetricsApiUrl } from '../src/backend/services/feed-metrics';

describe('订阅原文热度', () => {
  test('Utterlog 数字固定链接映射到 by-display-id API', () => {
    expect(feedMetricsApiUrl('https://ficor.net/archives/73')).toBe('https://ficor.net/api/v1/posts/by-display-id/73');
    expect(feedMetricsApiUrl('https://ficor.net/archives/73/?utm_source=rss')).toBe('https://ficor.net/api/v1/posts/by-display-id/73');
  });

  test('/posts/<slug> 映射到 slug API', () => {
    expect(feedMetricsApiUrl('https://blog.example.com/posts/hello-utterlog')).toBe('https://blog.example.com/api/v1/posts/slug/hello-utterlog');
  });

  test('无法识别的外站固定链接返回 null', () => {
    expect(feedMetricsApiUrl('https://example.com/2026/12/hello.html')).toBeNull();
    expect(feedMetricsApiUrl('https://example.com/')).toBeNull();
    expect(feedMetricsApiUrl('javascript:alert(1)')).toBeNull();
    expect(feedMetricsApiUrl('')).toBeNull();
  });

  test('热度分 = 浏览量 + 评论量 × 5', () => {
    expect(feedHeat(26, 7)).toBe(61);
    expect(feedHeat('10', '2')).toBe(20);
    expect(feedHeat(undefined, -3)).toBe(0);
  });
});
