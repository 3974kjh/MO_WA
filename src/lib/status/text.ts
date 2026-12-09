/**
 * B2 현황판 문구(홈 번들에 넣지 않는다: 지연 로드되는 DataStatus 청크와 시험에서만 쓴다).
 * 판정은 model.ts, 여기는 보여 줄 말만 만든다. 시각은 KST.
 */
import type { HomeStatusBlock, QualityMark, StatusLine, StatusState } from './model';

export const LINE_LABEL: Record<StatusLine['key'], string> = {
	briefing: '오늘 브리핑',
	feed: '시세 피드',
	realestate: '부동산 동기화'
};

export const STATE_WORD: Record<StatusState, string> = {
	arrived: '도착',
	partial: '일부 도착',
	waiting: '대기 중',
	late: '늦음',
	failed: '실패',
	none: '예정 없음'
};

const KST_TIME = new Intl.DateTimeFormat('ko-KR', {
	timeZone: 'Asia/Seoul',
	hour: '2-digit',
	minute: '2-digit',
	hourCycle: 'h23'
});
const KST_DATE = new Intl.DateTimeFormat('ko-KR', {
	timeZone: 'Asia/Seoul',
	month: 'numeric',
	day: 'numeric'
});

/** '18:21' (KST). 잘못된 값은 빈 문자열. */
export function timeText(iso: string | null): string {
	if (!iso) return '';
	const ms = Date.parse(iso);
	return Number.isNaN(ms) ? '' : KST_TIME.format(ms);
}

/** '12/9 18:21' (KST) */
export function dateTimeText(iso: string | null): string {
	if (!iso) return '';
	const ms = Date.parse(iso);
	if (Number.isNaN(ms)) return '';
	return `${KST_DATE.format(ms).replace(/\.\s*/g, '/').replace(/\/$/, '')} ${KST_TIME.format(ms)}`;
}

/** 대체·추정 항목 한 줄: '대체값 GOOGL·QBTS (출처 yahoo_chart)' / '추정값 SGOV'. 출처가 여럿이면 모두. */
export function marksText(marks: readonly QualityMark[]): string[] {
	const out: string[] = [];
	for (const q of ['fallback', 'estimated'] as const) {
		const ms = marks.filter((m) => m.q === q);
		if (ms.length === 0) continue;
		const srcs = [...new Set(ms.map((m) => m.s).filter((s): s is string => !!s))];
		out.push(
			`${q === 'fallback' ? '대체값' : '추정값'} ${ms.map((m) => m.k).join('·')}${
				srcs.length ? ` (출처 ${srcs.join(', ')})` : ''
			}`
		);
	}
	return out;
}

/** 줄 아래 보조 문장들(건수·대체값·실패 이유·메모·마지막 도착). 비어 있으면 []. */
export function lineDetails(line: StatusLine): string[] {
	const out: string[] = [];
	if (line.counts) {
		out.push(
			line.key === 'feed'
				? `가격 ${line.counts.done}/${line.counts.total}종목`
				: `${line.counts.done}/${line.counts.total} 완료`
		);
	}
	if (line.inProgress && line.state !== 'arrived') out.push('동기화가 진행 중이에요');
	out.push(...marksText(line.marks));
	for (const i of line.issues) {
		const rules = i.rules.length ? ` (${i.rules.join(', ')})` : '';
		if (i.kind === 'rejected') out.push(`피드가 거부됐어요 ${i.n}건${rules}`);
		else if (i.kind === 'error') out.push(`호출 오류 ${i.n}건${rules}`);
		else if (i.kind === 'incomplete') out.push('시작했지만 완료 표시가 없어요');
		else out.push(`자산 기록은 실패했어요${rules}`);
	}
	// B4: 피드 뒤 감시가·목표가 알림 수(옛 요약은 표시 안 함)
	if (typeof line.alerts === 'number') out.push(`오늘 알림 ${line.alerts}건`);
	for (const n of line.notes) out.push(`메모: ${n}`);
	if (!line.at && line.last) out.push(`마지막 도착 ${dateTimeText(line.last)}`);
	return out;
}

/** 줄 오른쪽 짧은 값: 도착 시각, 아니면 상태만. */
export function lineTrail(line: StatusLine): string {
	return line.at ? timeText(line.at) : '';
}

/** 접힌 한 줄 요약: '오늘 데이터 2/3 도착 · 시세 늦음 · 대체값 2 · 추정값 1' */
export function summaryText(b: HomeStatusBlock): string {
	const { arrived, total } = b.summary;
	if (total === 0) return '오늘 도착 예정인 데이터가 없어요';
	const parts = [`오늘 데이터 ${arrived}/${total} 도착`];
	const bad = b.lines.find((l) => l.state === 'failed') ?? b.lines.find((l) => l.state === 'late');
	if (bad) parts.push(`${LINE_LABEL[bad.key].replace('오늘 ', '')} ${STATE_WORD[bad.state]}`);
	// 대체값(다른 출처의 실제 값)과 추정값은 뜻이 달라 따로 센다(B2 리뷰 Nit-3)
	const marks = b.lines.flatMap((l) => l.marks);
	const fb = marks.filter((m) => m.q === 'fallback').length;
	const est = marks.length - fb;
	if (fb > 0) parts.push(`대체값 ${fb}`);
	if (est > 0) parts.push(`추정값 ${est}`);
	return parts.join(' · ');
}
