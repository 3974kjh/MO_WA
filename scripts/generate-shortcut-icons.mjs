#!/usr/bin/env node
/**
 * t526 설치 앱 바로가기(manifest shortcuts) 아이콘 생성기.
 * 하단·더보기 내비와 같은 Lucide 글리프를 2번 밀키 바둑돌 바탕(#ECF8F3→#D6ECE4 세로 그라데이션, PPMB-112 §41) 위에
 * 잉크색(#073F39) 선으로 그린다.
 * 꽉 찬 정사각형 + 글리프는 가운데 50% 안(마스커블 안전 영역 80% 원 안쪽)이라 원·둥근 사각 마스크 모두 안전.
 * 출력: static/shortcuts/<id>-96.png, <id>-192.png (커밋한다. 다시 만들 때만 실행)
 * Usage: node scripts/generate-shortcut-icons.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const BG_TOP = '#ECF8F3';
const BG_BOT = '#D6ECE4';
const INK = '#073F39';
const ICONS = {
	briefings: 'file-text',
	portfolio: 'chart-pie',
	journal: 'notebook',
	realestate: 'building',
	stocks: 'chart-line',
	settings: 'settings'
};
const root = new URL('../', import.meta.url);

function lucideNodes(name) {
	const src = readFileSync(
		new URL(`node_modules/@lucide/svelte/dist/icons/${name}.svelte`, root),
		'utf8'
	);
	const m = src.match(/__iconData = (\{.*?\});\n/);
	if (!m) throw new Error(`lucide ${name}: __iconData not found`);
	return JSON.parse(m[1]).node;
}
function svg(name, size) {
	const g = lucideNodes(name)
		.map(([tag, attrs]) => {
			const a = Object.entries(attrs)
				.filter(([k]) => k !== 'key')
				.map(([k, v]) => `${k}="${v}"`)
				.join(' ');
			return `<${tag} ${a}/>`;
		})
		.join('');
	const glyph = size * 0.5;
	const off = (size - glyph) / 2;
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${BG_TOP}"/><stop offset="1" stop-color="${BG_BOT}"/></linearGradient></defs><rect width="${size}" height="${size}" fill="url(#bg)"/><g transform="translate(${off} ${off}) scale(${glyph / 24})" fill="none" stroke="${INK}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${g}</g></svg>`;
}

mkdirSync(new URL('static/shortcuts/', root), { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage();
for (const [id, name] of Object.entries(ICONS)) {
	for (const size of [96, 192]) {
		await page.setViewportSize({ width: size, height: size });
		await page.setContent(
			`<html><body style="margin:0;background:${BG_TOP}">${svg(name, size)}</body></html>`
		);
		const png = await page.locator('svg').screenshot({ omitBackground: false });
		writeFileSync(new URL(`static/shortcuts/${id}-${size}.png`, root), png);
	}
}
await browser.close();
console.log('shortcut icons:', Object.keys(ICONS).length * 2);
