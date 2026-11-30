import { describe, expect, it } from 'vitest';
import {
	SPLIT_B_PRE_KEY,
	SPLIT_B_PRE_TITLE,
	boldParts,
	changedSectionKeys,
	changedSectionsLine,
	charCount,
	memoInfo,
	readMinutes,
	sectionKey,
	shortTitle,
	splitMdSections,
	stripEmoji,
	titleWithoutNumber
} from './doc';

describe('IP-1 원칙 본문 구조(순수 함수)', () => {
	it('목차 짧은 이름: 번호·끝 괄호·이모지 제거', () => {
		expect(shortTitle('1. 투자 철학 (기본 전제)')).toBe('투자 철학');
		expect(shortTitle('📌 12. 손절 (논리 + 가격)')).toBe('손절');
		expect(shortTitle('투자 성향 분석')).toBe('투자 성향 분석');
		expect(titleWithoutNumber('8. 매수 계획서 (종목별 필수)')).toBe('매수 계획서 (종목별 필수)');
		expect(stripEmoji('📜 원칙')).toBe('원칙');
	});
	it('L-1: 장식 이모지는 제목 맨 앞에서만, 의미 기호(✅ ❌ ⚠ …)는 남김', () => {
		expect(stripEmoji('📜📌 원칙')).toBe('원칙');
		expect(stripEmoji('원칙 📌')).toBe('원칙 📌');
		expect(stripEmoji('✅ 분할 매수')).toBe('✅ 분할 매수');
		expect(stripEmoji('❌ 몰빵 매수')).toBe('❌ 몰빵 매수');
		expect(stripEmoji('⚠️ 주의')).toBe('⚠️ 주의');
		expect(stripEmoji('✅ 분할 매수')).not.toBe(stripEmoji('❌ 몰빵 매수'));
		expect(stripEmoji('본문 ➡ ↗ ↘ © ® ™ ☑')).toBe('본문 ➡ ↗ ↘ © ® ™ ☑');
	});
	it('`## ` 절 나누기: 코드 블록 안 `## `·`###`는 절이 아님', () => {
		const md = '# T\n> memo\n## 1. A\nx\n```\n## not\n```\n### sub\n## 투자 성향 분석\ny';
		const r = splitMdSections(md);
		expect(r.pre).toBe('# T\n> memo');
		expect(r.sections.map((s) => [s.key, s.n])).toEqual([
			['1', 1],
			['투자 성향 분석', null]
		]);
		expect(r.sections[0].text).toContain('## not');
	});
	it('바뀐 절: 공백만 다르면 같음, 번호 절만 비교, 없는 절은 바뀜', () => {
		const a = '## 1. A\n- x  y\n## 2. B\nz\n## 3. C\nq\n## 부록\nk';
		const b = '## 1. A\n\n- x y\n## 2. B\nZ\n## 부록\nother';
		expect(changedSectionKeys(a, b)).toEqual(['2', '3']);
		expect(changedSectionKeys(a, a)).toEqual([]);
	});
	it('후속 3 리뷰 Info-2: B H1 줄 범위(bHead)를 주면 B 머리말은 따로 비교(앞 A 절에 섞이지 않음)', () => {
		const md = (pre: string) =>
			`# A. 요약\n머리\n## 1. 첫 절\n하나\n# B. 상세 근거\n${pre}\n## 2. 근거\n둘`;
		const head = () => ({ start: 4, end: 5 });
		const r = splitMdSections(md('B 머리말'), head());
		expect(r.sections.map((s) => [s.key, s.n])).toEqual([
			['1', 1],
			[SPLIT_B_PRE_KEY, null],
			['2', 2]
		]);
		expect(r.sections[0].text).not.toContain('B 머리말');
		expect(r.sections[0].text).not.toContain('# B.');
		expect(r.sections[1].title).toBe(SPLIT_B_PRE_TITLE);
		expect(changedSectionKeys(md('B 머리말'), md('B 머리말 고침'), head)).toEqual([
			SPLIT_B_PRE_KEY
		]);
		expect(changedSectionKeys(md('B  머리말'), md('B 머리말'), head)).toEqual([]);
		// bHead가 없으면(분리 아님) 예전처럼 앞 절 본문
		expect(splitMdSections(md('x')).sections.map((s) => s.key)).toEqual(['1', '2']);
		// setext(2줄) 제목: 두 줄 다 버림
		const se = '# A. 요약\n## 1. a\nx\nB. 상세\n=====\n머리\n## 2. b';
		const r2 = splitMdSections(se, { start: 3, end: 5 });
		expect(r2.sections.map((s) => [s.key, s.text])).toEqual([
			['1', 'x'],
			[SPLIT_B_PRE_KEY, '머리'],
			['2', '']
		]);
	});
	it('F3-4 Info-1: 예약 키는 제목에서 나온 키와 겹치지 않는다(분리 문서에 `## B. 상세 근거`를 써도)', () => {
		expect(SPLIT_B_PRE_KEY).not.toBe(SPLIT_B_PRE_KEY.trim());
		expect(sectionKey(SPLIT_B_PRE_KEY).key).not.toBe(SPLIT_B_PRE_KEY);
		const md = (body: string) =>
			`# A. 요약\n## 1. x\na\n# B. 상세 근거\n머리\n## B. 상세 근거\n${body}`;
		const head = () => ({ start: 3, end: 4 });
		const keys = splitMdSections(md('본문1'), head()).sections.map((s) => s.key);
		expect(new Set(keys).size).toBe(keys.length);
		// 사용자 절(번호 없음)만 바뀌면 머리말 절은 바뀜이 아니다
		expect(changedSectionKeys(md('본문2'), md('본문1'), head)).toEqual([]);
	});
	it('개정 메모 요약(날짜·줄 수), 메모 없으면 null', () => {
		expect(memoInfo('# T\n\n> **개정: 2026-10-12**\n> - a\n> - b\n## 1. x')).toEqual({
			date: '2026-10-12',
			lines: 3
		});
		expect(memoInfo('# T\n## 1. x')).toBeNull();
	});
	it('글자 수·읽기 분·굵게 조각', () => {
		expect(charCount('가나다')).toBe(3);
		expect(readMinutes(4394)).toBe(9);
		expect(readMinutes(10)).toBe(1);
		expect(boldParts('a **b** c')).toEqual([
			{ t: 'a ', b: false },
			{ t: 'b', b: true },
			{ t: ' c', b: false }
		]);
	});
});

describe('L-2·Info-6: 제목→키는 한 함수(sectionKey)', () => {
	it('제목 앞 장식 이모지가 있어도 바뀐 절에 잡힘', () => {
		expect(changedSectionKeys('## 📌 3. a\nx', '## 📌 3. a\ny')).toEqual(['3']);
	});
	it('앞의 의미 기호는 번호 찾기에서만 건너뛰고 제목에는 남김', () => {
		expect(sectionKey('✅ 9. 분할매수')).toEqual({ n: 9, key: '9' });
		expect(sectionKey('⚠️ 12. 손절')).toEqual({ n: 12, key: '12' });
		expect(sectionKey('📌 ✅ 9. 분할매수')).toEqual({ n: 9, key: '9' });
		expect(sectionKey('✅ 허용 목록')).toEqual({ n: null, key: '✅ 허용 목록' });
		expect(titleWithoutNumber('✅ 9. 분할매수 (혼합식)')).toBe('✅ 분할매수 (혼합식)');
		expect(shortTitle('✅ 9. 분할매수 (혼합식)')).toBe('✅ 분할매수');
		expect(changedSectionKeys('## ✅ 9. a\nx', '## ✅ 9. a\ny')).toEqual(['9']);
	});
});

describe('Info-2: summary 없을 때 바뀐 절 한 줄', () => {
	const secs = Array.from({ length: 12 }, (_, i) => ({
		id: `sec-${i + 1}`,
		n: i + 1,
		short: [
			'투자 철학',
			'자산 배분',
			'종목 선정',
			'분석',
			'밸류에이션',
			'리스크',
			'포트폴리오',
			'매수 계획서',
			'분할 매수',
			'보유',
			'매도',
			'손절'
		][i]
	}));
	it('1개: 본문 제목 그대로, 첫 절로 링크', () => {
		expect(changedSectionsLine(['8'], secs)).toEqual({
			text: '바뀐 절: 8절 매수 계획서',
			first: 8
		});
	});
	it('3개: · 로 잇고 줄이지 않음, 링크는 첫 절', () => {
		expect(changedSectionsLine(['2', '8', '12'], secs)).toEqual({
			text: '바뀐 절: 2절 자산 배분·8절 매수 계획서·12절 손절',
			first: 2
		});
	});
	it('4개 이상: 앞 3개 + 외 n개', () => {
		expect(changedSectionsLine(['1', '2', '3', '4'], secs)?.text).toBe(
			'바뀐 절: 1절 투자 철학·2절 자산 배분·3절 종목 선정 외 1개'
		);
		expect(changedSectionsLine(['1', '2', '3', '4', '5', '6'], secs)?.text).toBe(
			'바뀐 절: 1절 투자 철학·2절 자산 배분·3절 종목 선정 외 3개'
		);
	});
	it('바뀐 절 없음·본문에 없는 키만 → null(카드 숨김)', () => {
		expect(changedSectionsLine([], secs)).toBeNull();
		expect(changedSectionsLine(['99'], secs)).toBeNull();
	});
});
