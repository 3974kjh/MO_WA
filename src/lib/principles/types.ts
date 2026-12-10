/** IP-1 `/principles` 화면 데이터 타입(서버 load → 화면). 본문 원문(body_md)은 싣지 않는다. */
import type { SanitizedHtml } from '$lib/markdown/types';

/** ReportView에 그대로 넘기는 조각(sanitize된 렌더 캐시를 최상위 블록 경계에서만 자른 것) */
export type HtmlChunk = { a: SanitizedHtml; b: SanitizedHtml; hasSplit: false };

export type PrincipleSectionView = {
	/** 앵커: sec-n · appendix-profile · part-k */
	id: string;
	kind: 'sec' | 'appendix' | 'other';
	n: number | null;
	/** 화면 제목(번호 뺀 것) · 목차 이름 */
	title: string;
	short: string;
	body: HtmlChunk;
	/** 지난 판 보기에서 현행과 다른 절(§27-4) */
	changed: boolean;
};

export type PrincipleDocView = {
	memo: { body: HtmlChunk; date: string | null; lines: number } | null;
	sections: PrincipleSectionView[];
	/** 렌더 캐시가 없어 평문 대체로 보이는지(§27-7 '서식 적용 전 화면이에요') */
	plain: boolean;
	truncated: boolean;
};

export type PrincipleVersionItem = {
	report_date: string;
	version: number;
	title: string;
	summary: string | null;
	/** 원문을 읽은 판만(현행·선택·직전·부록 후보). 못 읽었으면 null → 화면에서 숨김 */
	chars: number | null;
	isCurrent: boolean;
};

/** `/principles` load 결과(화면 데이터). dev 시안 경로도 같은 모양을 쓴다 */
export type PrinciplesPageData = {
	state: 'ok' | 'empty' | 'error';
	error: string | null;
	isCurrent: boolean;
	current: PrincipleVersionItem | null;
	selected: PrincipleVersionItem | null;
	history: PrincipleVersionItem[];
	doc: PrincipleDocView | null;
	appendix: { fromDate: string; section: PrincipleSectionView; plain: boolean } | null;
	/** 현행 판이 직전 판과 다른 절 키(sectionKey) */
	changedFromPrev: string[];
	/** B7: 최근 90일 확정 복기에서 조항별 '어김' 횟수(읽기 실패·마이그레이션 전이면 없음 → 카드 숨김) */
	principleStats?: PrincipleStats | null;
};

export type PrincipleStats = {
	/** 집계 시작일(KST, 포함) */
	since: string;
	/** 확정 복기 수(어김 없음 포함) */
	reviewed: number;
	/** 읽기 상한(900건)에 닿아 일부만 셌는지 */
	truncated: boolean;
	rows: Array<{ id: string; section: number; title: string; broken: number }>;
};
