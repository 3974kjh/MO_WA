/**
 * IP-1 투자원칙 조항 ID (코드 상수, 새 테이블 없음 — PM이 전한 사용자 결정 2026-11-30 11:33 KST).
 *
 * 원칙 본문은 `reports`(kind=principles, slug=trading-rules)에 있고 사용자 소유다(rules.md D8). 이 파일은
 * 본문을 복제하지 않고, 매수 계획서 점검(WARN)이 어느 조항을 가리키는지만 이름 붙인다.
 * `since`는 그 조항이 처음 들어간 개정일이다(8~12절은 2026-10-12, 8절 시장관 일치 점검은 2026-10-28).
 * 원칙이 개정돼 조항 번호가 바뀌면 이 표를 같이 고친다(자동 동기화 없음).
 */
export const PRINCIPLES_KEY = { kind: 'principles', slug: 'trading-rules' } as const;

export const PRINCIPLE_CLAUSES = {
	'TR-08-PLAN-FIELDS': { section: 8, since: '2026-10-12', title: '매수 계획서 필수 항목' },
	'TR-08-MARKET-VIEW': { section: 8, since: '2026-10-28', title: '시장관 일치 점검' },
	'TR-09-TRANCHE-SHAPE': { section: 9, since: '2026-10-12', title: '회차별 비중' },
	'TR-09-TRANCHE-GATE': { section: 9, since: '2026-10-12', title: '회차 집행 조건' },
	'TR-09-NO-MERGE': { section: 9, since: '2026-10-12', title: '앞당기기·회차 합치기 금지' },
	'TR-12-STOP-LINE': { section: 12, since: '2026-10-12', title: '가격 손절선' },
	'TR-12-THESIS-BREAK': { section: 12, since: '2026-10-12', title: '논지가 깨지는 신호' }
} as const;

export type PrincipleClauseId = keyof typeof PRINCIPLE_CLAUSES;

/** 12절 가격 손절선 기준(원칙 원문 표기 "(제안)") — 점검 문구에만 쓰고 값을 채우지 않는다 */
export const SUGGESTED_STOP_PCT = { long: -20, short: -8 } as const;
