/** Route selectors are shared with the contract builder. No database or provider imports. */
export const aiReadActions = ['logs', 'stats', 'batch-status'] as const;
export const aiWriteActions = [
  'test', 'generate-image', 'cover', 'slug', 'summary', 'tags', 'format', 'query',
  'batch-questions', 'batch-summary', 'batch-all', 'batch-delete', 'batch-stop',
] as const;
export const aiCommentActions = ['approve', 'reject', 'regenerate'] as const;
