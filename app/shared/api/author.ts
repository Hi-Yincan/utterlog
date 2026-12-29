import { z } from 'zod';

export const authorId = z.uuidv4();
export const documentKind = z.enum(['post', 'moment']);
export type DocumentKind = z.infer<typeof documentKind>;
const clock = z.number().int().nonnegative().describe('Unix 秒');
const short = (limit: number) => z.string().max(limit).regex(/^[^\u0000-\u001F\u007F]*$/u);
const credentials = {
  password: z.string().min(1).max(1024), code: z.string().regex(/^\d{6}$/).optional(),
};
export const authorPlatform = z.enum(['web', 'android', 'ios', 'macos']);
export const authorLogin = z.strictObject({
  email: short(320).trim().min(1), ...credentials, label: short(60).trim().min(1),
  platform: z.literal('web'),
});
export const authorRevoke = z.strictObject({ ...credentials, label: short(60).min(1) });
export const device = z.strictObject({
  id: authorId, label: short(60), platform: authorPlatform, current: z.boolean(),
  issuedAt: clock, lastSeen: clock, expiresAt: clock,
});
export const authorSession = z.strictObject({
  site: z.string(), ownerId: z.int().positive(), name: z.string(), deviceId: authorId.nullable(),
  expiresAt: clock, review: z.boolean(), csrf: z.string().optional().describe('仅浏览器会话'),
});
export type Device = z.infer<typeof device>;
export type AuthorSession = z.infer<typeof authorSession>;
export type AuthorLogin = z.infer<typeof authorLogin>;
export type AuthorRevoke = z.infer<typeof authorRevoke>;

export const authorImage = z.strictObject({
  url: short(1024).min(1), alt: short(300), cover: z.boolean(),
});
export const authorDraft = z.strictObject({
  title: short(200), content: z.string().max(400_000).regex(/^[^\u0000]*$/u),
  categoryIds: z.array(z.int().positive()).max(32), tags: z.array(short(100).trim().min(1)).max(32),
  images: z.array(authorImage).max(20),
});
export type AuthorDraft = z.infer<typeof authorDraft>;
export type AuthorImage = z.infer<typeof authorImage>;

export const documentWrite = z.discriminatedUnion('edit', [
  z.strictObject({ edit: z.literal('save'), kind: documentKind, draft: authorDraft }),
  z.strictObject({ edit: z.literal('open'), kind: documentKind, sourceId: z.int().refine(value => value !== 0) }),
  z.strictObject({ edit: z.literal('reload'), baseline: z.string().length(64) }),
  z.strictObject({ edit: z.literal('applyProposal'), proposalId: authorId }),
  z.strictObject({ edit: z.literal('undoProposal'), proposalId: authorId }),
]);
export type DocumentWrite = z.infer<typeof documentWrite>;
export const sourceStatus = z.enum(['draft', 'published', 'restricted', 'removed']);
export const documentSource = z.strictObject({
  id: z.int(), status: sourceStatus, version: z.string(), url: z.string().nullable(),
  updatedAt: clock, draft: authorDraft.nullable(),
});
export const authorDocument = z.strictObject({
  documentId: authorId, kind: documentKind, revision: z.int().positive(), updatedAt: clock,
  draft: authorDraft, changed: z.boolean(), conflict: z.boolean(), source: documentSource.nullable(), undoProposalId: authorId.nullable(),
});
export type AuthorDocument = z.infer<typeof authorDocument>;
export type DocumentSource = z.infer<typeof documentSource>;
export const libraryQuery = z.strictObject({
  kind: documentKind.optional(), status: z.enum(['draft', 'published']).optional(),
  search: short(100).trim().optional(), page: z.coerce.number().int().min(1).max(10000).default(1),
});
export type LibraryQuery = z.input<typeof libraryQuery>;
export const libraryItem = z.strictObject({
  kind: documentKind, documentId: authorId.nullable(), sourceId: z.int().nullable(), title: z.string(), excerpt: z.string(),
  updatedAt: clock, status: z.enum(['draft', 'published']), url: z.string().nullable(), changed: z.boolean(),
});
export const libraryPage = z.strictObject({ items: z.array(libraryItem), more: z.boolean() });
export type LibraryItem = z.infer<typeof libraryItem>;
export type LibraryPage = z.infer<typeof libraryPage>;

export const operationReceipt = z.strictObject({
  operationKey: authorId, action: z.enum(['open', 'save', 'reload', 'applyProposal', 'undoProposal', 'publish', 'draftReply', 'moderate', 'reply', 'notify']),
  documentId: authorId.optional(), revision: z.int().positive().optional(), sourceId: z.int().optional(),
  url: z.string().optional(), kind: documentKind.optional(), version: z.string().optional(), commentId: z.int().optional(), replyId: z.int().optional(),
  noticeId: authorId.optional(), state: z.enum(['approved', 'spam', 'trash', 'pending']).optional(),
});
export type Receipt = z.infer<typeof operationReceipt>;
export const operationState = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('unknown') }), z.strictObject({ state: z.literal('committed'), receipt: operationReceipt }),
]);
export type OperationState = z.infer<typeof operationState>;

export const reviewRange = z.strictObject({
  documentId: authorId, revision: z.int().positive(), start: z.int().nonnegative(), end: z.int().positive(),
});
export type ReviewRange = z.infer<typeof reviewRange>;
export const maxReviewChanges = 24;
export const reviewChoice = z.discriminatedUnion('choice', [
  z.strictObject({ choice: z.literal('keep') }),
  z.strictObject({
    choice: z.literal('editor'),
    include: z
      .array(
        z
          .int()
          .min(0)
          .max(maxReviewChanges - 1),
      )
      .min(1)
      .max(maxReviewChanges)
      .describe('勾选的改动序号，按原文顺序从 0 起，不能重复。省略表示带回整份建议。')
      .optional(),
  }),
]);
const resolved = z.strictObject({ interruptId: authorId, status: z.literal('resolved'), payload: reviewChoice });
const cancelled = z.strictObject({ interruptId: authorId, status: z.literal('cancelled') });
export const reviewInput = z.strictObject({
  threadId: authorId, runId: authorId, parentRunId: authorId.optional(), protocolVersion: z.literal('1.0').optional(),
  state: z.unknown(), messages: z.array(z.unknown()).max(8), tools: z.array(z.never()).max(0), context: z.array(z.never()).max(0),
  forwardedProps: z.strictObject({ selection: reviewRange.optional() }),
  resume: z.array(z.discriminatedUnion('status',[resolved,cancelled])).max(1).optional(),
});
export type ReviewInput = z.infer<typeof reviewInput>;
export const reviewPhase = z.enum(['running','pending','ready','unchanged','declined','stopped','applied','expired','interrupted','stale']);
export type ReviewPhase = z.infer<typeof reviewPhase>;
export const runSnapshot = z.strictObject({
  runId: authorId, threadId: authorId, parentRunId: authorId.nullable(), documentId: authorId,
  revision: z.int().positive(), phase: reviewPhase, cursor: z.int().nonnegative(), expiresAt: clock,
  proposalId: authorId.nullable(), interruptId: authorId.nullable(), start: z.int().nonnegative(), end: z.int().positive(),
});
const reviewChange = z.strictObject({
  start: z.int().min(0).max(2999),
  end: z.int().min(1).max(3000),
  replacement: z.string().min(1).max(6000),
  reason: z.string().max(240),
});
export type ReviewChange = z.infer<typeof reviewChange>;
export const reviewProposal = z.strictObject({
  id: authorId,
  original: z.string(),
  replacement: z.string(),
  reason: z.string(),
  applicable: z.boolean(),
  changes: z
    .array(reviewChange)
    .min(1)
    .max(maxReviewChanges)
    .describe('相对本次原文的 UTF-16 半开区间。顺序排列，不重叠。旧任务可仅返回整段建议。')
    .optional(),
  truncated: z.boolean().optional(),
});
export type RunSnapshot = z.infer<typeof runSnapshot>;
export type ReviewProposal = z.infer<typeof reviewProposal>;

export const mediaQuery = z.strictObject({ page: z.coerce.number().int().min(1).max(10000).default(1) });
export const authorMedia = z.strictObject({
  id:z.string(), url:short(1024), title:short(255), width:z.int().nonnegative(), height:z.int().nonnegative(),
  size:z.int().nonnegative(), createdAt:clock, origin:z.enum(['author','library']),
});
export const mediaPage = z.strictObject({items:z.array(authorMedia),more:z.boolean()});
export type AuthorMedia = z.infer<typeof authorMedia>;
export type MediaPage = z.infer<typeof mediaPage>;
export const categories = z.array(z.strictObject({id:z.int().positive(),name:z.string()}));
export type Categories = z.infer<typeof categories>;
// Text and a fixed set of marks, never executable HTML or arbitrary components.
export const readerSpan = z.strictObject({
  text:z.string(), marks:z.int().min(0).max(63), target:z.string().optional(), anchor:z.string().optional(),
});
export const readerBlock = z.strictObject({
  kind:z.enum(['text','heading','quote','code','list','row','line','image','embed']),
  spans:z.array(readerSpan), anchor:z.string().optional(), level:z.int().min(1).max(6).optional(),
  url:z.string().optional(), alt:z.string().optional(),
});
export type ReaderBlock = z.infer<typeof readerBlock>;
export type ReaderSpan = z.infer<typeof readerSpan>;
export const publishIntent = z.strictObject({
  reader:z.array(readerBlock).max(12000).optional().describe('原生端的受限阅读内容，按文档顺序排列，仅允许本地内部跳转'),
  confirmation: authorId, site:z.string(), documentId:authorId, revision:z.int().positive(), kind:documentKind,
  effect:z.enum(['publish','replace']), visibility:z.literal('public'), title:z.string(), cover:z.string().nullable(),
  priorUrl:z.string().nullable(), expiresAt:clock, photos:z.int().nonnegative(), originalUpdatedAt:clock.nullable(),
});
export type PublishIntent = z.infer<typeof publishIntent>;
export const confirmIntent = z.strictObject({confirmation:authorId});
