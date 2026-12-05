import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BUY_PLAN_WARN } from '$lib/schemas';
import { BODY_MD_DESCRIPTION, BUY_PLAN_META_DESCRIPTION } from './reports';

describe('upsert_report body_md 설명 (R-FMT-14, DESIGN §3-8)', () => {
	it('규약 이름과 블록 이름이 들어 있다', () => {
		for (const s of ['R-FMT-14', ':::flow', ':::kpi', ':::tranche', 'WARNING', '[[매수', '- [ ]'])
			expect(BODY_MD_DESCRIPTION).toContain(s);
		expect(BODY_MD_DESCRIPTION).toContain('자동 배지 없음');
	});
	it('상세 화면 자동 시각화 패턴(t478)을 적는다 — 새 문법이 아니라 평범한 마크다운', () => {
		for (const s of [
			'세로 단계 흐름',
			'흐름 마디',
			'카드',
			'타임라인',
			'2열 비교',
			'요점 카드',
			'새 문법 아님'
		])
			expect(BODY_MD_DESCRIPTION).toContain(s);
	});
	it(':::flow 분기 흐름도(t479): 끝 갈래 `(끝)`·합류·마름모를 적는다(기존 문법 그대로, 표시만 바뀜)', () => {
		for (const s of [' (끝)', '마름모 분기', '합류', '흐름도(SVG)', '갈래 3개 이하'])
			expect(BODY_MD_DESCRIPTION).toContain(s);
	});
	it('생성 문서에도 반영돼 있다(pnpm docs:mcp-tools)', () => {
		const doc = readFileSync(
			new URL('../../../../../docs/mcp-tools.generated.md', import.meta.url),
			'utf8'
		);
		expect(doc).toContain('R-FMT-14');
		expect(doc).toContain('마름모 분기');
	});
});

describe('upsert_report meta 설명: buy_plan BP-W 목록 (O-6)', () => {
	it('모든 BP-W ID가 설명과 생성 문서에 있다(상수에서 생성 → 어긋나지 않음)', () => {
		const doc = readFileSync(
			new URL('../../../../../docs/mcp-tools.generated.md', import.meta.url),
			'utf8'
		);
		for (const id of Object.keys(BUY_PLAN_WARN)) {
			expect(BUY_PLAN_META_DESCRIPTION).toContain(id);
			expect(doc).toContain(id);
		}
		expect(BUY_PLAN_META_DESCRIPTION).toContain('저장을 막지 않');
	});
});
