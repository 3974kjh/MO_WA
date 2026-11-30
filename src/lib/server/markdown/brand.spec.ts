import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * SanitizedHtml 브랜드는 sanitize 직후(render.ts)와 검사된 캐시 히트(cacheRead.ts)에서만 만든다.
 * L-1(FE-15 리뷰): 정규식 한 줄 비교 대신 모든 import·export-from·동적 import 지정자를 실제 경로로 풀어 비교하고
 * (`./../brand.js`, `../markdown/brand.ts`, `$lib/server/markdown/brand.js` 등), 꺾쇠 캐스트 `<SanitizedHtml>x`도 막는다.
 */
const root = new URL('../../../../', import.meta.url).pathname;
const BRAND = join(root, 'src/lib/server/markdown/brand');

function sourceFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const p = join(dir, name);
		if (statSync(p).isDirectory()) return sourceFiles(p);
		return /\.(ts|js|mjs|cjs|svelte)$/.test(p) && !/\.spec\.ts$/.test(p) ? [p] : [];
	});
}

/**
 * 지정자 수집(IP-1 Nit-2): 정규식 대신 TypeScript 파서로 import·export-from·import()·require()·import 타입을 모은다.
 * 그래서 지정자 앞 주석(`import(/* x *\/ '…')`)·줄바꿈에 속지 않고, 주석·문자열 속 "import(" 글자는 세지 않는다.
 * 인자가 문자열 리터럴이 아닌 import()/require()(변수·`${}` 템플릿·연결)는 computed로 따로 센다 — 어디로 가는지
 * 정적으로 알 수 없으므로 src 안에서는 0이어야 한다(아래 시험).
 */
function scriptOf(file: string, src: string): string {
	if (!file.endsWith('.svelte')) return src;
	return [...src.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
}

function collectSpecifiers(file: string, src: string): { specs: string[]; computed: string[] } {
	const kind = /\.(js|mjs|cjs)$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
	const sf = ts.createSourceFile(file, scriptOf(file, src), ts.ScriptTarget.Latest, true, kind);
	const specs: string[] = [];
	const computed: string[] = [];
	const lit = (n: ts.Node | undefined) =>
		n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) ? n.text : null;
	const visit = (n: ts.Node) => {
		if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier) {
			const v = lit(n.moduleSpecifier);
			if (v !== null) specs.push(v);
		} else if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference)) {
			const v = lit(n.moduleReference.expression);
			if (v !== null) specs.push(v);
		} else if (ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument)) {
			const v = lit(n.argument.literal);
			if (v !== null) specs.push(v);
		} else if (
			ts.isCallExpression(n) &&
			(n.expression.kind === ts.SyntaxKind.ImportKeyword ||
				(ts.isIdentifier(n.expression) && n.expression.text === 'require'))
		) {
			const v = lit(n.arguments[0]);
			if (v !== null) specs.push(v);
			else computed.push(n.getText(sf).slice(0, 80));
		}
		ts.forEachChild(n, visit);
	};
	visit(sf);
	return { specs, computed };
}

/** 지정자를 확장자 없는 절대 경로로. 패키지 이름이면 null */
function resolveSpecifier(file: string, spec0: string): string | null {
	const spec = spec0.replace(/[?#].*$/, '');
	let p: string;
	if (spec.startsWith('$lib/')) p = join(root, 'src/lib', spec.slice(5));
	else if (spec.startsWith('.')) p = resolve(dirname(file), spec);
	// Vite는 '/src/…'를 프로젝트 루트 기준으로 푼다(Nit-2 ①). 파일 시스템 절대 경로도 그대로 비교
	else if (spec.startsWith(root)) p = spec;
	else if (spec.startsWith('/')) p = join(root, spec.slice(1));
	else return null;
	return p.replace(/\/index$/, '').replace(/\.(ts|js|mjs|cjs)$/, '');
}

function importsModule(file: string, src: string, target: string): boolean {
	return collectSpecifiers(file, src).specs.some((s) => resolveSpecifier(file, s) === target);
}
const importsBrand = (file: string, src: string) => importsModule(file, src, BRAND);

/** `as SanitizedHtml`, `<SanitizedHtml>expr`(꺾쇠 캐스트). `Promise<SanitizedHtml>` 같은 타입 인자는 제외 */
function hasBrandCast(src: string): boolean {
	if (/\bas\s+SanitizedHtml\b/.test(src)) return true;
	const withoutTypeArgs = src.replace(/[\w$]\s*<\s*SanitizedHtml\s*>/g, '');
	return /<\s*SanitizedHtml\s*>/.test(withoutTypeArgs);
}

describe('SanitizedHtml 브랜드 생성 위치', () => {
	it('brand.ts는 render.ts·cacheRead.ts·plainText.ts·cacheSlices.ts만 import한다(경로를 풀어서 비교)', () => {
		const hits = sourceFiles(join(root, 'src'))
			.filter((p) => importsBrand(p, readFileSync(p, 'utf8')))
			.map((p) => relative(root, p))
			.sort();
		expect(hits).toEqual([
			'src/lib/server/markdown/cacheRead.ts',
			// IP-1 M-2: 이미 살균된 렌더 결과의 최상위 자식 범위만 브랜드(자유 HTML 입력 없음 — cacheSlices.ts 주석)
			'src/lib/server/markdown/cacheSlices.ts',
			'src/lib/server/markdown/plainText.ts',
			'src/lib/server/markdown/render.ts'
		]);
	});
	it('cacheSlices(sanitizedTopLevelSlices)는 /principles 절 나누기(shape.ts)에서만 쓴다', () => {
		const SLICES = join(root, 'src/lib/server/markdown/cacheSlices');
		const hits = sourceFiles(join(root, 'src'))
			.filter((p) => importsModule(p, readFileSync(p, 'utf8'), SLICES))
			.map((p) => relative(root, p));
		expect(hits).toEqual(['src/lib/server/principles/shape.ts']);
	});
	it('src 안에 경로를 정적으로 알 수 없는 import()·require()가 없다(가드가 놓칠 수 있는 형태, Nit-2 ③)', () => {
		const hits = sourceFiles(join(root, 'src')).flatMap((p) =>
			collectSpecifiers(p, readFileSync(p, 'utf8')).computed.map(
				(c) => `${relative(root, p)}: ${c}`
			)
		);
		expect(hits).toEqual([]);
	});
	it('src 어디에서도 SanitizedHtml 캐스트(as·꺾쇠)는 brand.ts에만 있다', () => {
		const hits = sourceFiles(join(root, 'src'))
			.filter((p) => hasBrandCast(readFileSync(p, 'utf8')))
			.map((p) => relative(root, p));
		expect(hits).toEqual(['src/lib/server/markdown/brand.ts']);
	});
	it('검사기 자체: 우회 형태를 잡는다', () => {
		const f = join(root, 'src/lib/server/repo/x.ts');
		const g = join(root, 'src/lib/server/markdown/sub/y.ts');
		expect(importsBrand(f, "import { asSanitized } from '../markdown/brand.js';")).toBe(true);
		expect(importsBrand(g, "import { asSanitized } from './../brand.js';")).toBe(true);
		expect(importsBrand(g, "export { asSanitized } from '../brand';")).toBe(true);
		expect(importsBrand(f, "const m = await import('$lib/server/markdown/brand.ts');")).toBe(true);
		expect(importsBrand(f, "import x from '$lib/components/brand/MoWaLogo.svelte';")).toBe(false);
		// Nit-2: '/src/…' 지정자, 지정자 앞 주석, 줄바꿈, 쿼리 접미사
		expect(importsBrand(f, "import { asSanitized } from '/src/lib/server/markdown/brand';")).toBe(
			true
		);
		expect(importsBrand(f, "export * from '/src/lib/server/markdown/brand.ts?x=1';")).toBe(true);
		expect(importsBrand(f, "const m = await import(/* x */ '$lib/server/markdown/brand');")).toBe(
			true
		);
		expect(importsBrand(f, "const m = await import(\n // y\n '../markdown/brand.js'\n);")).toBe(
			true
		);
		expect(importsBrand(f, "type T = import('$lib/server/markdown/brand').X;")).toBe(true);
		expect(importsBrand(f, "const m = require( /*z*/ '../markdown/brand');")).toBe(true);
		// 주석·문자열 속 글자는 import가 아니다
		expect(
			importsBrand(f, "// import('../markdown/brand')\nconst s = \"from '../markdown/brand'\";")
		).toBe(false);
		const cmp = (src: string) => collectSpecifiers(f, src).computed.length;
		expect(cmp('const n = "brand"; await import(`$lib/server/markdown/${n}`);')).toBe(1);
		expect(cmp("await import('$lib/server/markdown/' + n);")).toBe(1);
		expect(cmp('await import(/* @vite-ignore */ url);')).toBe(1);
		expect(cmp('const r = require(name);')).toBe(1);
		expect(cmp("await import(`$lib/server/markdown/brand`); await import('./a');")).toBe(0);
		const svelte = join(root, 'src/routes/x/+page.svelte');
		expect(
			importsBrand(
				svelte,
				"<script lang=\"ts\">\n\timport { asSanitized } from '$lib/server/markdown/brand';\n</script>\n<p>import('x')</p>"
			)
		).toBe(true);
		expect(importsBrand(f, "import { a } from './brandish';")).toBe(false);
		expect(hasBrandCast('const h = <SanitizedHtml>raw;')).toBe(true);
		expect(hasBrandCast('const h = (<SanitizedHtml>(raw));')).toBe(true);
		expect(hasBrandCast('const h = raw as unknown as SanitizedHtml;')).toBe(true);
		expect(hasBrandCast('let p: Promise<SanitizedHtml>; let a: Array< SanitizedHtml >;')).toBe(
			false
		);
	});
});
