<script lang="ts">
	/**
	 * t508 이번 달 돈의 흐름(가계 현금흐름 흐름도): 수입 → 고정지출·변동지출·저축·투자 → 남는 돈.
	 * - 값은 받은 그대로 보여 준다(계산·저장 없음). 가운데 세 칸은 수입 대비 비율 막대(회색, 저축·투자만 강조색)
	 * - 넓은 칸(≥560, 컨테이너 기준)은 가로 5열(사이 2열은 갈라지는·모이는 선 SVG), 좁으면 세로(아래 화살표)
	 * - 남는 돈이 마이너스면 파란색(하락 색) + 앞에 −
	 */
	let {
		income,
		fixed,
		variable,
		saving,
		left,
		label = '이번 달 돈의 흐름'
	}: {
		income: number;
		fixed: number;
		variable: number;
		saving: number;
		left: number;
		label?: string;
	} = $props();

	const won = (v: number) => Math.round(Math.abs(v)).toLocaleString('ko-KR');
	const pct = (v: number) => (income > 0 ? Math.max(0, Math.min(100, (v / income) * 100)) : 0);
	let mids = $derived([
		{ k: '고정지출', v: fixed, sav: false },
		{ k: '변동지출', v: variable, sav: false },
		{ k: '저축·투자', v: saving, sav: true }
	]);
</script>

{#snippet fan(out: boolean)}
	<svg class="fan" viewBox="0 0 40 120" preserveAspectRatio="none" aria-hidden="true">
		{#each [20, 60, 100] as y (y)}
			<path
				d={out ? `M0 60 C20 60 20 ${y} 40 ${y}` : `M0 ${y} C20 ${y} 20 60 40 60`}
				fill="none"
				stroke="currentColor"
				stroke-width="1.5"
				vector-effect="non-scaling-stroke"
			/>
		{/each}
	</svg>
{/snippet}

<div class="cf-box">
	<div class="cf" role="group" aria-label={label} data-testid="cash-flow">
		<div class="node src">
			<span class="k">수입</span>
			<b class="num">{won(income)}<small>원</small></b>
		</div>
		{@render fan(true)}
		<span class="dn" aria-hidden="true"></span>
		<ul class="mid">
			{#each mids as m, i (m.k)}
				<li class="node" style:--i={i + 1}>
					<span class="k">{m.k}</span>
					<b class="num">{won(m.v)}<small>원</small></b>
					<span class="bar" aria-hidden="true"
						><span class:sav={m.sav} style:width="{pct(m.v)}%"></span></span
					>
					<span class="p num">수입의 {pct(m.v).toFixed(0)}%</span>
				</li>
			{/each}
		</ul>
		{@render fan(false)}
		<span class="dn" aria-hidden="true"></span>
		<div class="node end" style:--i={4}>
			<span class="k">남는 돈</span>
			<b class="num" class:mw-down={left < 0}
				>{left < 0 ? '\u2212' : ''}{won(left)}<small>원</small></b
			>
		</div>
	</div>
</div>

<style>
	.cf-box {
		container-type: inline-size;
	}
	.cf {
		display: grid;
		gap: 8px;
	}
	.mid {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 8px;
	}
	.node {
		display: grid;
		gap: 2px;
		min-width: 0;
		padding: 10px 14px;
		border: 1px solid var(--color-line);
		border-radius: var(--radius-md);
		background: var(--color-surface-2);
	}
	.src,
	.end {
		align-content: center;
		background: var(--color-surface);
		border-color: var(--color-line-strong);
	}
	.k {
		font-size: var(--text-xs);
		color: var(--color-muted);
		font-weight: 600;
	}
	b {
		font-size: var(--text-md);
		font-weight: 700;
		color: var(--color-text);
	}
	.src b {
		color: var(--color-accent);
	}
	.end b {
		font-size: var(--text-lg);
	}
	small {
		margin-left: 1px;
		font-size: var(--text-xs);
		font-weight: 500;
		color: var(--color-muted);
	}
	.bar {
		display: block;
		height: 4px;
		margin-top: 4px;
		border-radius: 999px;
		background: var(--color-line);
		overflow: hidden;
	}
	.bar span {
		display: block;
		height: 100%;
		border-radius: inherit;
		background: var(--color-subtle);
	}
	.bar span.sav {
		background: var(--color-accent);
	}
	.p {
		font-size: var(--text-xs);
		color: var(--color-subtle);
	}
	.fan {
		display: none;
		width: 100%;
		height: 100%;
		color: var(--color-line-strong);
	}
	/* 좁은 칸: 세로 — 칸 사이 아래 화살표 */
	.dn {
		justify-self: center;
		width: 10px;
		height: 10px;
		border-right: 1.5px solid var(--color-line-strong);
		border-bottom: 1.5px solid var(--color-line-strong);
		transform: rotate(45deg);
		margin: -2px 0 2px;
	}
	@container (min-width: 560px) {
		.cf {
			max-width: 960px;
			grid-template-columns: minmax(0, 1fr) 48px minmax(0, 1.3fr) 48px minmax(0, 1fr);
			align-items: stretch;
			gap: 0;
		}
		.mid {
			grid-column: 3;
			grid-row: 1;
		}
		.src,
		.end {
			align-self: center;
			min-height: 72px;
		}
		.src {
			grid-column: 1;
			grid-row: 1;
		}
		.end {
			grid-column: 5;
			grid-row: 1;
		}
		.fan {
			display: block;
			grid-row: 1;
		}
		.dn {
			display: none;
		}
	}
	@media (prefers-reduced-motion: no-preference) {
		.node {
			animation: cf-in var(--mw-dur-3, 0.28s) var(--mw-ease-out, ease-out) both;
			animation-delay: calc(var(--i, 0) * 70ms);
		}
		.bar span {
			animation: cf-grow 0.6s var(--mw-ease-out, ease-out) both;
			animation-delay: 0.2s;
		}
	}
	@keyframes cf-in {
		from {
			opacity: 0;
			transform: translateY(6px);
		}
	}
	@keyframes cf-grow {
		from {
			width: 0;
		}
	}
</style>
