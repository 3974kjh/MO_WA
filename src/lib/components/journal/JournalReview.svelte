<script lang="ts">
	/**
	 * B7 매매 복기·원칙 체크(일지 상세 안, 지연 청크). 열 때 GET /journal/{id}/review로 읽고, [복기 저장]은 POST로 확정한다.
	 * - 봇이 쓴 초안(reviewed_at 없음)은 '봇 초안 · 확인 전'으로 보이고, 사용자가 저장하면 확정된다.
	 * - 원칙 조항은 PRINCIPLE_CLAUSES에서만 온다. 값은 지킴·어김·해당 없음(다시 누르면 지움). '어김'은 사용자만 고를 수 있다.
	 * - 칸이 아직 없으면(마이그레이션 전) '준비 중'. 실패는 다시 시도. 다른 칸·보유 기록은 건드리지 않는다.
	 */
	import { resolve } from '$app/paths';
	import { PRINCIPLE_CLAUSES } from '$lib/principles/clauses';
	import {
		CHECK_LABEL,
		PRINCIPLE_CHECK_VALUES,
		PRINCIPLE_CLAUSE_IDS,
		REVIEW_MD_MAX,
		kstDay,
		reviewState,
		type JournalReview,
		type PrincipleCheckValue,
		type PrincipleChecks
	} from '$lib/journal/review';
	import { dotDate } from '$lib/journal/view';

	let { id }: { id: string } = $props();

	type Phase = 'loading' | 'not_ready' | 'error' | 'ready';
	let phase = $state<Phase>('loading');
	let saved = $state<JournalReview | null>(null);
	let md = $state('');
	let checks = $state<PrincipleChecks>({});
	let saving = $state(false);
	let msg = $state('');
	let msgBad = $state(false);

	const url = $derived(resolve('/(app)/journal/[id]/review', { id }));
	const status = $derived(saved ? reviewState(saved) : 'none');
	const len = $derived([...md].length);
	/** 길이를 넘긴 채 저장을 눌렀는지(안내는 len에서 바로 계산) */
	let lenNotice = $state(false);
	const overText = $derived(
		lenNotice && len > REVIEW_MD_MAX
			? `복기는 ${REVIEW_MD_MAX.toLocaleString('ko-KR')}자까지 쓸 수 있어요(지금 ${len.toLocaleString('ko-KR')}자).`
			: ''
	);
	const dirty = $derived(
		!!saved &&
			(md.trim() !== (saved.review_md ?? '') ||
				PRINCIPLE_CLAUSE_IDS.some(
					(c) => (checks[c] ?? null) !== (saved!.principle_checks[c] ?? null)
				))
	);

	function take(r: JournalReview) {
		saved = r;
		md = r.review_md ?? '';
		checks = { ...r.principle_checks };
	}

	async function load() {
		phase = 'loading';
		msg = '';
		try {
			const res = await fetch(url, { headers: { accept: 'application/json' } });
			const j = (await res.json().catch(() => null)) as {
				ok?: boolean;
				reason?: string;
				review?: JournalReview;
			} | null;
			if (j?.ok && j.review) {
				take(j.review);
				phase = 'ready';
			} else phase = j?.reason === 'not_ready' ? 'not_ready' : 'error';
		} catch {
			phase = 'error';
		}
	}

	/**
	 * N-1: 고치기 시작하면 지난 저장 결과 문구('복기를 저장했어요.' 등)는 지운다.
	 * 길이 안내는 저장을 눌렀을 때만 켜고, 한도 안으로 줄이면 끈다 — 다시 넘겨도 저장을 다시 누르기 전엔 안 보인다.
	 */
	function edited(text = md) {
		msg = '';
		if (lenNotice && [...text].length <= REVIEW_MD_MAX) lenNotice = false;
	}

	function pick(c: (typeof PRINCIPLE_CLAUSE_IDS)[number], v: PrincipleCheckValue) {
		edited();
		const next = { ...checks };
		if (next[c] === v) delete next[c];
		else next[c] = v;
		checks = next;
	}

	async function save() {
		if (saving) return;
		if (len > REVIEW_MD_MAX) {
			// R1-1: 안내 숫자는 지금 길이로 계산해 보인다. N-1: 안내를 켜는 건 저장을 눌렀을 때뿐
			lenNotice = true;
			msg = '';
			return;
		}
		lenNotice = false;
		saving = true;
		msg = '';
		try {
			const res = await fetch(url, {
				method: 'POST',
				headers: { 'content-type': 'application/json', accept: 'application/json' },
				body: JSON.stringify({ review_md: md, principle_checks: checks })
			});
			const j = (await res.json().catch(() => null)) as {
				ok?: boolean;
				reason?: string;
				review?: JournalReview;
			} | null;
			if (j?.ok && j.review) {
				take(j.review);
				lenNotice = false;
				msg = j.review.reviewed_at ? '복기를 저장했어요.' : '복기를 비웠어요.';
				msgBad = false;
			} else {
				msg =
					j?.reason === 'not_ready'
						? '복기 기능을 준비 중이에요. 잠시 후 다시 시도해 주세요.'
						: j?.reason === 'invalid'
							? '입력한 내용을 확인해 주세요.'
							: '저장하지 못했어요. 다시 시도해 주세요.';
				msgBad = true;
			}
		} catch {
			msg = '저장하지 못했어요. 네트워크를 확인하고 다시 시도해 주세요.';
			msgBad = true;
		} finally {
			saving = false;
		}
	}

	$effect(() => {
		void id;
		void load();
	});
</script>

<div class="rv" data-testid="journal-review">
	{#if phase === 'loading'}
		<p class="note" role="status">복기를 불러오는 중…</p>
	{:else if phase === 'not_ready'}
		<p class="note" data-testid="review-not-ready">복기·원칙 체크는 준비 중이에요.</p>
	{:else if phase === 'error'}
		<div class="note row">
			<span>복기를 불러오지 못했어요.</span>
			<button type="button" class="btn-s" onclick={() => void load()}>다시 시도</button>
		</div>
	{:else}
		<p class="state" data-testid="review-state">
			{#if status === 'done' && saved?.reviewed_at}
				확정 · {dotDate(kstDay(saved.reviewed_at))}
			{:else if status === 'draft'}
				{saved?.by_bot ? '봇 초안' : '초안'} · 확인 전 — 고쳐서 저장하면 확정돼요
			{:else}
				아직 복기가 없어요
			{/if}
		</p>
		<label class="lbl" for="rv-md-{id}">복기</label>
		<textarea
			id="rv-md-{id}"
			class="md"
			rows="4"
			placeholder="무엇이 계획대로였고 무엇이 달랐는지"
			bind:value={md}
			oninput={(e) => edited(e.currentTarget.value)}
			aria-describedby="rv-len-{id}"
		></textarea>
		<p class="len" class:over={len > REVIEW_MD_MAX} id="rv-len-{id}">
			{len.toLocaleString('ko-KR')} / {REVIEW_MD_MAX.toLocaleString('ko-KR')}자
		</p>

		<fieldset class="checks">
			<legend class="lbl">원칙 체크</legend>
			<ul>
				{#each PRINCIPLE_CLAUSE_IDS as c (c)}
					<li data-clause={c}>
						<span class="ct" id="rv-c-{id}-{c}">
							<span class="sec">{PRINCIPLE_CLAUSES[c].section}절</span>
							{PRINCIPLE_CLAUSES[c].title}
						</span>
						<span class="seg" role="group" aria-labelledby="rv-c-{id}-{c}">
							{#each PRINCIPLE_CHECK_VALUES as v (v)}
								<button
									type="button"
									class="opt"
									class:on={checks[c] === v}
									class:broken={v === 'broken'}
									aria-pressed={checks[c] === v}
									onclick={() => pick(c, v)}>{CHECK_LABEL[v]}</button
								>
							{/each}
						</span>
					</li>
				{/each}
			</ul>
		</fieldset>

		<div class="foot">
			<button
				type="button"
				class="btn-p"
				disabled={saving || (!dirty && status === 'done')}
				onclick={() => void save()}
				data-testid="review-save">{saving ? '저장 중…' : '복기 저장'}</button
			>
			<p
				class="msg"
				class:bad={overText ? true : msgBad}
				role="status"
				aria-live="polite"
				data-testid="review-msg"
			>
				{overText || msg}
			</p>
		</div>
	{/if}
</div>

<style>
	.rv {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 14px;
		border-radius: var(--radius-md);
		background: var(--color-surface-2, var(--color-surface));
		border: 1px solid var(--color-line);
		animation: rv-in var(--mw-dur-2, 200ms) var(--mw-ease-out, ease-out) both;
	}
	@keyframes rv-in {
		from {
			opacity: 0;
			transform: translateY(4px);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.rv {
			animation: none;
		}
	}
	.note,
	.state,
	.len {
		margin: 0;
		color: var(--color-muted);
		font-size: var(--text-sm);
	}
	.row {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
	}
	.len {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}
	.len.over {
		color: var(--color-text);
		font-weight: 700;
	}
	.lbl {
		font-size: var(--text-sm);
		font-weight: 700;
		color: var(--color-muted);
		padding: 0;
	}
	.md {
		width: 100%;
		min-height: 96px;
		resize: vertical;
		padding: 10px 12px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--color-line-strong);
		background: var(--color-surface);
		color: var(--color-text);
		font: inherit;
		line-height: 1.5rem;
	}
	.checks {
		border: 0;
		margin: 4px 0 0;
		padding: 0;
		min-width: 0;
	}
	.checks ul {
		list-style: none;
		margin: 6px 0 0;
		padding: 0;
		display: flex;
		flex-direction: column;
	}
	.checks li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px 12px;
		flex-wrap: wrap;
		padding: 8px 0;
		border-top: 1px solid var(--color-line);
	}
	.checks li:first-child {
		border-top: 0;
	}
	.ct {
		font-size: var(--text-sm);
		color: var(--color-text);
		min-width: 0;
	}
	.sec {
		color: var(--color-subtle, var(--color-muted));
		margin-right: 4px;
		font-variant-numeric: tabular-nums;
	}
	.seg {
		margin-left: auto;
		display: inline-flex;
		border: 1px solid var(--color-line-strong);
		border-radius: var(--radius-full);
		padding: 2px;
		gap: 2px;
	}
	.opt {
		min-height: 36px;
		min-width: 44px;
		padding: 0 10px;
		border-radius: var(--radius-full);
		border: 0;
		background: transparent;
		color: var(--color-muted);
		font: inherit;
		font-size: var(--text-sm);
		cursor: pointer;
		transition:
			background-color var(--mw-dur-1, 120ms) ease,
			color var(--mw-dur-1, 120ms) ease;
	}
	.opt.on {
		background: var(--mw-stone) !important;
		color: var(--mw-stone-ink) !important;
		box-shadow: var(--mw-stone-sh) !important;
		border-color: transparent !important;
		border-radius: 8px;
		font-weight: 700;
	}
	.opt.on:focus-visible {
		outline: 2px solid var(--mw-stone-ink);
		outline-offset: -3px;
	}
	.foot {
		display: flex;
		align-items: center;
		gap: 12px;
		flex-wrap: wrap;
		margin-top: 4px;
	}
	.btn-p,
	.btn-s {
		min-height: 44px;
		padding: 0 16px;
		border-radius: var(--radius-sm);
		font: inherit;
		font-weight: 700;
		cursor: pointer;
	}
	.btn-p {
		border: 0;
		background: var(--color-accent);
		color: var(--color-on-accent, #fff);
	}
	.btn-p:disabled {
		opacity: 0.5;
		cursor: default;
	}
	.btn-s {
		border: 1px solid var(--color-line-strong);
		background: transparent;
		color: var(--color-text);
		font-weight: 600;
	}
	.msg {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	.msg.bad {
		color: var(--color-text);
		font-weight: 700;
	}
</style>
