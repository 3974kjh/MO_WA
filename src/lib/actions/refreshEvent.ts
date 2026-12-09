/**
 * 당겨서 새로고침이 화면 자료를 다시 받을 때 window에 보내는 이벤트(B2 리뷰 L-3).
 * load 함수 밖에서 스스로 자료를 받는 블록(홈 현황판 등)은 이 이벤트를 듣고 같이 다시 받는다.
 */
export const PULL_REFRESH_EVENT = 'mw:pull-refresh';
