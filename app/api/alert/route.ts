import { runAlert } from '@/lib/live-data';
import { live } from '../_shared';
export function POST() { return live(() => runAlert()); }
