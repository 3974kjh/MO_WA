/**
 * 묶음 5: 같은 종목분석이 두 번 보이던 문제(GOOGL `googl` + `googl-2026-11-20`).
 * 근본 원인: Notion 원문 한 편을 I-7 가져오기가 `googl`(source_ref.notion_url)로 넣었고, 뒤에 분석 봇이 같은 원문을
 * 새 slug로 다시 올리며 meta.migrated_from = `notion:<32hex>`를 남겼다. 화면의 latestBySlug는 slug만 보고 묶으므로
 * 서로 다른 slug인 두 행을 각각 보였다(데이터 수정 없이 표시에서만 합친다).
 * 규칙: 어떤 행이 `notion:<id>`를 migrated_from으로 갖고 있으면, 같은 <id>를 notion_url에 가진 **다른** 행(가져오기 원본)은 숨긴다.
 */
const NOTION_ID = /([0-9a-f]{32})(?![0-9a-f])/i;

/** `notion:<id>`·Notion URL(하이픈 섞인 UUID 포함)에서 32자리 id(소문자). 없으면 null */
export function notionIdOf(v: unknown): string | null {
	if (typeof v !== 'string' || !v) return null;
	const flat = v.replace(/-/g, '');
	const m = NOTION_ID.exec(flat);
	return m ? m[1].toLowerCase() : null;
}

export function dropMigratedDuplicates<
	T extends { id: string; notion_url?: unknown; migrated_from?: unknown }
>(rows: readonly T[]): T[] {
	const claimed = new Map<string, string>(); // notion id → 그 원문을 이어받은 행 id
	for (const r of rows) {
		const id =
			typeof r.migrated_from === 'string' && r.migrated_from.startsWith('notion:')
				? notionIdOf(r.migrated_from)
				: null;
		if (id && !claimed.has(id)) claimed.set(id, r.id);
	}
	if (claimed.size === 0) return [...rows];
	return rows.filter((r) => {
		const src = notionIdOf(r.notion_url);
		const heir = src ? claimed.get(src) : undefined;
		return !heir || heir === r.id;
	});
}
