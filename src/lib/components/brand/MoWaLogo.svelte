<script lang="ts">
	/**
	 * MO_WA 마크 — 2번 밀키 바둑돌 — PPMB-112 사용자 채택 (handoff §41): 정적 /favicon.svg 를 <img>로 쓴다.
	 * 밀키 표면과 잉크 #073F39 는 라이트·다크 공통이라 테마를 따르지 않는다.
	 * 기본 28×28. 옆에 'MO_WA' 글자가 있으면 SVG는 aria-hidden, 로고만 있는 링크는 aria-label="MO_WA 홈".
	 * 부모 inline-flex items-center gap 10px(gap-2.5) — 글자 줄높이 28px로 마크와 세로 가운데.
	 */
	import { resolve } from '$app/paths';

	let {
		size = 28,
		showWordmark = true,
		link = true,
		label = 'MO_WA 홈'
	}: {
		size?: number;
		showWordmark?: boolean;
		/** true면 홈(/) 링크. 이미 링크 안에 넣을 때는 false */
		link?: boolean;
		/** 링크 접근 이름(로고만 있을 때 필수) */
		label?: string;
	} = $props();
</script>

{#snippet body()}
	<img
		src="/favicon.svg"
		alt=""
		width={size}
		height={size}
		class="block shrink-0"
		aria-hidden="true"
		decoding="async"
	/>
	{#if showWordmark}<span class="mw-logo-text">MO_WA</span>{/if}
{/snippet}

{#if link}
	<a class="mw-logo" href={resolve('/')} aria-label={label}>{@render body()}</a>
{:else}
	<span class="mw-logo">{@render body()}</span>
{/if}

<style>
	.mw-logo {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		color: var(--color-text);
	}
	a.mw-logo:hover {
		text-decoration: none;
	}
	.mw-logo-text {
		font-size: var(--text-lg);
		line-height: 28px;
		font-weight: 800;
		letter-spacing: -0.02em;
	}
</style>
