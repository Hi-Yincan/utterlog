import { createFileRoute } from '@tanstack/react-router';
import { searchKeyword } from '../../../../server/keyword';

export const Route = createFileRoute('/api/v1/search/keyword')({ server: { handlers: {
  GET: ({request}) => searchKeyword(request),
} } });
