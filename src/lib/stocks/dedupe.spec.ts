import { describe, expect, it } from 'vitest';
import { dropMigratedDuplicates, notionIdOf } from './dedupe';

const ID = '0a1b2c3d4e5f40718293a4b5c6d7e8f9';
describe('묶음 5: 이관 중복 종목분석 숨김(GOOGL googl · googl-2026-11-20)', () => {
	it('notion id: notion: 접두·URL·하이픈 UUID 모두 같은 32자리', () => {
		expect(notionIdOf(`notion:${ID}`)).toBe(ID);
		expect(notionIdOf(`https://www.notion.so/x-${ID}`)).toBe(ID);
		expect(notionIdOf('0a1b2c3d-4e5f-4071-8293-a4b5c6d7e8f9')).toBe(ID);
		expect(notionIdOf('https://www.notion.so/short')).toBeNull();
		expect(notionIdOf(null)).toBeNull();
		expect(notionIdOf(42)).toBeNull();
	});
	it('같은 원문을 이어받은 행이 있으면 가져오기 원본을 숨기고 이어받은 행을 남긴다', () => {
		const rows = [
			{
				id: 'old',
				slug: 'googl',
				notion_url: `https://www.notion.so/GOOGL-${ID}`,
				migrated_from: null
			},
			{ id: 'new', slug: 'googl-2026-11-20', notion_url: null, migrated_from: `notion:${ID}` },
			{
				id: 'other',
				slug: 'googl-005380',
				notion_url: 'https://www.notion.so/a-0123456789abcdef0123456789abcdef',
				migrated_from: null
			}
		];
		expect(dropMigratedDuplicates(rows).map((r) => r.id)).toEqual(['new', 'other']);
	});
	it('이어받은 행이 목록에 없으면(다른 종목 화면) 원본을 그대로 보인다', () => {
		const rows = [{ id: 'old', notion_url: `https://www.notion.so/${ID}`, migrated_from: null }];
		expect(dropMigratedDuplicates(rows).map((r) => r.id)).toEqual(['old']);
	});
	it('notion: 접두가 아닌 migrated_from은 무시, 자기 자신은 숨기지 않는다', () => {
		const rows = [
			{ id: 'a', notion_url: `https://www.notion.so/${ID}`, migrated_from: `legacy:${ID}` },
			{ id: 'b', notion_url: `https://www.notion.so/${ID}`, migrated_from: `notion:${ID}` }
		];
		expect(dropMigratedDuplicates(rows).map((r) => r.id)).toEqual(['b']);
		expect(dropMigratedDuplicates([rows[1]]).map((r) => r.id)).toEqual(['b']);
	});
});
