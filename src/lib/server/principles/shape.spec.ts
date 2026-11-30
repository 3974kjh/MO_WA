import { describe, expect, it } from 'vitest';
import { FIXTURE_PRINCIPLES_OLD } from '$lib/fixtures/principles';
import { renderPlainText } from '$lib/server/markdown/plainText';
import { renderReport } from '$lib/server/markdown/render';
import { profileAppendix, shapePrinciplesDoc } from './shape';

const tags = (h: string, t: string) => [
	(h.match(new RegExp(`<${t}[\\s>]`, 'g')) ?? []).length,
	(h.match(new RegExp(`</${t}>`, 'g')) ?? []).length
];
const balanced = (h: string) =>
	['ul', 'ol', 'li', 'p', 'blockquote', 'details', 'pre'].every((t) => {
		const [o, c] = tags(h, t);
		return o === c;
	});

describe('IP-1 본문 절 나누기(렌더 캐시 조각, 새 태그 없음)', () => {
	it('렌더 캐시: sec-1~12 + 부록, 조각마다 태그 균형, h2는 조각 밖으로', () => {
		const doc = shapePrinciplesDoc(renderReport(FIXTURE_PRINCIPLES_OLD), { changed: ['8'] });
		expect(doc.plain).toBe(false);
		expect(doc.sections.map((s) => s.id)).toEqual([
			...Array.from({ length: 12 }, (_, i) => `sec-${i + 1}`),
			'appendix-profile'
		]);
		expect(doc.memo).not.toBeNull();
		for (const s of doc.sections) {
			expect(s.body.a).not.toMatch(/<h2/);
			expect(balanced(s.body.a)).toBe(true);
		}
		expect(doc.sections.find((s) => s.id === 'sec-8')?.changed).toBe(true);
		expect(doc.sections.find((s) => s.id === 'sec-1')).toMatchObject({
			title: '투자 철학 (기본 전제)',
			short: '투자 철학',
			n: 1
		});
	});
	it('중첩(인용) 안의 h2는 자르지 않음, 이모지는 글자만 지움', () => {
		const html =
			'<blockquote>\n<h2 id="h-x">안쪽</h2>\n</blockquote>\n<h2 id="h-1">1. 가 📌</h2>\n<p>본문 📜</p>\n';
		const doc = shapePrinciplesDoc({ a: html, b: '', hasSplit: false, toc: [] } as never);
		expect(doc.sections.map((s) => s.id)).toEqual(['sec-1']);
		expect(doc.memo?.body.a).toContain('안쪽');
		expect(doc.sections[0].title).toBe('가');
		expect(doc.sections[0].body.a).toBe('<p>본문 </p>\n');
	});
	it('평문 대체(캐시 없음): `<p>## ` 경계로 나누고 문서 제목 줄은 뺌', () => {
		const doc = shapePrinciplesDoc(renderPlainText(FIXTURE_PRINCIPLES_OLD));
		expect(doc.plain).toBe(true);
		expect(doc.sections.map((s) => s.id).slice(0, 3)).toEqual(['sec-1', 'sec-2', 'sec-3']);
		expect(doc.sections.at(-1)?.id).toBe('appendix-profile');
		expect(doc.memo?.body.a).not.toContain('# 나의');
		for (const s of doc.sections) expect(balanced(s.body.a)).toBe(true);
	});
	it('부록: 매매일지 템플릿 하위 제목부터는 뺌(캐시·평문 모두)', () => {
		for (const r of [
			renderReport(FIXTURE_PRINCIPLES_OLD),
			renderPlainText(FIXTURE_PRINCIPLES_OLD)
		]) {
			const a = profileAppendix(shapePrinciplesDoc(r));
			expect(a?.id).toBe('appendix-profile');
			expect(a?.body.a).toContain('성향');
			expect(a?.body.a).not.toContain('매매일지 템플릿');
			expect(a?.body.a).not.toContain('부록에서는 빠지는');
		}
	});
	it('번호 절 중복 → 뒤의 것은 part-k(앵커 중복 없음)', () => {
		const doc = shapePrinciplesDoc(renderReport('## 1. a\nx\n\n## 1. b\ny'));
		expect(doc.sections.map((s) => s.id)).toEqual(['sec-1', 'part-2']);
	});
});

describe('IP-1 조각 재sanitize는 결과를 바꾸지 않음', () => {
	it('렌더 캐시 조각을 이어 붙이면 원래 본문(h2·h3 id 제외)과 같은 블록들', () => {
		const r = renderReport(FIXTURE_PRINCIPLES_OLD);
		const doc = shapePrinciplesDoc(r);
		const joined = [doc.memo?.body.a ?? '', ...doc.sections.map((s) => s.body.a)].join('');
		// 재sanitize는 id 속성을 받지 않는다(스키마) → h3 앵커 id만 빠지고 나머지는 같아야 한다. 이 화면 앵커는 절 래퍼가 맡는다
		const stripped = String(r.a)
			.replace(/<h2\b[^>]*>[\s\S]*?<\/h2>\n?/g, '')
			.replace(/<h3 id="[^"]*">/g, '<h3>');
		expect(joined.replace(/\s+/g, '')).toBe(stripped.replace(/\s+/g, ''));
	});
});
