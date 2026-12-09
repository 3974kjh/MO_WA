/** B5 성과 API(/portfolio/performance) 응답 모양. 서버·지연 청크가 같이 쓰는 타입만 둔다. */
import type { BenchResult } from '$lib/dashboard/benchmark';
import type { RealizedSummary } from './realized';

export type RealizedPayload = Omit<RealizedSummary, 'trades'>;
export type PerformanceReply =
	| { ok: true; part: 'realized'; realized: RealizedPayload }
	| { ok: true; part: 'bench'; bench: BenchResult }
	| { ok: false; part: 'realized' | 'bench' | null };

export const PERFORMANCE_URL = '/portfolio/performance';
