/** 새 탭·창 열기(보조 버튼·수정 키)가 아닌 보통 클릭인지 — 가로채도 되는 클릭만 true */
export function isPlainClick(e: MouseEvent): boolean {
	return !(
		e.defaultPrevented ||
		e.button !== 0 ||
		e.metaKey ||
		e.ctrlKey ||
		e.shiftKey ||
		e.altKey
	);
}
