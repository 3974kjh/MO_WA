/** PPMB-48 선택 창(필터 셀렉트·컨텍스트 칩 공통) 모양 */
export type PickOption = { id: string; label: string };
export type PickGroup = {
	/** 결과 키(같은 창 안에서 겹치지 않게) */
	key: string;
	/** 묶음 이름(예: '종목'). 묶음이 하나면 창 제목이 대신한다 */
	label: string;
	options: PickOption[];
	/** 지금 적용된 값(option id) */
	value: string;
};
/** 적용 결과: 묶음 key → 고른 option id */
export type PickResult = Record<string, string>;
