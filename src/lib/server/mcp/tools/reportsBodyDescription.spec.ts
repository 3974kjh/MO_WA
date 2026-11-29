import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BODY_MD_DESCRIPTION } from './reports';

describe('upsert_report body_md 설명 (R-FMT-14, DESIGN §3-8)', () => {
	it('규약 이름과 블록 이름이 들어 있다', () => {
		for (const s of ['R-FMT-14', ':::flow', ':::kpi', ':::tranche', 'WARNING', '[[매수', '- [ ]'])
			expect(BODY_MD_DESCRIPTION).toContain(s);
		expect(BODY_MD_DESCRIPTION).toContain('자동 배지 없음');
	});
	it('생성 문서에도 반영돼 있다(pnpm docs:mcp-tools)', () => {
		const doc = readFileSync(
			new URL('../../../../../docs/mcp-tools.generated.md', import.meta.url),
			'utf8'
		);
		expect(doc).toContain('R-FMT-14');
	});
});
