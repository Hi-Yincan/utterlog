import { reviewInput } from '../../../shared/api/author';
import { uuid } from '../backend/author/domain';
import { cursor, eventResponse, protocolInput } from '../backend/author/events';
import { getProposal, getRun, recentRuns, replay, startRun, stopRun } from '../backend/author/runs';
import { body, withAuthor } from './author';
import { apiOk } from './http';

export const run = (request: Request) => withAuthor(request, async actor => {
  const input = protocolInput(await body(request, reviewInput, 32_768));
  const next = await startRun(actor, input);
  return eventResponse(next.events, 0, next.finish);
});
export const list = (request: Request) => withAuthor(request, async actor =>
  apiOk(await recentRuns(actor, uuid(new URL(request.url).searchParams.get('documentId')))));
export const status = (request: Request, id: string) => withAuthor(request, async actor =>
  apiOk(await getRun(actor, uuid(id))));
export const events = (request: Request, id: string) => withAuthor(request, async actor =>
  eventResponse(await replay(actor, uuid(id)), cursor(request)));
export const proposal = (request: Request, id: string) => withAuthor(request, async actor =>
  apiOk(await getProposal(actor, uuid(id))));
export const stop = (request: Request, id: string) => withAuthor(request, async actor =>
  apiOk(await stopRun(actor, uuid(id))));
