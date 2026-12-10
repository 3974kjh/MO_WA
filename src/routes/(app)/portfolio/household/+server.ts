import { redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

/**
 * B16(t576): 자산·현금흐름은 새 대메뉴 `/assets`로 옮겼다. 옛 주소(북마크·설치형 앱 바로가기·옛 링크)는 쿼리를 지켜 영구 이동.
 * 308이라 저장 폼 POST(?/saveCells 등)도 같은 방식으로 새 주소가 받는다. #해시는 브라우저가 그대로 이어 붙인다.
 * 로그인 확인은 새 주소가 한다(여기서는 아무 데이터도 읽지 않는다).
 */
const to = (search: string) => `/assets${search}`;
export const GET: RequestHandler = ({ url }) => redirect(308, to(url.search));
export const POST: RequestHandler = ({ url }) => redirect(308, to(url.search));
