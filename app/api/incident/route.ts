import { getIncident } from '@/lib/live-data';
import { bad, INCIDENT_ID, live } from '../_shared';
export const dynamic = 'force-dynamic';
export function GET(req: Request) {
  const id = new URL(req.url).searchParams.get('id') ?? '';
  if (!INCIDENT_ID.test(id)) return bad('A valid incident id is required');
  return live(() => getIncident(id));
}
