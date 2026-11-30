/**
 * 읽기 경로 평문 대체(plainText.ts)가 본문을 앞 64KB만 보일 때의 안내 문구(I-8·R-FMT-14 (7)).
 * 서버(plainText.ts)와 화면(ReportView.svelte)이 같이 쓴다 — 서버 모듈을 브라우저 번들에 넣지 않으려고 따로 둔다.
 */
export const PLAIN_TRUNCATED_NOTE = '일부만 표시됨 — 전체 내용은 서식 적용 후 보입니다';
