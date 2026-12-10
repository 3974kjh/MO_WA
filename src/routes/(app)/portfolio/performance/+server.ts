import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { forUser } from '$lib/server/repo';
import { requireUser } from '$lib/server/web/requireUser';
import {
	listBenchRows,
	listEstimatedFxDates,
	listSellEntries,
	listUsdkrwOnDates
} from '$lib/server/repo/performance.repo';
import { summarizeRealized } from '$lib/portfolio/realized';
import {
	SELL_ROWS_LIMIT,
	type PerformanceReply,
	type RealizedPayload
} from '$lib/portfolio/performance';
import { computeBenchmark } from '$lib/dashboard/benchmark';

/** 월별 막대는 최근 12개월만 보낸다(포트폴리오 화면에 다 그리지 않는다). */
const MONTHS_MAX = 12;

const HEADERS = { 'cache-control': 'private, no-store' } as const;

/**
 * 성과 카드 둘이 쓰는 읽기 전용 GET(?part=realized | bench). 포트폴리오·홈 load에는 넣지 않고,
 * 지연 청크가 열릴 때만 부른다(홈·포트폴리오 첫 응답과 CPU를 늘리지 않음). DB 쓰기 없음.
 * 오류 원문은 응답에 싣지 않는다.
 */
export const GET: RequestHandler = async ({ url, locals }) => {
	const user = requireUser(locals.user);
	const part = url.searchParams.get('part');
	if (part !== 'realized' && part !== 'bench') {
		return json({ ok: false, part: null } satisfies PerformanceReply, {
			status: 400,
			headers: HEADERS
		});
	}
	const repo = forUser(locals.supabase, user.id);
	const fail = () =>
		json({ ok: false, part } satisfies PerformanceReply, { status: 503, headers: HEADERS });
	try {
		if (part === 'bench') {
			const rows = await listBenchRows(repo);
			if (rows.error) {
				console.error('[performance] bench read failed');
				return fail();
			}
			return json(
				{ ok: true, part, bench: computeBenchmark(rows.data) } satisfies PerformanceReply,
				{
					headers: HEADERS
				}
			);
		}
		const sells = await listSellEntries(repo);
		if (sells.error) {
			console.error('[performance] sells read failed');
			return fail();
		}
		const usdDates = [
			...new Set(sells.data.filter((s) => s.currency === 'USD').map((s) => s.entry_date))
		];
		// B5 리뷰 M-1: 환율 값과 그날 추정 표시를 같이 읽는다. 추정 여부를 못 읽으면 환산하지 않는 쪽으로 실패(503)
		const [fx, est] = await Promise.all([
			listUsdkrwOnDates(repo, usdDates),
			listEstimatedFxDates(repo, usdDates)
		]);
		if (fx.error || est.error) {
			console.error('[performance] fx read failed');
			return fail();
		}
		const { trades: _trades, ...rest } = summarizeRealized(sells.data, fx.data, est.data);
		void _trades;
		const realized: RealizedPayload = {
			...rest,
			months: rest.months.slice(-MONTHS_MAX),
			...(sells.truncated ? { truncatedAt: SELL_ROWS_LIMIT } : {})
		};
		return json({ ok: true, part, realized } satisfies PerformanceReply, { headers: HEADERS });
	} catch {
		console.error('[performance] failed');
		return fail();
	}
};
