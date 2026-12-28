import { z } from 'zod';

export const authorId = z.uuidv4();
export const documentKind = z.enum(['post', 'moment']);
export type DocumentKind = z.infer<typeof documentKind>;
const clock = z.number().int().nonnegative().describe('Unix 秒');
const short = (limit: number) => z.string().max(limit).regex(/^[^\u0000-\u001F\u007F]*$/u);
const credentials = {
  password: z.string().min(1).max(1024), code: z.string().regex(/^\d{6}$/).optional(),
};
export const authorLogin = z.strictObject({
  email: short(320).trim().min(1), ...credentials, label: short(60).trim().min(1),
  platform: z.enum(['web', 'android', 'ios', 'macos']),
});
export const authorRevoke = z.strictObject({ ...credentials, label: short(60).min(1) });
export const device = z.strictObject({
  id: authorId, label: short(60), platform: authorLogin.shape.platform, current: z.boolean(),
  issuedAt: clock, lastSeen: clock, expiresAt: clock,
});
export const authorSession = z.strictObject({
  site: z.string(), ownerId: z.int().positive(), name: z.string(), deviceId: authorId.nullable(),
  expiresAt: clock, review: z.boolean(), csrf: z.string().optional().describe('仅浏览器会话'),
  token: z.string().optional().describe('仅原生设备首次登录'),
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
  draft: authorDraft, changed: z.boolean(), conflict: z.boolean(), source: documentSource.nullable(),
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
  operationKey: authorId, action: z.enum(['open', 'save', 'reload', 'applyProposal', 'undoProposal', 'publish', 'moderate', 'reply', 'notify']),
  documentId: authorId.optional(), revision: z.int().positive().optional(), sourceId: z.int().optional(),
  url: z.string().optional(), commentId: z.int().optional(), replyId: z.int().optional(),
  noticeId: authorId.optional(), state: z.enum(['approved', 'spam', 'trash', 'pending']).optional(),
});
export type Receipt = z.infer<typeof operationReceipt>;
export const operationState = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('unknown') }), z.strictObject({ state: z.literal('committed'), receipt: operationReceipt }),
]);
export type OperationState = z.infer<typeof operationState>;
