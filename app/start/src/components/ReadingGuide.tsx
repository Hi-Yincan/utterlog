import { useEffect, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { entries, requestExample, sections, siteOrigin, type ReadingEntry } from '../lib/reading-guide';
import './reading-guide.css';

function CopyButton({ text, label }: { text: string; label: string }) {
  const [feedback, setFeedback] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setFeedback('已复制');
    } catch {
      setFeedback('请手动复制');
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setFeedback(''), 2200);
  }
  return (
    <button className="reading-copy" type="button" aria-label={`复制${label}`} title={`复制${label}`} onClick={copy}>
      <span role="status">{feedback}</span>
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden>
        <rect x="5.2" y="5.2" width="8.6" height="9" rx="1.6" />
        <path d="M3.1 10.8c-.8 0-1.3-.6-1.3-1.4V3.1c0-.9.6-1.5 1.5-1.5h6.2c.8 0 1.4.6 1.4 1.4" />
      </svg>
    </button>
  );
}

function Example({ title, samples }: { title: string; samples: Record<string, string> }) {
  const keys = Object.keys(samples);
  const [active, setActive] = useState(keys[0]);
  const text = samples[active];
  return (
    <section className="reading-example" aria-label={title}>
      <div className="reading-controls">
        <h3>{title}</h3>
        <div className="reading-options" role="group" aria-label={`切换${title}`}>
          {keys.length === 1 ? <span>{active}</span> : keys.map(key => (
            <button type="button" key={key} aria-pressed={key === active} onClick={() => setActive(key)}>{key}</button>
          ))}
        </div>
        <CopyButton key={active} text={text} label={title} />
      </div>
      <pre tabIndex={0} aria-label={`${active} ${title}`}><code>{text}</code></pre>
    </section>
  );
}

function Details({ entry, origin }: { entry: ReadingEntry; origin: string }) {
  const responses = Object.fromEntries(Object.entries(entry.responses).map(([code, response]) =>
    [code, JSON.stringify(response.content['application/json'].example, null, 2)]));
  const paginated = entry.responses['200'].content['application/json'].example.meta.has_more !== undefined;
  return (
    <article className="reading-detail" aria-labelledby="reading-title">
      <h2 id="reading-title" aria-live="polite">{entry.summary}</h2>
      <div className="reading-path">
        <code><strong>GET</strong> {entry.path}</code>
        <CopyButton text={entry.path} label="请求路径" />
      </div>
      <p>{entry.description}</p>
      <Example title="请求示例" samples={{
        cURL: requestExample(entry, origin, 'cURL'),
        JavaScript: requestExample(entry, origin, 'JavaScript'),
      }} />
      {entry.parameters.length ? (
        <section className="reading-fields">
          <h3>{entry.parameters[0].in === 'path' ? '路径参数' : '查询参数'}</h3>
          <dl>
            {entry.parameters.map(field => (
              <div key={field.name}>
                <dt>
                  <code>{field.name}</code>
                  <small>{field.schema.type}{field.in === 'path' ? ' · 必填' : ''}</small>
                </dt>
                <dd>
                  {field.description}
                  {field.schema.enum && (
                    <span className="reading-choices">{field.schema.enum.map(value => <code key={value}>{value}</code>)}</span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ) : <p>此接口无需参数。</p>}
      <details className="reading-fields">
        <summary>响应字段 <code>{entry.result.location}</code></summary>
        <dl>
          {entry.result.fields.map(field => (
            <div key={field.name}>
              <dt>
                <code>{field.name}</code>
                <small>{field.type}{field.optional && ' · 可省略'}</small>
              </dt>
              <dd>{field.description}</dd>
            </div>
          ))}
        </dl>
      </details>
      <Example title="响应示例" samples={responses} />
      <p className="reading-notes">
        示例使用虚构数据，只展示常用字段。{paginated && <>分页时，<code>meta.total</code> 是总条数，<code>meta.has_more</code> 表示是否还有下一页。</>}
        {entry.responses['404'] && <> 若返回 404，请确认内容已公开，并替换示例中的标识。</>}
      </p>
    </article>
  );
}

export function ReadingGuide({ siteUrl, operation, onSelect }: {
  siteUrl: string;
  operation?: string;
  onSelect: (id: string) => void;
}) {
  const [origin, setOrigin] = useState(() => siteOrigin(siteUrl));
  useEffect(() => setOrigin(window.location.origin), []);
  const active = entries.find(entry => entry.operationId === operation) || entries[0];
  return (
    <div className="reading-guide">
      <header className="reading-heading">
        <h1>API 文档</h1>
        <a href="/api-docs/openapi.json" download="openapi.json" aria-label="下载 OpenAPI 3.1 JSON">
          <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" fill="none"
            strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M8 1.5v8m-3-3 3 3 3-3M2 10v2c0 1 .7 1.6 1.6 1.6h8.8c.9 0 1.6-.6 1.6-1.6v-2" />
          </svg>
          OpenAPI 3.1
        </a>
        <p>无需登录。通过 GET 请求读取公开内容，返回格式为 JSON。</p>
      </header>
      <div className="reading-layout">
        <nav className="reading-nav" aria-label="接口目录">
          {sections.map(({ name, items }) => (
            <div key={name}>
              <h2>{name}</h2>
              {items.map(item => (
                <Link key={item.operationId} to="/api-docs" search={{ operation: item.operationId }}
                  viewTransition={false} aria-current={item === active ? 'page' : undefined} preload={false}>
                  {item.summary}
                </Link>
              ))}
            </div>
          ))}
        </nav>
        <label className="reading-select">
          选择接口
          <select value={active.operationId} onChange={e => onSelect(e.target.value)}>
            {sections.map(({ name, items }) => (
              <optgroup key={name} label={name}>
                {items.map(item => <option key={item.operationId} value={item.operationId}>{item.summary}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <Details key={active.operationId} entry={active} origin={origin} />
      </div>
    </div>
  );
}
