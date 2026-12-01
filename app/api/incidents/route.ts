import { getIncidents } from '@/lib/live-data';
import { live } from '../_shared';
export const dynamic = 'force-dynamic';
export function GET() { return live(() => getIncidents()); }
