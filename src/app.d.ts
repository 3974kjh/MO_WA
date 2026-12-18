import type { SupabaseClient, User } from '@supabase/supabase-js';
import type { Database } from '$lib/types/database.types';
import type { PublicUser } from '$lib/server/auth';

interface Env {
	PUBLIC_SUPABASE_URL: string;
	PUBLIC_SUPABASE_ANON_KEY: string;
	SUPABASE_SERVICE_ROLE_KEY: string;
	ASSETS: Fetcher;
}

declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			supabase: SupabaseClient<Database>;
			/** Request-scoped cached `supabase.auth.getUser()` (BE-02). */
			getUser: () => ReturnType<SupabaseClient<Database>['auth']['getUser']>;
			user: User | null;
		}
		interface PageData {
			user: PublicUser | null;
		}
		/** FE-06 매매일지 상세 shallow routing: 열린 일지 id, 명시적으로 닫았으면 null */
		interface PageState {
			journalId?: string | null;
			/** 목록에서 pushState로 연 상세(닫기 = history.back) */
			journalFromList?: boolean;
			/**
			 * v1.7.9 부동산 지도↔카드: 이 history 항목에서 화면이 바꾼 선택(sel)·닫은 옛 시트(?c=).
			 * 있으면 page.url보다 우선(얕은 replaceState는 page.url을 안 바꾸므로). 이 항목의 도착(go)은 이미 처리됨.
			 */
			realestate?: { sel: string | null; noC?: boolean };
			/** PPMB-48 선택 창이 열린 동안 쌓은 얕은 항목(뒤로 가기 = 취소) */
			mwPicker?: string;
			/** t514 탭 얕은 이동: 탭 줄 id → 캐시로 보이는 탭 키(서버에 다시 묻지 않은 탭) */
			mwTab?: Record<string, string>;
			/** §35 목표 전략 허브에서 pushState로 연 상세(닫기 = history.back) */
			goalFromHub?: boolean;
			/** §35 목표 전략 허브 스크롤 위치 */
			goalHubScroll?: number;
		}
		interface Platform {
			env: Env;
			cf: CfProperties;
			ctx: ExecutionContext;
		}
	}
}

export {};
