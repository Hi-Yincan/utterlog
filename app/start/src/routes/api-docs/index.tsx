import { createFileRoute, useMatch } from '@tanstack/react-router';
import type { ThemeContextData } from '@/lib/theme-context';
import { StartThemeShell } from '../../components/StartThemeShell';
import { ReadingGuide } from '../../components/ReadingGuide';

export const Route = createFileRoute('/api-docs/')({
  validateSearch: (search: Record<string, unknown>): { operation?: string } =>
    typeof search.operation === 'string' ? { operation: search.operation } : {},
  head: () => ({
    meta: [
      { title: 'API 文档 · 公开阅读接口' },
      { name: 'description', content: '查阅文章、分类、标签、说说与归档的公开接口，复制请求示例或下载 OpenAPI 文档。' },
    ],
  }),
  component: ApiDocsPage,
});

function ApiDocsPage() {
  const ctx = useMatch({ from: '__root__' }).loaderData as ThemeContextData | null;
  const { operation } = Route.useSearch();
  const navigate = Route.useNavigate();
  if (!ctx) return <main aria-busy="true">正在加载文档…</main>;
  return (
    <StartThemeShell ctx={ctx}>
      <ReadingGuide
        siteUrl={ctx.site.url}
        operation={operation}
        onSelect={(id) => void navigate({ viewTransition: false, search: { operation: id } })}
      />
    </StartThemeShell>
  );
}
