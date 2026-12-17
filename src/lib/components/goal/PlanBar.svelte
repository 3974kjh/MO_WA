<script lang="ts">
	/**
	 * 계획 저장(G5). 활성 계획은 사용자당 1개, 저장은 낙관적 버전(읽은 버전일 때만 바뀐다).
	 * - 표가 없거나(마이그레이션 전) 못 읽으면 저장 버튼 대신 '준비 중' — 계산 화면은 그대로 쓴다.
	 * - 409(다른 곳에서 먼저 바뀜): 서버가 준 최신 계획으로 화면을 다시 채우고 알린다(내 버전으로 덮어쓰지 않는다).
	 * - 성공하면 버전만 올린다(입력 중인 칸을 다시 채우지 않는다).
	 */
	import { tick, untrack } from 'svelte';
	import {
		checkPlanDraft,
		PLAN_TITLE_MAX,
		type PlanDraft,
		type SavedPlan,
		type SavedPlanState
	} from '$lib/goal/savedPlan';

	let {
		title = $bindable(),
		saved,
		planError = null,
		draft,
		lastResult,
		onrefill
	}: {
		title: string;
		saved: SavedPlanState;
		planError?: string | null;
		draft: PlanDraft;
		lastResult: Record<string, string>;
		/** 409 뒤 최신 계획으로 화면을 다시 채운다(없어졌으면 null) */
		onrefill: (plan: SavedPlan | null) => void;
	} = $props();

	type Base = { id: string; version: number; updatedAt: string; lockedUntil: string | null };
	const fromState = (s: SavedPlanState): Base | null =>
		s.status === 'ready'
			? {
					id: s.plan.id,
					version: s.plan.version,
					updatedAt: s.plan.updatedAt,
					lockedUntil: s.plan.lockedUntil
				}
			: null;

	let base = $state<Base | null>(untrack(() => fromState(saved)));
	/** 마지막으로 저장(또는 불러온) 입력. 같으면 저장 버튼을 끈다 */
	let savedJson = $state<string | null>(
		untrack(() => (saved.status === 'ready' ? JSON.stringify(draft) : null))
	);
	let busy = $state(false);
	let msg = $state<{ text: string; tone: 'ok' | 'err' } | null>(null);

	const available = $derived(saved.status !== 'unavailable');
	const json = $derived(JSON.stringify(draft));
	const check = $derived(checkPlanDraft(draft, lastResult));
	const dirty = $derived(json !== savedJson);
	const body = $derived(
		JSON.stringify({ draft, id: base?.id ?? null, version: base?.version ?? null, lastResult })
	);

	/** 저장 시각(KST). 공용 날짜 모듈을 끌어오면 홈 첫 로드 목록이 커져 여기서 짧게 쓴다 */
	const KST = new Intl.DateTimeFormat('ko-KR', {
		timeZone: 'Asia/Seoul',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit',
		hourCycle: 'h23'
	});
	const kstShort = (iso: string) => {
		const d = new Date(iso);
		if (Number.isNaN(d.getTime())) return '';
		const p = Object.fromEntries(KST.formatToParts(d).map((x) => [x.type, x.value]));
		return p.month + '/' + p.day + ' ' + p.hour + ':' + p.minute + ' KST';
	};

	/**
	 * 저장은 fetch로 보낸다($app/forms는 누를 때만 받는다 — 정적으로 끌어오면 홈 첫 로드 목록이 커진다).
	 * JS가 없으면 form이 그대로 POST된다.
	 */
	async function save(e: SubmitEvent) {
		e.preventDefault();
		if (busy) return;
		const el = e.currentTarget as HTMLFormElement;
		busy = true;
		msg = null;
		const sent = json;
		try {
			const { postPlan } = await import('./planSave');
			const result = await postPlan(el);
			if (result.type === 'success') {
				const d = result.data as { id: string; version: number; updatedAt: string };
				base = {
					id: d.id,
					version: d.version,
					updatedAt: d.updatedAt,
					lockedUntil: base?.lockedUntil ?? null
				};
				savedJson = sent;
				msg = { text: '계획을 저장했어요.', tone: 'ok' };
				return;
			}
			if (result.type === 'failure') {
				const d = result.data as
					| { message?: string; code?: string; savedPlan?: SavedPlanState }
					| undefined;
				msg = { text: d?.message ?? '저장하지 못했어요.', tone: 'err' };
				if (d?.code === 'CONFLICT' && d.savedPlan) {
					const s = d.savedPlan;
					base = fromState(s);
					onrefill(s.status === 'ready' ? s.plan : null);
					// 다시 채운 입력이 반영된 뒤 기준을 잡는다
					await tick();
					savedJson = s.status === 'ready' ? JSON.stringify(draft) : null;
				}
				return;
			}
			msg = { text: '저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.', tone: 'err' };
		} catch {
			msg = { text: '저장하지 못했어요. 연결을 확인하고 다시 시도해 주세요.', tone: 'err' };
		} finally {
			busy = false;
		}
	}
</script>

<form class="bar" method="POST" action="?/savePlan" onsubmit={save} data-testid="goal-plan-bar">
	<input type="hidden" name="plan" value={body} />
	<div class="row">
		<label class="sr-only" for="gp-title">계획 이름</label>
		<input
			id="gp-title"
			class="input"
			type="text"
			autocomplete="off"
			maxlength={PLAN_TITLE_MAX}
			placeholder="계획 이름"
			bind:value={title}
			disabled={!available}
		/>
		<button
			type="submit"
			class="save"
			disabled={!available || busy || !check.ok || !dirty}
			data-testid="goal-plan-save">{busy ? '저장 중' : base ? '계획 고치기' : '계획 저장'}</button
		>
	</div>
	<p class="status" data-testid="goal-plan-status">
		{#if !available}
			{planError ?? '계획 저장은 아직 준비 중이에요. 계산 결과는 그대로 볼 수 있어요.'}
		{:else if !check.ok}
			{check.message}
		{:else if base}
			저장된 버전 {base.version} · {kstShort(base.updatedAt)}{dirty ? ' · 바뀐 칸이 있어요' : ''}
		{:else}
			아직 저장한 계획이 없어요.
		{/if}
	</p>
	{#if base?.lockedUntil}<p class="status">다음 변경 가능일 {base.lockedUntil}</p>{/if}
	{#if msg}<p
			class="msg"
			class:err={msg.tone === 'err'}
			role={msg.tone === 'err' ? 'alert' : 'status'}
		>
			{msg.text}
		</p>{/if}
</form>

<style>
	.bar {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.row {
		display: flex;
		gap: 8px;
		align-items: center;
	}
	.row .input {
		flex: 1;
		min-width: 0;
	}
	.save {
		flex: none;
		min-height: var(--size-touch);
		padding: 0 16px;
		border-radius: var(--radius-md);
		border: 1px solid var(--color-line-strong);
		background: var(--color-surface-2);
		color: var(--color-text);
		font-size: var(--text-sm);
		font-weight: 700;
		cursor: pointer;
		transition: transform 120ms ease;
	}
	.save:active:not(:disabled) {
		transform: scale(0.98);
	}
	.save:disabled {
		opacity: 0.5;
		cursor: default;
	}
	.status,
	.msg {
		margin: 0;
		font-size: var(--text-xs);
		line-height: 1.5;
		color: var(--color-muted);
	}
	.msg {
		color: var(--color-text);
		font-weight: 600;
	}
	.msg.err {
		color: var(--color-text);
	}
	@media (prefers-reduced-motion: reduce) {
		.save {
			transition: none;
		}
	}
</style>
