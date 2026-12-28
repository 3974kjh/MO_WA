<script lang="ts">
	/**
	 * G10 분기 논지 점검. 세 질문 + 점검 노트. 모두 '예' → 적립 유지, 하나라도 '아니요' → 추가 적립 일시 중지 권고(노트 필수).
	 * 권고만 남긴다(규칙·계획은 자동으로 바꾸지 않는다). 같은 점검을 두 번 눌러도 ref가 같아 한 건만 남는다.
	 */
	import { tick } from 'svelte';
	import {
		checkThesis,
		OUTCOME_TEXT,
		THESIS_NOTE_MAX,
		THESIS_QUESTIONS,
		thesisOutcome,
		type ThesisAnswers,
		type ThesisItem,
		type ThesisKey,
		type ThesisState
	} from '$lib/goal/thesis';

	let { thesis }: { thesis: ThesisState } = $props();
	const OPTS = [
		{ v: 'yes', t: '예' },
		{ v: 'no', t: '아니요' }
	] as const;

	let answers = $state<Partial<Record<ThesisKey, 'yes' | 'no'>>>({});
	let note = $state('');
	/** 보내는 중인 점검의 ref(성공할 때까지 같은 값 → 다시 눌러도 한 건) */
	let ref = $state('');
	let busy = $state(false);
	let msg = $state<{ text: string; tone: 'ok' | 'err' } | null>(null);
	let added = $state<ThesisItem[]>([]);

	const planId = $derived(thesis.status === 'ready' ? thesis.planId : null);
	const items = $derived(thesis.status === 'ready' ? [...added, ...thesis.items] : added);
	const full = $derived(THESIS_QUESTIONS.every((q) => answers[q.key]));
	const outcome = $derived(full ? thesisOutcome(answers as ThesisAnswers) : null);
	const check = $derived(checkThesis(answers, note));
	const body = $derived(JSON.stringify({ planId, answers, note, ref }));

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (busy || !check.ok || !planId) return;
		const el = e.currentTarget as HTMLFormElement;
		busy = true;
		msg = null;
		if (!ref) ref = crypto.randomUUID();
		await tick();
		try {
			const { postPlan } = await import('./planSave');
			const result = await postPlan(el);
			if (result.type === 'success') {
				const d = result.data as { item: ThesisItem };
				if (!items.some((x) => x.id === d.item.id)) added = [d.item, ...added];
				answers = {};
				note = '';
				ref = '';
				msg = { text: '점검을 기록했어요.', tone: 'ok' };
				return;
			}
			const d =
				result.type === 'failure' ? (result.data as { message?: string } | undefined) : undefined;
			msg = { text: d?.message ?? '기록하지 못했어요. 잠시 뒤 다시 시도해 주세요.', tone: 'err' };
		} catch {
			msg = { text: '기록하지 못했어요. 연결을 확인하고 다시 시도해 주세요.', tone: 'err' };
		} finally {
			busy = false;
		}
	}
</script>

<div class="thesis" data-testid="goal-thesis">
	{#if thesis.status === 'unavailable'}
		<p class="muted" data-testid="goal-thesis-state">논지 점검 기록은 아직 준비 중이에요.</p>
	{:else if thesis.status === 'none'}
		<p class="muted" data-testid="goal-thesis-state">
			계획을 저장하면 분기마다 논지를 점검하고 기록할 수 있어요.
		</p>
	{:else}
		<form method="POST" action="?/thesisCheck" onsubmit={submit}>
			<input type="hidden" name="thesis" value={body} />
			{#each THESIS_QUESTIONS as q, i (q.key)}
				<fieldset class="q">
					<legend>{i + 1}. {q.label}</legend>
					<div class="seg">
						{#each OPTS as o (o.v)}
							<label class="opt" class:on={answers[q.key] === o.v}>
								<input
									type="radio"
									name={'thesis-' + q.key}
									value={o.v}
									checked={answers[q.key] === o.v}
									onchange={() => (answers = { ...answers, [q.key]: o.v })}
									data-testid={'goal-thesis-' + q.key + '-' + o.v}
								/>{o.t}
							</label>
						{/each}
					</div>
				</fieldset>
			{/each}
			<label class="note" for="gt-note">
				<span
					>점검 노트{outcome === 'pause_extra' ? ' (필수 — 무엇이 바뀌었나요?)' : ' (선택)'}</span
				>
				<textarea
					id="gt-note"
					class="input"
					rows="2"
					maxlength={THESIS_NOTE_MAX}
					bind:value={note}
					aria-required={outcome === 'pause_extra'}
					data-testid="goal-thesis-note"
				></textarea>
			</label>
			<p class="result" data-testid="goal-thesis-outcome">
				{#if outcome}결과: <strong>{OUTCOME_TEXT[outcome]}</strong>{:else}세 질문에 모두 답하면
					결과가 나와요.{/if}
			</p>
			{#if outcome === 'pause_extra'}
				<p class="muted">
					권고만 기록해요. 규칙은 그대로이니 줄이려면 위 계획에서 이유와 함께 저장해 주세요.
				</p>
			{/if}
			<button type="submit" class="save" disabled={busy || !check.ok} data-testid="goal-thesis-save"
				>{busy ? '기록 중' : '점검 기록'}</button
			>
			{#if msg}<p class="msg" role={msg.tone === 'err' ? 'alert' : 'status'}>{msg.text}</p>{/if}
		</form>
	{/if}

	{#if items.length > 0}
		<div class="hist" data-testid="goal-thesis-history">
			<p class="hist-title">지난 점검</p>
			<ul>
				{#each items as it (it.id)}
					<li>
						<span class="date">{it.asOf}</span>
						<strong>{it.outcome ? OUTCOME_TEXT[it.outcome] : '결과 없음'}</strong>
						{#if it.byBot}<span class="by">봇 기록</span>{/if}
						{#if it.note}<p class="hnote">{it.note}</p>{/if}
					</li>
				{/each}
			</ul>
		</div>
	{/if}
</div>

<style>
	.thesis {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	form {
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.muted {
		margin: 0;
		font-size: var(--text-xs);
		line-height: 1.5;
		color: var(--color-muted);
	}
	.q {
		margin: 0;
		padding: 0;
		border: 0;
		min-width: 0;
	}
	.q legend {
		padding: 0;
		margin-bottom: 6px;
		font-size: var(--text-sm);
		font-weight: 600;
		line-height: 1.45;
		color: var(--color-text);
	}
	.seg {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 6px;
	}
	.opt {
		position: relative;
		display: flex;
		align-items: center;
		justify-content: center;
		min-height: 44px;
		border-radius: var(--radius-md);
		border: 1px solid var(--color-line);
		background: var(--color-surface-2);
		font-size: var(--text-sm);
		font-weight: 600;
		color: var(--color-muted);
		cursor: pointer;
		transition:
			border-color 120ms ease,
			color 120ms ease;
	}
	.opt.on {
		background: var(--mw-stone) !important;
		color: var(--mw-stone-ink) !important;
		box-shadow: var(--mw-stone-sh) !important;
		border-color: transparent !important;
		border-radius: 8px;
		font-weight: 700;
	}
	.opt.on:has(input:focus-visible) {
		outline: 2px solid var(--mw-stone-ink);
		outline-offset: -3px;
	}
	.opt input {
		position: absolute;
		inset: 0;
		opacity: 0;
		margin: 0;
		cursor: pointer;
	}
	.opt:has(input:focus-visible) {
		outline: 2px solid var(--color-primary-focus);
		outline-offset: 2px;
	}
	.note {
		display: flex;
		flex-direction: column;
		gap: 4px;
		font-size: var(--text-xs);
		font-weight: 600;
		color: var(--color-text);
	}
	.note textarea {
		min-height: 44px;
		resize: vertical;
	}
	.result {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.result strong {
		color: var(--color-text);
	}
	.save {
		min-height: 44px;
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
	.msg {
		margin: 0;
		font-size: var(--text-xs);
		font-weight: 600;
		color: var(--color-text);
	}
	.hist-title {
		margin: 0 0 6px;
		font-size: var(--text-xs);
		font-weight: 700;
		color: var(--color-subtle);
	}
	.hist ul {
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.hist li {
		font-size: var(--text-xs);
		color: var(--color-muted);
		border-top: 1px solid var(--color-line);
		padding-top: 8px;
	}
	.hist strong {
		color: var(--color-text);
		margin-left: 6px;
	}
	.date {
		font-variant-numeric: tabular-nums;
	}
	.by {
		margin-left: 6px;
		color: var(--color-subtle);
	}
	.hnote {
		margin: 4px 0 0;
		line-height: 1.5;
		overflow-wrap: anywhere;
	}
	@media (prefers-reduced-motion: reduce) {
		.opt,
		.save {
			transition: none;
		}
	}
</style>
