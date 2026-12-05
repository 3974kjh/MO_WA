/** t487 컨텍스트 칩 선택지 모양(ContextChip · ContextChipView 공통) */
export type ChipOption = {
	id: string;
	label: string;
	active: boolean;
	/** 있으면 링크(새 탭 열기 등 기본 동작 유지), onpick이 일반 클릭을 가로챈다 */
	href?: string;
	onpick?: () => void;
};
export type ChipGroup = { label: string; options: ChipOption[] };
