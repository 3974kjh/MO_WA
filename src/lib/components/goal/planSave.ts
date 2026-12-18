/**
 * 계획 저장 요청(G5). PlanBar가 누를 때만 동적으로 불러온다 — $app/forms를 /goal 첫 로드·홈 목록에 넣지 않기 위해.
 * (namespace로 동적 import하면 공용 forms 묶음에 모듈 객체가 붙어 /login이 커진다 → 여기서 이름으로 가져온다)
 */
import { deserialize } from '$app/forms';
import type { ActionResult } from '@sveltejs/kit';

export async function postPlan(form: HTMLFormElement): Promise<ActionResult> {
	const res = await fetch(form.action, {
		method: 'POST',
		body: new FormData(form),
		headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }
	});
	return deserialize(await res.text());
}

export async function postPlanStatus(
	planId: string,
	action: 'deactivate' | 'track' | 'untrack' | 'reactivate'
): Promise<ActionResult> {
	const fd = new FormData();
	fd.set('planId', planId);
	fd.set('action', action);
	const res = await fetch('?/setPlanStatus', {
		method: 'POST',
		body: fd,
		headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }
	});
	return deserialize(await res.text());
}
