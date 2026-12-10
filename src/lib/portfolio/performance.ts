/** B5 성과 API(/portfolio/performance) 응답 모양. 서버·지연 청크가 같이 쓰는 타입만 둔다. */
import type { BenchResult } from '$lib/dashboard/benchmark';
import type { RealizedSummary } from './realized';

/** truncatedAt: 매도 일지가 이 건수를 넘어 최근 이만큼만 계산했을 때만 있다 */
export type RealizedPayload = Omit<RealizedSummary, 'trades'> & { truncatedAt?: number };
export type PerformanceReply =
	| { ok: true; part: 'realized'; realized: RealizedPayload }
	| { ok: true; part: 'bench'; bench: BenchResult }
	| { ok: false; part: 'realized' | 'bench' | null };

/** 실현손익이 읽는 매도 일지 최대 건수(최근 순). 넘으면 응답의 truncatedAt에 이 값이 실린다 */
export const SELL_ROWS_LIMIT = 5000;
export const PERFORMANCE_URL = '/portfolio/performance';
