import { describe, expect, it } from 'vitest';
import { changedSectionKeys, SPLIT_B_PRE_TITLE } from '$lib/principles/doc';
import { renderReport } from '$lib/server/markdown/render';
import { bHeadOf } from './mdParts';
import { shapePrinciplesDoc } from './shape';

// 코드 리뷰 F3-4 Nit-2(evidence/f34-bpre.txt, specs/pcrbf34.spec.ts)의 110가지 H1 형태
const A_FORMS = [
	'# A. 요약',
	'#  A. 요약',
	'   # A. 요약',
	'# **A.** 요약',
	'A. 요약\n=====',
	'# A) 요약',
	'# A.요약',
	'# A . 요약',
	'# A. 요약 #',
	'# 🅰 A. 요약'
];
const B_FORMS = [
	'# B. 상세 근거',
	'#  B. 상세',
	'   # B. 상세',
	'# **B.** 상세',
	'B. 상세\n=====',
	'# B) 상세',
	'# B.상세',
	'# B . 상세',
	'# B. 상세 #',
	'#\tB. 상세',
	'# _B._ 상세'
];

describe('bHeadOf: A/B 분리 판정이 렌더러와 같다(F3-4 Nit-2)', () => {
	it('110가지 H1 형태: 분리 여부가 renderReport().hasSplit과 같고, 머리말만 바꾸면 그 절(part-2)만 바뀜', () => {
		const bad: string[] = [];
		for (const af of A_FORMS)
			for (const bf of B_FORMS) {
				const mk = (pre: string) =>
					`${af}\n\n## 1. 첫 절\n\nA본문\n\n${bf}\n\n${pre}\n\n## 2. 둘째\n\nB본문\n`;
				const m1 = mk('머리말 하나');
				const m2 = mk('머리말 둘');
				const split = renderReport(m1).hasSplit;
				const ch = changedSectionKeys(m2, m1, bHeadOf);
				const d = shapePrinciplesDoc(renderReport(m2), { changed: ch });
				const marked = d.sections.filter((s) => s.changed).map((s) => s.id);
				const bPre = d.sections.find((s) => s.title === SPLIT_B_PRE_TITLE);
				const ok =
					(bHeadOf(m1) !== null) === split &&
					(split ? bPre?.changed === true && marked.length === 1 : marked.length <= 1);
				if (!ok)
					bad.push(`${JSON.stringify(af)} | ${JSON.stringify(bf)} split=${split} marked=${marked}`);
			}
		expect(bad).toEqual([]);
	});
	it('블록 안 H1(닫힌 컨테이너·인용·목록·코드)은 표식이 아니다 — 닫히지 않은 리치 블록 안은 최상위(렌더러 M-1)', () => {
		const cases = [
			'# A. 요약\n\n::: callout\n# B. x\n:::\n\n## 1. a',
			'# A. 요약\n\n::: details 더\n# B. x\n:::\n',
			'# A. 요약\n\n> # B. x\n',
			'# A. 요약\n\n- # B. x\n',
			'# A. 요약\n\n```\n# B. x\n```\n',
			'# A. 요약\n\n    # B. x\n',
			'# A. 요약\n\n::: flow 흐름\n# B. x\n\n## 1. a',
			'# A. 요약\n\n# B. 상세\n\n머리\n',
			'# B. 먼저\n\n# A. 다음\n\n## 1. a',
			'# 제목\n\n# B. x\n'
		];
		for (const md of cases)
			expect(bHeadOf(md) !== null, JSON.stringify(md)).toBe(renderReport(md).hasSplit);
	});
	it('줄 범위: ATX는 한 줄, setext는 밑줄까지(\\r\\n도 같은 줄 번호)', () => {
		expect(bHeadOf('# A. a\n\n## 1. x\n\n# B. b\n\ny')).toEqual({ start: 4, end: 5 });
		expect(bHeadOf('# A. a\n\nB. b\n===\n\ny')).toEqual({ start: 2, end: 4 });
		expect(bHeadOf('# A. a\r\n\r\n# B. b\r\n')).toEqual({ start: 2, end: 3 });
		expect(bHeadOf('## 1. a\n\n# B. b')).toBeNull();
	});
});
