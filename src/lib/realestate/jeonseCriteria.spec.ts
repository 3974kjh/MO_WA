import { describe, expect, it } from 'vitest';
import {
	DEFAULT_JEONSE_CRITERIA,
	readJeonseCriteria,
	summarizeJeonseCriteria
} from './jeonseCriteria';
import { parseRealestateQuery, realestateHref } from './view';

describe('전세 기준 기본값·검증', () => {
	it('기본값은 서울, 4억 이하, 세대수·평형 제한 없음', () => {
		expect(DEFAULT_JEONSE_CRITERIA.max_deposit_man).toBe(40000);
		expect(DEFAULT_JEONSE_CRITERIA.regions).toEqual([{ sido: '서울특별시', sigungu: [] }]);
		expect(DEFAULT_JEONSE_CRITERIA.min_households).toBeNull();
		expect(summarizeJeonseCriteria(DEFAULT_JEONSE_CRITERIA)).toBe('서울 · 4억 이하');
	});
	it('모양이 틀린 값은 null(기본값 취급)', () => {
		expect(readJeonseCriteria({ version: 1, max_deposit_man: '4억', regions: [] })).toBeNull();
		expect(
			readJeonseCriteria({
				version: 1,
				max_deposit_man: 30000,
				regions: [{ sido: '서울특별시', sigungu: [] }]
			})
		).toMatchObject({ max_deposit_man: 30000, min_households: null });
	});
});

describe('?deal= 주소 규칙', () => {
	it('deal=jeonse 만 전세, 그 밖은 매매', () => {
		expect(parseRealestateQuery(new URLSearchParams('tab=watch&deal=jeonse')).deal).toBe('jeonse');
		expect(parseRealestateQuery(new URLSearchParams('tab=watch')).deal).toBe('sale');
		expect(parseRealestateQuery(new URLSearchParams('tab=map&deal=wolse')).deal).toBe('sale');
	});
	it('링크는 전세일 때만 deal=jeonse 를 붙인다', () => {
		expect(realestateHref('/realestate', 'map', { deal: 'jeonse' })).toBe(
			'/realestate?tab=map&deal=jeonse'
		);
		expect(realestateHref('/realestate', 'watch', { deal: 'sale' })).toBe('/realestate?tab=watch');
	});
});
