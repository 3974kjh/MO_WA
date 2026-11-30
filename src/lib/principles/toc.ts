/**
 * IP-1 `/principles` 목차 모델(순수 함수). 오른쪽 목차 카드·모바일 시트·목차 막대의 'n/N'이 **같은 목록**을 쓴다
 * (분모 = 시트에 실제로 보이는 항목 수, '개정 이력' 포함 — 디자이너 Nit 1).
 */
import type { PrincipleSectionView } from './types';

export type PrincipleTocItem = {
	id: string;
	/** 번호 칸: 절 번호 · '부록' · ''(하위·이력) */
	tn: string;
	label: string;
	sub?: boolean;
	/** 하위 항목의 부모(현재가 하위면 부모는 액센트 글자색만 — Nit 2) */
	parent?: string;
	grp?: boolean;
	icon?: boolean;
	changed?: boolean;
};

export function buildPrinciplesToc(
	sections: readonly PrincipleSectionView[],
	opts: { showPlan: boolean; appendix: PrincipleSectionView | null }
): PrincipleTocItem[] {
	const items: PrincipleTocItem[] = [];
	for (const x of sections.filter((s) => s.kind !== 'appendix')) {
		items.push({
			id: x.id,
			// Info-7: 번호가 겹치면 sec-N 앵커를 가진 절만 번호를 보인다(뒤의 것은 part-k)
			tn: x.n !== null && x.id === `sec-${x.n}` ? String(x.n) : '',
			label: x.short,
			changed: x.changed
		});
		if (x.id === 'sec-8' && opts.showPlan) {
			items.push({
				id: 'sec-8-plan',
				tn: '',
				label: '계획서 필수 항목',
				sub: true,
				parent: 'sec-8'
			});
		}
	}
	const appx = sections.find((s) => s.kind === 'appendix') ?? opts.appendix;
	if (appx) {
		items.push({
			id: 'appendix-profile',
			tn: '부록',
			label: appx.short,
			grp: true,
			changed: appx.changed
		});
	}
	items.push({ id: 'history', tn: '', label: '개정 이력', icon: true, grp: !appx });
	return items;
}

/** 현재 항목·순번(1부터)·분모·현재가 하위일 때 부모 id */
export function tocProgress(items: readonly PrincipleTocItem[], currentId: string | null) {
	const idx = Math.max(
		0,
		items.findIndex((t) => t.id === currentId)
	);
	const cur = items[idx] ?? null;
	return { cur, n: items.length ? idx + 1 : 0, total: items.length, parentId: cur?.parent ?? null };
}

/** 목차 막대·시트 제목에 쓰는 이름('8. 매수 계획서', '부록 투자 성향 분석', '계획서 필수 항목') */
export function tocName(t: PrincipleTocItem | null): string {
	if (!t) return '';
	if (t.grp && t.tn) return `${t.tn} ${t.label}`;
	return t.tn ? `${t.tn}. ${t.label}` : t.label;
}
