'use client';

/** 读取失败时保留当前页面和表单草稿，只重试对应区域。 */
export default function LoadError({ label, onRetry }: { label: string; onRetry: () => void }) {
  return (
    <div role="status" className="blog-load-error" style={{
      display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center',
      gap: '4px 8px', padding: '16px 0', color: 'var(--color-text-sub, #666)', fontSize: '14px',
    }}>
      <span>{label}加载失败</span>
      <button
        type="button"
        onClick={onRetry}
        aria-label={`重新加载${label}`}
        style={{
          minHeight: '36px', padding: '0 6px', border: 0, background: 'none', font: 'inherit',
          color: 'var(--color-primary, #0052d9)', textDecoration: 'underline', textUnderlineOffset: '3px', cursor: 'pointer',
        }}
      >
        重试
      </button>
    </div>
  );
}
