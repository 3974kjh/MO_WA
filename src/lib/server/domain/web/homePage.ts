import type { PageParams } from './pagination';

/** L-8: home briefings are always page 1 / size 5 — ignore `?page` / `?pageSize`. */
export const HOME_BRIEFINGS_PAGE: PageParams = {
	page: 1,
	pageSize: 5,
	offset: 0,
	limit: 5
};

/**
 * FE-03 홈 '확인 대기' 카드: pending + on_hold 최신 3건(+ '외 n건 · 전체 보기').
 * 첫 응답의 건수(countHomeQueue)로 스켈레톤 행을 min(건수, 3)만큼 잡아 채워질 때 밀리지 않게 한다.
 */
export const HOME_QUEUE_PAGE: PageParams = {
	page: 1,
	pageSize: 3,
	offset: 0,
	limit: 3
};

/** FE-03 홈 '코스피 추이': 최근 기록 30개(기록된 날만). */
export const HOME_SERIES_DAYS = 30;
