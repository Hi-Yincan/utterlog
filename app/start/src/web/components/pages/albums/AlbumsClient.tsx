'use client';

import { useState, useEffect } from 'react';
import PageTitle from '@/components/blog/PageTitle';
import LoadError from '@/components/blog/LoadError';
import Lightbox from '@/components/blog/Lightbox';
import { imageEffectAttrs } from '@/lib/blog-image';
import { useThemeContext } from '@/lib/theme-context';

interface Album {
  id: number;
  title: string;
  slug: string;
  description: string;
  cover_url: string;
  photo_count: number;
  created_at: number;
}

interface Photo {
  id: number;
  name: string;
  url: string;
  created_at: number;
}

export default function AlbumsPage({ initialAlbums }: { boot?: unknown; initialAlbums?: Album[] } = {}) {
  const { options } = useThemeContext();
  const canPreview = imageEffectAttrs(options).lightbox;
  const hasInitialData = initialAlbums !== undefined;
  const [albums, setAlbums] = useState<Album[]>(initialAlbums || []);
  const [selectedAlbum, setSelectedAlbum] = useState<Album | null>(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [lightbox, setLightbox] = useState<{ index: number; originRect: DOMRect } | null>(null);
  const [loadingPhotos, setLoadingPhotos] = useState(false);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(!hasInitialData);

  const pending = selectedAlbum ? loadingPhotos : loading;

  useEffect(() => {
    if (!pending) return;
    const controller = new AbortController();
    const { signal } = controller;
    const request = selectedAlbum
      ? fetch(`/api/v1/public/albums/${encodeURIComponent(selectedAlbum.slug || selectedAlbum.id)}?per_page=500`, { signal })
      : fetch('/api/v1/public/albums?per_page=500', { signal });
    request
      .then((response) => {
        if (!response.ok) throw new Error('Album unavailable');
        return response.json();
      })
      .then(({ data }) => {
        if (signal.aborted) return;
        const items = selectedAlbum ? data?.photos : data?.albums ?? data;
        if (!Array.isArray(items)) throw new Error('Invalid album response');
        if (selectedAlbum) setPhotos(items);
        else setAlbums(items);
      })
      .catch(() => { if (!signal.aborted) setFailed(true); })
      .finally(() => {
        if (signal.aborted) return;
        setLoading(false);
        setLoadingPhotos(false);
      });
    return () => controller.abort();
  }, [selectedAlbum, pending]);

  const retryLoad = () => {
    setFailed(false);
    if (selectedAlbum) setLoadingPhotos(true);
    else setLoading(true);
  };

  const openAlbum = (album: Album) => {
    setPhotos([]);
    setFailed(false);
    setLoadingPhotos(true);
    setSelectedAlbum(album);
  };

  if (loading) return <p role="status" className="album-state" style={{ padding: '60px 0', textAlign: 'center', color: '#9ca3af' }}>正在加载相册…</p>;

  // Album detail view
  if (selectedAlbum) {
    return (
      <div>
        <PageTitle
          title={selectedAlbum.title}
          icon="fa-light fa-images"
          subtitle={selectedAlbum.description}
          meta={<><strong>{loadingPhotos || failed ? selectedAlbum.photo_count : photos.length}</strong> 张照片</>}
          actions={
            <button onClick={() => { setSelectedAlbum(null); setLoadingPhotos(false); setFailed(false); setPhotos([]); }} style={{
              background: 'none', border: 'none', cursor: 'pointer', color: 'var(--color-primary, #0052D9)',
              fontSize: '14px', display: 'flex', alignItems: 'center', gap: '6px',
            }}>
              <i className="fa-solid fa-arrow-left" /> 返回相册
            </button>
          }
        />

        <div className="album-body" style={{ maxWidth: '1200px', margin: '0 auto', padding: 'var(--public-list-padding, 0 20px 32px)' }}>
        {failed ? (
          <LoadError label="照片" onRetry={retryLoad} />
        ) : loadingPhotos || photos.length === 0 ? (
          <p role="status" className="album-state" style={{ color: '#9ca3af', textAlign: 'center', padding: '40px 0' }}>
            {loadingPhotos ? '正在加载照片…' : '相册里还没有照片。'}
          </p>
        ) : (
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 240px), 1fr))',
            gap: '12px',
          }}>
            {photos.map((photo, idx) => (
              <button className="album-photo" key={photo.id} type="button" disabled={!canPreview} onClick={(event) => {
                setLightbox({ index: idx, originRect: event.currentTarget.getBoundingClientRect() });
              }} aria-label={`查看照片：${photo.name}`} style={{
                display: 'block', width: '100%', padding: 0, border: 'none',
                aspectRatio: '4/3', overflow: 'hidden', cursor: canPreview ? 'zoom-in' : 'default',
                background: '#f3f4f6', position: 'relative',
              }}>
                <img
                  src={photo.url}
                  alt={photo.name}
                  loading="lazy"
                  style={{ width: '100%', height: '100%', objectFit: 'cover', transition: 'transform 0.3s' }}
                  onMouseOver={e => { if (canPreview) e.currentTarget.style.transform = 'scale(1.05)'; }}
                  onMouseOut={e => (e.currentTarget.style.transform = 'scale(1)')}
                />
              </button>
            ))}
          </div>
        )}
        </div>

        {lightbox && (
          <Lightbox
            list={photos.map((photo) => ({ src: photo.url, alt: photo.name }))}
            index={lightbox.index}
            originRect={lightbox.originRect}
            onClose={() => setLightbox(null)}
          />
        )}
      </div>
    );
  }

  // Albums grid
  return (
    <div>
      <PageTitle
        title="相册"
        icon="fa-light fa-images"
        meta={failed ? undefined : <><strong>{albums.length}</strong> 个相册</>}
      />

      <div className="album-body" style={{ maxWidth: '1200px', margin: '0 auto', padding: 'var(--public-list-padding, 0 20px 32px)' }}>
      {failed ? (
        <LoadError label="相册" onRetry={retryLoad} />
      ) : albums.length === 0 ? (
        <p className="album-state" style={{ color: '#9ca3af', textAlign: 'center', padding: '60px 0' }}>暂无相册</p>
      ) : (
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 300px), 1fr))',
          gap: '20px',
        }}>
          {albums.map(album => (
            <div key={album.id} className="album-card" style={{
              position: 'relative', cursor: 'pointer', overflow: 'hidden', background: '#fff',
              border: '1px solid #e5e7eb', transition: 'box-shadow 0.2s',
            }}
            onMouseOver={e => (e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.08)')}
            onMouseOut={e => (e.currentTarget.style.boxShadow = 'none')}
            >
              <div style={{ height: '200px', background: '#f3f4f6', overflow: 'hidden' }}>
                {album.cover_url ? (
                  <img src={album.cover_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                ) : (
                  <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <i className="fa-light fa-images" style={{ fontSize: '40px', color: '#d1d5db' }} />
                  </div>
                )}
              </div>
              <div style={{ padding: '16px' }}>
                <h2 style={{ fontSize: '16px', fontWeight: 600, marginBottom: '4px' }}>{album.title}</h2>
                {album.description && (
                  <p style={{ fontSize: '13px', color: '#6b7280', marginBottom: '8px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{album.description}</p>
                )}
                <span style={{ fontSize: '12px', color: '#9ca3af' }}>{album.photo_count} 张照片</span>
              </div>
              {/* 整张卡片可点，但真正的按钮是这一层覆盖按钮：
                  卡片里有 h2 / p，不能塞进 button（button 只收短语内容），
                  所以用覆盖按钮把「点哪都打开相册」和键盘可达性都保住。 */}
              <button type="button" onClick={() => openAlbum(album)} aria-label={`打开相册：${album.title}`}
                style={{ position: 'absolute', inset: 0, zIndex: 2, width: '100%', height: '100%', padding: 0, border: 'none', background: 'transparent', cursor: 'pointer' }} />
            </div>
          ))}
        </div>
      )}
      </div>
    </div>
  );
}
