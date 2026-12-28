<script lang="ts" module>
	import type { HhAccount, HhFlow, FlowDir } from '$lib/household/model';
	export type ItemTarget =
		| { type: 'account'; item: HhAccount | null }
		| { type: 'flow'; item: HhFlow | null; direction?: FlowDir };
</script>

<script lang="ts">
	/**
	 * t502 항목 등록·고치기 시트(지연 청크). 자산·부채 계좌 또는 수입·지출·저축 항목 하나.
	 * 저장 = ?/saveAccount · ?/saveFlow, 보관/복원 = ?/archiveItem. 삭제는 없다(보관하면 목록·계산에서 빠지고 기록은 남는다).
	 */
	import { deserialize } from '$app/forms';
	import Sheet from '$lib/components/ui/Sheet.svelte';
	import { toast } from '$lib/components/ui/toast.svelte';
	import {
		ACCOUNT_KINDS,
		CATEGORY_PRESETS,
		CYCLES,
		CYCLE_LABEL,
		DIR_LABEL,
		FLOW_DIRS,
		HH_CATEGORY_MAX,
		HH_MEMO_MAX,
		HH_NAME_MAX,
		KIND_HINT,
		KIND_LABEL,
		isMonth,
		kindRate,
		parseWon,
		wonText,
		type AccountKind,
		type FlowCycle,
		type HhSettings,
		type Month
	} from '$lib/household/model';

	let {
		target,
		accounts,
		settings,
		month,
		action,
		onclose,
		onsaved
	}: {
		target: ItemTarget | null;
		accounts: readonly HhAccount[];
		settings: HhSettings;
		month: Month;
		action: string;
		onclose: () => void;
		onsaved: () => Promise<void> | void;
	} = $props();

	const uid = $props.id();
	let f = $state({
		kind: 'deposit' as AccountKind,
		name: '',
		institution: '',
		rate: '',
		maturity: '',
		memo: '',
		direction: 'fixed' as FlowDir,
		category: '',
		amount: '',
		cycle: 'monthly' as FlowCycle,
		start: '',
		end: '',
		account: '',
		grows: true
	});
	let openedFor = $state<unknown>(null);
	let busy = $state(false);
	let issues = $state<Array<{ field: string; message: string }>>([]);
	let message = $state('');

	$effect(() => {
		if (target === openedFor) return;
		openedFor = target;
		issues = [];
		message = '';
		if (!target) return;
		if (target.type === 'account') {
			const a = target.item;
			f.kind = a?.kind ?? 'deposit';
			f.name = a?.name ?? '';
			f.institution = a?.institution ?? '';
			f.rate = a?.annual_rate_pct != null ? String(a.annual_rate_pct) : '';
			f.maturity = a?.maturity_month ?? '';
			f.memo = a?.memo ?? '';
		} else {
			const it = target.item;
			f.direction = it?.direction ?? target.direction ?? 'fixed';
			f.category = it?.category ?? CATEGORY_PRESETS[f.direction][0];
			f.name = it?.name ?? '';
			f.amount = it ? wonText(it.amount) : '';
			f.cycle = it?.cycle ?? 'monthly';
			f.start = it?.start_month ?? month;
			f.end = it?.end_month ?? '';
			f.account = it?.account_id ?? '';
			f.grows = it?.grows ?? true;
			f.memo = it?.memo ?? '';
		}
	});

	let isAcc = $derived(target?.type === 'account');
	let editing = $derived(!!target?.item);
	let archived = $derived(!!target?.item?.archived);
	let amountNum = $derived(parseWon(f.amount));
	let title = $derived(
		isAcc
			? editing
				? '자산·부채 고치기'
				: '자산·부채 추가'
			: editing
				? `${DIR_LABEL[f.direction]} 고치기`
				: `${DIR_LABEL[f.direction]} 추가`
	);
	let linkable = $derived(
		accounts.filter(
			(a) =>
				!a.archived &&
				(f.direction === 'saving'
					? a.kind !== 'loan'
					: f.direction === 'fixed'
						? a.kind === 'loan'
						: false)
		)
	);
	const err = (k: string) => issues.find((i) => i.field === k)?.message;

	function check(): string | null {
		if (!f.name.trim()) return '이름을 적어 주세요.';
		if (isAcc) {
			if (f.rate.trim() && !Number.isFinite(Number(f.rate))) return '이율은 숫자로 적어 주세요.';
			if (f.maturity && !isMonth(f.maturity)) return '만기 달을 확인해 주세요.';
			return null;
		}
		if (!f.category.trim()) return '분류를 골라 주세요.';
		if (amountNum == null || Number.isNaN(amountNum)) return '금액을 확인해 주세요.';
		if (!isMonth(f.start)) return '시작 달을 확인해 주세요.';
		if (f.end && (!isMonth(f.end) || f.end < f.start))
			return '끝 달은 시작 달과 같거나 뒤여야 해요.';
		return null;
	}

	async function post(name: string, body: FormData): Promise<boolean> {
		busy = true;
		try {
			const res = await fetch(`${action}?/${name}`, {
				method: 'POST',
				body,
				headers: { accept: 'application/json', 'x-sveltekit-action': 'true' }
			});
			const r = deserialize(await res.text());
			if (r.type === 'success') return true;
			const d = (r.type === 'failure' ? r.data : null) as {
				message?: string;
				issues?: Array<{ field: string; message: string }>;
			} | null;
			issues = Array.isArray(d?.issues) ? d.issues : [];
			message = d?.message ?? '저장하지 못했어요. 잠시 후 다시 시도해 주세요.';
			return false;
		} catch {
			message = '저장하지 못했어요. 잠시 후 다시 시도해 주세요.';
			return false;
		} finally {
			busy = false;
		}
	}

	async function save() {
		if (busy || !target) return;
		const c = check();
		if (c) {
			message = c;
			return;
		}
		const b = new FormData();
		if (target.item) b.set('id', target.item.id);
		b.set('name', f.name.trim());
		b.set('memo', f.memo);
		if (target.type === 'account') {
			b.set('kind', f.kind);
			b.set('institution', f.institution);
			b.set('annual_rate_pct', f.rate.trim());
			b.set('maturity_month', f.maturity);
		} else {
			b.set('direction', f.direction);
			b.set('category', f.category.trim());
			b.set('amount', String(amountNum));
			b.set('cycle', f.cycle);
			b.set('start_month', f.start);
			b.set('end_month', f.end);
			b.set('account_id', linkable.some((a) => a.id === f.account) ? f.account : '');
			b.set('grows', f.grows ? '1' : '0');
		}
		if (await post(target.type === 'account' ? 'saveAccount' : 'saveFlow', b)) {
			await onsaved();
			toast.show(editing ? '고쳤어요.' : '추가했어요.', { tone: 'ok' });
			onclose();
		}
	}

	async function toggleArchive() {
		if (busy || !target?.item) return;
		const b = new FormData();
		b.set('table', target.type);
		b.set('id', target.item.id);
		b.set('archived', archived ? '0' : '1');
		if (await post('archiveItem', b)) {
			await onsaved();
			toast.show(archived ? '다시 꺼냈어요.' : '보관했어요. 기록은 남아 있어요.', { tone: 'ok' });
			onclose();
		}
	}

	function radioKey(
		e: KeyboardEvent,
		list: readonly string[],
		cur: string,
		set: (v: string) => void
	) {
		const i = list.indexOf(cur);
		const d =
			e.key === 'ArrowRight' || e.key === 'ArrowDown'
				? 1
				: e.key === 'ArrowLeft' || e.key === 'ArrowUp'
					? -1
					: 0;
		if (!d) return;
		e.preventDefault();
		const j = (i + d + list.length) % list.length;
		set(list[j]);
		const g = (e.currentTarget as HTMLElement).parentElement;
		requestAnimationFrame(() => g?.querySelectorAll<HTMLElement>('[role="radio"]')[j]?.focus());
	}
</script>

{#snippet chips(
	label: string,
	list: readonly string[],
	cur: string,
	text: (v: string) => string,
	set: (v: string) => void
)}
	<div class="chips" role="radiogroup" aria-label={label}>
		{#each list as v (v)}
			<button
				type="button"
				role="radio"
				class="chip"
				aria-checked={cur === v}
				tabindex={cur === v || (!list.includes(cur) && v === list[0]) ? 0 : -1}
				onclick={() => set(v)}
				onkeydown={(e) => radioKey(e, list, cur, set)}>{text(v)}</button
			>
		{/each}
	</div>
{/snippet}

<Sheet open={!!target} {onclose} {title}>
	{#if target}
		<div class="form" data-testid="hh-item-sheet">
			{#if isAcc}
				<div class="field">
					<span>종류</span>
					{@render chips(
						'종류',
						ACCOUNT_KINDS,
						f.kind,
						(v) => KIND_LABEL[v as AccountKind],
						(v) => (f.kind = v as AccountKind)
					)}
					<span class="hint">{KIND_HINT[f.kind]}</span>
				</div>
				<label class="field" for="{uid}-name"
					>이름<input
						id="{uid}-name"
						class="input"
						maxlength={HH_NAME_MAX}
						bind:value={f.name}
						placeholder={f.kind === 'loan' ? '예: 전세자금대출' : '예: 정기예금'}
					/>{#if err('name')}<span class="hint bad">{err('name')}</span>{/if}</label
				>
				<div class="row2">
					<label class="field" for="{uid}-inst"
						>기관 (선택)<input
							id="{uid}-inst"
							class="input"
							maxlength={HH_NAME_MAX}
							bind:value={f.institution}
							placeholder="예: OO은행"
						/></label
					>
					<label class="field" for="{uid}-rate"
						>{f.kind === 'loan' ? '대출 금리' : '연 이율·수익률'} % (선택)<input
							id="{uid}-rate"
							class="num input"
							inputmode="decimal"
							autocomplete="off"
							bind:value={f.rate}
							placeholder={`비우면 가정값 ${kindRate(f.kind, settings)}%`}
						/>{#if err('annual_rate_pct')}<span class="hint bad">{err('annual_rate_pct')}</span
							>{/if}</label
					>
				</div>
				<label class="field" for="{uid}-mat"
					>만기 달 (선택)<input
						id="{uid}-mat"
						class="num input"
						type="month"
						bind:value={f.maturity}
						placeholder="2027-06"
					/></label
				>
			{:else}
				<div class="field">
					<span>구분</span>
					{@render chips(
						'구분',
						FLOW_DIRS,
						f.direction,
						(v) => DIR_LABEL[v as FlowDir],
						(v) => {
							f.direction = v as FlowDir;
							if (!CATEGORY_PRESETS[f.direction].includes(f.category))
								f.category = CATEGORY_PRESETS[f.direction][0];
						}
					)}
				</div>
				<div class="field">
					<span>분류</span>
					{@render chips(
						'분류',
						CATEGORY_PRESETS[f.direction],
						f.category,
						(v) => v,
						(v) => (f.category = v)
					)}
					<input
						class="input"
						aria-label="분류 직접 쓰기"
						maxlength={HH_CATEGORY_MAX}
						bind:value={f.category}
						placeholder="직접 쓰기"
					/>
				</div>
				<label class="field" for="{uid}-name"
					>이름<input
						id="{uid}-name"
						class="input"
						maxlength={HH_NAME_MAX}
						bind:value={f.name}
						placeholder={f.direction === 'income'
							? '예: 월급'
							: f.direction === 'saving'
								? '예: 청년도약계좌 납입'
								: '예: 실손보험료'}
					/>{#if err('name')}<span class="hint bad">{err('name')}</span>{/if}</label
				>
				<div class="row2">
					<label class="field" for="{uid}-amt"
						>금액 (원)<input
							id="{uid}-amt"
							class="num input"
							inputmode="numeric"
							autocomplete="off"
							bind:value={f.amount}
							onblur={() => {
								if (amountNum != null && !Number.isNaN(amountNum)) f.amount = wonText(amountNum);
							}}
							aria-invalid={amountNum != null && Number.isNaN(amountNum) ? 'true' : undefined}
							placeholder="예: 350만"
						/><span class="hint"
							>{amountNum != null && !Number.isNaN(amountNum)
								? `${wonText(amountNum)}원`
								: '‘350만’처럼 써도 돼요'}</span
						></label
					>
					<div class="field">
						<span>주기</span>
						{@render chips(
							'주기',
							CYCLES,
							f.cycle,
							(v) => CYCLE_LABEL[v as FlowCycle],
							(v) => (f.cycle = v as FlowCycle)
						)}
					</div>
				</div>
				<div class="row2">
					<label class="field" for="{uid}-start"
						>{f.cycle === 'once' ? '달' : '시작 달'}<input
							id="{uid}-start"
							class="num input"
							type="month"
							bind:value={f.start}
						/><span class="hint"
							>{f.cycle === 'yearly'
								? '매년 이 달에 한 번 잡혀요'
								: f.cycle === 'once'
									? '이 달 한 번만'
									: '이 달부터 매달'}</span
						></label
					>
					{#if f.cycle !== 'once'}
						<label class="field" for="{uid}-end"
							>끝 달 (선택)<input
								id="{uid}-end"
								class="num input"
								type="month"
								bind:value={f.end}
							/><span class="hint">비우면 계속</span></label
						>
					{/if}
				</div>
				{#if linkable.length > 0}
					<div class="field">
						<span>{f.direction === 'saving' ? '넣는 계좌 (선택)' : '갚는 대출 (선택)'}</span>
						{@render chips(
							'연결 계좌',
							['', ...linkable.map((a) => a.id)],
							linkable.some((a) => a.id === f.account) ? f.account : '',
							(v) => (v === '' ? '연결 안 함' : (linkable.find((a) => a.id === v)?.name ?? '')),
							(v) => (f.account = v)
						)}
						<span class="hint"
							>{f.direction === 'saving'
								? '미래 예상에서 이 계좌 잔액에 더해요.'
								: '미래 예상에서 대출 잔액을 줄여요.'}</span
						>
					</div>
				{/if}
				<label class="tog"
					><input class="checkbox" type="checkbox" bind:checked={f.grows} />
					{f.direction === 'income'
						? '미래 예상에 소득 인상률 반영'
						: '미래 예상에 물가 상승률 반영'}</label
				>
			{/if}
			<label class="field" for="{uid}-memo"
				>메모 (선택)<input
					id="{uid}-memo"
					class="input"
					maxlength={HH_MEMO_MAX}
					bind:value={f.memo}
				/></label
			>
			{#if editing}
				<button type="button" class="arch-btn" disabled={busy} onclick={toggleArchive}
					>{archived ? '보관 풀기' : '보관하기'}<span
						>{archived
							? '다시 목록과 계산에 넣어요'
							: '목록·계산에서 빼요. 입력한 기록은 남아요'}</span
					></button
				>
			{/if}
		</div>
	{/if}
	{#snippet footer()}
		<p class="msg" role="status" aria-live="polite">{message}</p>
		<button type="button" class="btn preset-outlined-surface-500" onclick={onclose}>취소</button>
		<button
			type="button"
			class="btn-primary-m btn preset-filled-brand"
			data-action="hh-item-save"
			disabled={busy}
			onclick={save}>{busy ? '저장 중…' : '저장'}</button
		>
	{/snippet}
</Sheet>

<style>
	.form {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}
	.row2 {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		gap: 12px;
	}
	.hint {
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	.hint.bad {
		color: var(--color-up);
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.chip {
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		min-height: 40px;
		padding: 0 14px;
		border-radius: 999px;
		border: 1px solid var(--color-line);
		background: var(--color-surface);
		color: var(--color-muted);
		font-size: var(--text-sm);
		font-weight: 500;
		cursor: pointer;
	}
	.chip:hover {
		background: var(--color-surface-2);
		color: var(--color-text);
	}
	.chip[aria-checked='true'] {
		background: var(--mw-stone) !important;
		color: var(--mw-stone-ink) !important;
		box-shadow: var(--mw-stone-sh) !important;
		border-color: transparent !important;
		border-radius: 8px;
		font-weight: 700;
	}
	.chip[aria-checked='true']:focus-visible {
		outline: 2px solid var(--mw-stone-ink);
		outline-offset: -3px;
	}
	.chip:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.tog {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: var(--text-sm);
		color: var(--color-text);
		min-height: 40px;
	}
	.arch-btn {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 2px;
		padding: 12px 14px;
		border-radius: var(--radius-md);
		border: 1px solid var(--color-line);
		background: var(--color-surface-2);
		color: var(--color-text);
		font-weight: 700;
		text-align: left;
		cursor: pointer;
	}
	.arch-btn span {
		font-weight: 400;
		font-size: var(--text-xs);
		color: var(--color-muted);
	}
	.msg {
		flex: 1 1 100%;
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-muted);
	}
	@media (max-width: 639px) {
		.row2 {
			grid-template-columns: minmax(0, 1fr);
		}
	}
</style>
