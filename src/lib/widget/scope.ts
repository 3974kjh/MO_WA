/**
 * t516u KWGT 홈 화면 위젯 키의 권한 이름. 화면(설정)과 서버가 같은 값을 쓰도록 한 곳에 둔다.
 * 이 권한만 가진 키는 /api/widget/summary 하나만 읽을 수 있고, MCP 도구는 하나도 못 쓴다.
 */
export const WIDGET_SCOPE = 'widget:summary';

/** 위젯 전용 키인지(권한이 정확히 widget:summary 하나). */
export function isWidgetKey(scopes: readonly string[]): boolean {
	return scopes.length === 1 && scopes[0] === WIDGET_SCOPE;
}
