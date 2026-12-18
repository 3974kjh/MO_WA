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
		normalizePlanStatus,
		PLAN_TITLE_MAX,
		type PlanDraft,
		type SavedPlan,
		type SavedPlanState
	} from '$lib/goal/savedPlan';
	import {
		CHANGE_REASON_MAX,
		classifyPlanChange,
		isLocked,
		isValidChangeReason,
		listPlanChanges,
		nextQuarterStart
	} from '$lib/goal/lock';

	let {
		title = $bindable(),
		saved,
		planError = null,
		draft,
		lastResult,
		onrefill,
		onsaved,
		today
	}: {
		title: string;
		saved: SavedPlanState;
		planError?: string | null;
		draft: PlanDraft;
		lastResult: Record<string, string>;
		/** 409 뒤 최신 계획으로 화면을 다시 채운다(없어졌으면 null) */
		onrefill: (plan: SavedPlan | null) => void;
		/** G14b: 저장 완료 후 카드 목록 동기화 */
		onsaved?: (plan: SavedPlan) => void;
		/** 서버가 준 오늘(KST). 잠금 표시용 — 판정은 서버가 다시 한다 */
		today: string;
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
	/** G10: 저장본과 비교한 변경(화면 안내용. 실제 판정·잠금은 서버) */
	const prevDraft = $derived(base && savedJson ? (JSON.parse(savedJson) as PlanDraft) : null);
	const kind = $derived(classifyPlanChange(prevDraft, draft));
	const changes = $derived(prevDraft && dirty ? listPlanChanges(prevDraft, draft) : []);
	const locked = $derived(isLocked(base?.lockedUntil, today));
	const needReason = $derived(kind === 'conservative' || kind === 'strategy_change');
	const blocked = $derived(locked && kind === 'strategy_change');
	let reason = $state('');
	const reasonOk = $derived(isValidChangeReason(reason));
	const DIR_TEXT = { safer: '위험 줄이기', riskier: '전략 변경', neutral: '기록만' } as const;
	const body = $derived(
		JSON.stringify({
			draft,
			id: base?.id ?? null,
			version: base?.version ?? null,
			lastResult,
			...(needReason ? { reason } : {})
		})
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
				const d = result.data as {
					id: string;
					version: number;
					updatedAt: string;
					lockedUntil?: string | null;
					status?: string;
					changeKind?: string;
				};
				base = {
					id: d.id,
					version: d.version,
					updatedAt: d.updatedAt,
					lockedUntil: d.lockedUntil ?? null
				};
				savedJson = sent;
				reason = '';
				onsaved?.({
					...draft,
					id: d.id,
					version: d.version,
					updatedAt: d.updatedAt,
					lockedUntil: d.lockedUntil ?? null,
					status: normalizePlanStatus(d.status)
				});
				msg = {
					text:
						d.changeKind === 'strategy_change' && d.lockedUntil
							? '계획을 저장했어요. 다음 전략 변경은 ' + d.lockedUntil + '(KST)부터 할 수 있어요.'
							: '계획을 저장했어요.',
					tone: 'ok'
				};
				return;
			}
			if (result.type === 'failure') {
				const d = result.data as
					| {
							message?: string;
							code?: string;
							savedPlan?: SavedPlanState;
							lockedUntil?: string | null;
					  }
					| undefined;
				msg = { text: d?.message ?? '저장하지 못했어요.', tone: 'err' };
				if (d?.code === 'LOCKED' && base && d.lockedUntil)
					base = { ...base, lockedUntil: d.lockedUntil };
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
			disabled={!available || busy || !check.ok || !dirty || blocked || (needReason && !reasonOk)}
			data-testid="goal-plan-save"
			aria-describedby="goal-plan-status"
			>{busy ? '저장 중' : base ? '계획 고치기' : '계획 저장'}</button
		>
	</div>
	<p class="status" id="goal-plan-status" data-testid="goal-plan-status">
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
	{#if available && base && locked}
		<div class="lock" data-testid="goal-plan-lock">
			<p class="lock-head">다음 전략 변경 가능: {base.lockedUntil} (KST)</p>
			<p class="lock-sub">
				그때까지 전략은 잠겨 있어요. 위험을 줄이는 변경(월 적립·추가 매수 줄이기, 상한 낮추기)과
				이름·비용 같은 기록 수정은 지금도 저장할 수 있어요.
			</p>
		</div>
	{/if}
	{#if available && changes.length > 0}
		<div class="changes" data-testid="goal-plan-changes">
			<p class="kind" data-testid="goal-plan-kind">
				{#if kind === 'strategy_change'}
					{blocked
						? '전략 변경이에요. 잠금 중이라 지금은 저장할 수 없어요.'
						: '전략 변경이에요. 저장하면 ' + nextQuarterStart(today) + '(KST)까지 전략이 잠겨요.'}
				{:else if kind === 'conservative'}
					위험 줄이기예요. 잠금과 상관없이 저장할 수 있어요.
				{:else}
					기록 수정이에요. 잠금과 상관없이 저장되고 이유는 필요 없어요.
				{/if}
			</p>
			<ul>
				{#each changes as c, i (i)}
					<li>
						<span class="dir" class:risk={c.dir === 'riskier'}>{DIR_TEXT[c.dir]}</span>{c.label}
					</li>
				{/each}
			</ul>
		</div>
	{/if}
	{#if available && needReason && !blocked}
		<label class="reason" for="gp-reason">
			<span>바꾸는 이유 (필수, {CHANGE_REASON_MAX}자까지)</span>
			<textarea
				id="gp-reason"
				class="input"
				rows="2"
				maxlength={CHANGE_REASON_MAX}
				bind:value={reason}
				aria-required="true"
				data-testid="goal-plan-reason"
			></textarea>
			<small>저장하면 매매일지에 '계획' 기록으로 함께 남아요.</small>
		</label>
	{/if}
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
	.lock,
	.changes {
		border: 1px solid var(--color-line);
		border-radius: var(--radius-md);
		background: var(--color-surface-2);
		padding: 10px 12px;
	}
	.lock-head {
		margin: 0;
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--color-text);
		font-variant-numeric: tabular-nums;
	}
	.lock-sub,
	.kind {
		margin: 4px 0 0;
		font-size: var(--text-xs);
		line-height: 1.5;
		color: var(--color-muted);
	}
	.kind {
		margin: 0;
		color: var(--color-text);
		font-weight: 600;
	}
	.changes ul {
		margin: 6px 0 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 4px;
		font-size: var(--text-xs);
		color: var(--color-muted);
	}
	.dir {
		display: inline-block;
		min-width: 64px;
		margin-right: 6px;
		font-weight: 700;
		color: var(--color-subtle);
	}
	.dir.risk {
		color: var(--color-accent);
	}
	.reason {
		display: flex;
		flex-direction: column;
		gap: 4px;
		font-size: var(--text-xs);
		font-weight: 600;
		color: var(--color-text);
	}
	.reason textarea {
		min-height: 44px;
		resize: vertical;
	}
	.reason small {
		font-weight: 400;
		color: var(--color-subtle);
	}
	@media (prefers-reduced-motion: reduce) {
		.save {
			transition: none;
		}
	}
</style>
