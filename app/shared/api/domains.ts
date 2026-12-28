/** Only these resources implement the generic /api/v1/{resource} record operations. */
export const contentResources = [
  'albums', 'books', 'games', 'goods', 'links', 'movies', 'music', 'playlists', 'videos',
] as const;
export type ContentResource = typeof contentResources[number];

export const syncPlatforms = ['wordpress', 'typecho'] as const;
export type SyncPlatform = typeof syncPlatforms[number];

export const musicSources = ['netease', 'tencent', 'kugou', 'kuwo', 'local'] as const;
export const musicAssets = ['cover', 'stream', 'lyric'] as const;
export const pluginActions = ['activate', 'deactivate'] as const;
