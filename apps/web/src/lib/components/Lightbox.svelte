<script lang="ts">
	import Icon from './Icon.svelte';
	import { archiveStore } from '$lib/stores/archive.svelte';
	import { ui } from '$lib/ui/ui.svelte';
	import { GRADE_LABEL, MEDIA_LABEL, cleanName, isPdf, prettyCaption, sourceHeading } from '$lib/ui/format';
	import { personById } from '$lib/ui/research';
	import { fadeIn, fadeOut } from '$lib/ui/motion';

	const box = $derived(ui.lightbox!);
	const item = $derived(box.items[box.index]!);
	const pdf = $derived(isPdf(item));
	const hasTranscript = $derived(Boolean(item.transcript?.trim()));
	const transcriptBlocks = $derived.by(() => {
		if (!item.transcript?.trim()) return [];
		return item.transcript
			.split(/\n{2,}/)
			.map((block) => block.trim())
			.filter(Boolean)
			.map((block) => ({
				isHeading: /^[A-Z0-9 &/–—-]{4,}$/.test(block),
				lines: block.split('\n').map((l) => l.trim()).filter(Boolean)
			}));
	});
	const transcriptGrade = $derived(item.transcriptEpistemic ?? 'verified');
	let mobileTab = $state<'scan' | 'transcript'>('scan');
	let transcriptCopied = $state(false);
	let transcriptCopyTimer: ReturnType<typeof setTimeout> | undefined;
	const source = $derived(
		item.sourceId ? archiveStore.bundle?.sources.find((s) => s.id === item.sourceId) : undefined
	);
	const mentioned = $derived(
		item.mentions.map((id) => personById(id)).filter((p) => p !== undefined)
	);

	// Zoom, pan, rotation & forensic enhancement live in screen space.
	let scale = $state(1);
	let tx = $state(0);
	let ty = $state(0);
	let rotation = $state(0);
	let enhanced = $state(false);
	let hashCopied = $state(false);
	let copyTimer: ReturnType<typeof setTimeout> | undefined;
	let dragging = $state(false);
	let loaded = $state(false);
	/** The file is missing or is not an image the browser can decode. */
	let failed = $state(false);
	let stageEl: HTMLDivElement | null = $state(null);
	let rootEl: HTMLDivElement | null = $state(null);
	const zoomed = $derived(scale > 1.01);

	function reset() {
		scale = 1;
		tx = 0;
		ty = 0;
		rotation = 0;
		enhanced = false;
	}

	function rotate90() {
		rotation = (rotation + 90) % 360;
	}

	async function copySha256() {
		if (!item.sha256) return;
		try {
			await navigator.clipboard.writeText(item.sha256);
			hashCopied = true;
			clearTimeout(copyTimer);
			copyTimer = setTimeout(() => (hashCopied = false), 1800);
		} catch {
			// Ignore clipboard permission errors in headless/insecure contexts
		}
	}

	async function copyTranscript() {
		if (!item.transcript) return;
		try {
			await navigator.clipboard.writeText(item.transcript);
			transcriptCopied = true;
			clearTimeout(transcriptCopyTimer);
			transcriptCopyTimer = setTimeout(() => (transcriptCopied = false), 1800);
		} catch {
			// Ignore clipboard permission errors in headless/insecure contexts
		}
	}

	$effect(() => {
		void box.index;
		reset();
		hashCopied = false;
		transcriptCopied = false;
		mobileTab = 'scan';
		loaded = false;
		failed = false;
	});

	$effect(() => {
		const previous = document.activeElement as HTMLElement | null;
		rootEl?.focus({ preventScroll: true });
		return () => previous?.focus?.({ preventScroll: true });
	});

	function step(delta: number) {
		const count = box.items.length;
		ui.lightbox = { items: box.items, index: (box.index + delta + count) % count };
	}

	function zoomAt(clientX: number, clientY: number, next: number) {
		const rect = stageEl?.getBoundingClientRect();
		if (!rect) return;
		const target = Math.min(6, Math.max(1, next));
		// Keep the point under the cursor fixed while the scale changes.
		const cx = clientX - (rect.left + rect.width / 2);
		const cy = clientY - (rect.top + rect.height / 2);
		const ratio = target / scale;
		tx = cx - (cx - tx) * ratio;
		ty = cy - (cy - ty) * ratio;
		scale = target;
		if (target === 1) {
			tx = 0;
			ty = 0;
		}
	}

	let start: { x: number; y: number; tx: number; ty: number } | null = null;
	let moved = false;

	function onPointerDown(event: PointerEvent) {
		if (pdf || failed) return;
		start = { x: event.clientX, y: event.clientY, tx, ty };
		moved = false;
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
	}
	function onPointerMove(event: PointerEvent) {
		if (!start) return;
		const dx = event.clientX - start.x;
		const dy = event.clientY - start.y;
		if (Math.hypot(dx, dy) > 4) moved = true;
		if (zoomed && moved) {
			dragging = true;
			tx = start.tx + dx;
			ty = start.ty + dy;
		}
	}
	function onPointerUp(event: PointerEvent) {
		if (!start) return;
		const wasDrag = moved;
		start = null;
		dragging = false;
		if (!wasDrag) zoomAt(event.clientX, event.clientY, zoomed ? 1 : 2.5);
	}
	function onWheel(event: WheelEvent) {
		if (pdf || failed) return;
		event.preventDefault();
		zoomAt(event.clientX, event.clientY, scale * Math.exp(-event.deltaY * 0.002));
	}

	$effect(() => {
		const el = stageEl;
		if (!el) return;
		el.addEventListener('wheel', onWheel, { passive: false });
		return () => el.removeEventListener('wheel', onWheel);
	});

	/** Tab stays inside the viewer: the page behind it is inert while this is open. */
	function trapTab(event: KeyboardEvent) {
		if (!rootEl) return;
		const stops = [
			...rootEl.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), [tabindex]:not([tabindex="-1"])')
		].filter((el) => el.getClientRects().length > 0);
		if (stops.length === 0) {
			event.preventDefault();
			return;
		}
		const first = stops[0]!;
		const last = stops[stops.length - 1]!;
		const current = document.activeElement;
		const outside = !current || current === rootEl || !rootEl.contains(current);
		if (event.shiftKey ? outside || current === first : outside || current === last) {
			event.preventDefault();
			(event.shiftKey ? last : first).focus();
		}
	}

	function onKeydown(event: KeyboardEvent) {
		if (event.key === 'Tab') {
			trapTab(event);
		} else if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			if (zoomed) reset();
			else ui.closeLightbox();
		} else if (event.key === 'ArrowRight') step(1);
		else if (event.key === 'ArrowLeft') step(-1);
		else if (event.key === '+' || event.key === '=') scale = Math.min(6, scale * 1.4);
		else if (event.key === '-') {
			scale = Math.max(1, scale / 1.4);
			if (scale === 1) reset();
		} else if (event.key === '0') reset();
		else if ((event.key === 'r' || event.key === 'R') && !pdf && !failed) rotate90();
		else if ((event.key === 'e' || event.key === 'E') && !pdf && !failed) enhanced = !enhanced;
	}

	function openPerson(personId: string) {
		ui.closeLightbox();
		ui.openPerson(personId, { expand: true });
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
	class="lightbox"
	role="dialog"
	aria-modal="true"
	aria-label="Evidence viewer"
	tabindex="-1"
	bind:this={rootEl}
	onkeydown={onKeydown}
	in:fadeIn={{ duration: 200 }}
	out:fadeOut
>
	<header class="bar">
		<p class="kicker bar-meta">
			<span class="num">{box.index + 1} / {box.items.length}</span>
			<span>·</span>
			<span>{MEDIA_LABEL[item.category]}</span>
			{#if item.date?.raw}<span>·</span><span>{item.date.raw}</span>{/if}
		</p>
		<div class="bar-tools">
			{#if hasTranscript}
				<div class="mobile-pane-tabs" role="tablist" aria-label="Evidence view">
					<button
						type="button"
						role="tab"
						class={['tool-chip', mobileTab === 'scan' && 'on']}
						aria-selected={mobileTab === 'scan'}
						onclick={() => (mobileTab = 'scan')}
					>
						Scan
					</button>
					<button
						type="button"
						role="tab"
						class={['tool-chip', mobileTab === 'transcript' && 'on']}
						aria-selected={mobileTab === 'transcript'}
						onclick={() => (mobileTab = 'transcript')}
					>
						Transcript
					</button>
				</div>
			{/if}
			{#if !pdf && !failed}
				<button type="button" class="icon-btn" aria-label="Rotate 90 degrees" title="Rotate 90° (R)" onclick={rotate90}>
					<Icon name="rotate" size={16} />
				</button>
				<button
					type="button"
					class={['tool-chip', enhanced && 'on']}
					aria-pressed={enhanced}
					aria-label="Enhance cursive readability"
					title="High-contrast grayscale readability toggle (E)"
					onclick={() => (enhanced = !enhanced)}
				>
					Enhance
				</button>
				<button type="button" class="icon-btn" aria-label="Zoom out" disabled={!zoomed} onclick={() => { scale = Math.max(1, scale / 1.5); if (scale === 1) reset(); }}>
					<Icon name="minus" size={16} />
				</button>
				<span class="num pct">{Math.round(scale * 100)}%</span>
				<button type="button" class="icon-btn" aria-label="Zoom in" disabled={scale >= 6} onclick={() => (scale = Math.min(6, scale * 1.5))}>
					<Icon name="plus" size={16} />
				</button>
			{/if}
			<a class="icon-btn" href={item.src} target="_blank" rel="noopener noreferrer" aria-label="Open the original in a new tab" title="Open the original in a new tab">
				<Icon name="external" size={16} />
			</a>
			<button type="button" class="icon-btn" aria-label="Close viewer" onclick={() => ui.closeLightbox()}>
				<Icon name="close" size={18} />
			</button>
		</div>
	</header>

	<div class={['workspace', hasTranscript && 'split']}>
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class={[
				'stage',
				zoomed && 'zoomed',
				dragging && 'dragging',
				(pdf || failed) && 'still',
				hasTranscript && mobileTab === 'transcript' && 'mobile-hidden'
			]}
			bind:this={stageEl}
			onpointerdown={onPointerDown}
			onpointermove={onPointerMove}
			onpointerup={onPointerUp}
			onpointercancel={() => {
				start = null;
				dragging = false;
			}}
		>
			{#if pdf}
				<div class="pdf-card">
					<Icon name="file" size={34} />
					<p class="pdf-title serif">{prettyCaption(item.caption)}</p>
					<p class="pdf-note">This record is a PDF document.</p>
					<a class="btn btn--lg pdf-open" href={item.src} target="_blank" rel="noopener noreferrer">
						Open the PDF <Icon name="external" size={14} />
					</a>
				</div>
			{:else if failed}
				<div class="pdf-card" role="alert">
					<Icon name="image" size={30} />
					<p class="pdf-title serif">This image could not be shown</p>
					<p class="pdf-note">The file is missing, or it is in a format this browser cannot display.</p>
					{#if box.items.length > 1}
						<button type="button" class="btn pdf-open" onclick={() => step(1)}>
							Next item <Icon name="arrow-right" size={14} />
						</button>
					{/if}
				</div>
			{:else}
				{#key item.id}
					<img
						class={['image', loaded && 'loaded', enhanced && 'enhanced']}
						src={item.src}
						alt={prettyCaption(item.caption)}
						draggable="false"
						onload={() => (loaded = true)}
						onerror={() => {
							failed = true;
							reset();
						}}
						style:transform="translate({tx}px, {ty}px) scale({scale}) rotate({rotation}deg)"
					/>
				{/key}
				{#if !loaded}<span class="loading"><Icon name="spinner" size={20} spin /></span>{/if}
			{/if}

			{#if box.items.length > 1}
				<button type="button" class="nav nav--prev" aria-label="Previous item" onclick={(e) => { e.stopPropagation(); step(-1); }}>
					<Icon name="chevron-left" size={22} />
				</button>
				<button type="button" class="nav nav--next" aria-label="Next item" onclick={(e) => { e.stopPropagation(); step(1); }}>
					<Icon name="chevron-right" size={22} />
				</button>
			{/if}
		</div>

		{#if hasTranscript}
			<aside
				class={['transcript-pane scroll-y', mobileTab === 'scan' && 'mobile-hidden']}
				aria-label="Readable primary transcript"
			>
				<div class="tr-head">
					<div class="tr-head-left">
						<span class="kicker tr-kicker">Readable Transcript</span>
						<span class="tr-badge" data-grade={transcriptGrade}>{GRADE_LABEL[transcriptGrade]}</span>
					</div>
					<button type="button" class="tool-chip" onclick={copyTranscript}>
						{transcriptCopied ? 'Copied' : 'Copy text'}
					</button>
				</div>
				<div class="tr-body">
					{#each transcriptBlocks as block, bi (bi)}
						{#if block.isHeading}
							<h3 class="tr-heading">{block.lines.join(' ')}</h3>
						{:else}
							<p class="tr-para">
								{#each block.lines as line, li (li)}
									{#if li > 0}<br />{/if}{line}
								{/each}
							</p>
						{/if}
					{/each}
				</div>
			</aside>
		{/if}
	</div>

	<footer class="caption">
		<p class="cap-title serif">{prettyCaption(item.caption)}</p>
		{#if source}
			<p class="cap-source">{sourceHeading(source.title, source.citation, source.url)}</p>
		{/if}
		{#if mentioned.length > 0}
			<div class="cap-people">
				<span class="kicker">Names</span>
				{#each mentioned.slice(0, 6) as person (person.id)}
					<button type="button" class="cap-person" onclick={() => openPerson(person.id)}>
						{cleanName(person.displayName)}
					</button>
				{/each}
				{#if mentioned.length > 6}<span class="num cap-more">+{mentioned.length - 6}</span>{/if}
			</div>
		{/if}
		{#if item.sha256}
			<button
				type="button"
				class="sha-badge num"
				title="Full SHA-256: {item.sha256} — click to copy"
				onclick={copySha256}
			>
				<Icon name={hashCopied ? 'check' : 'shield'} size={12} />
				<span>{hashCopied ? 'SHA-256 copied' : `SHA-256 ${item.sha256.slice(0, 12)}…`}</span>
			</button>
		{/if}
		{#if !pdf && !failed}
			<p class="cap-hint kicker">{zoomed ? 'Drag to pan · click to reset' : 'Click to zoom · R rotate · E enhance'}</p>
		{/if}
	</footer>
</div>

<style>
	/* The viewer is always dark: evidence is read against black. */
	.lightbox {
		--lb-ink: oklch(0.96 0.004 85);
		--lb-dim: oklch(0.72 0.006 85);
		--lb-line: oklch(1 0 0 / 0.14);
		position: fixed;
		inset: 0;
		z-index: 110;
		display: grid;
		grid-template-rows: auto minmax(0, 1fr) auto;
		background: oklch(0.11 0.004 260 / 0.97);
		color: var(--lb-ink);
		outline: none;
		overscroll-behavior: contain;
	}
	.bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 8px 10px 8px 20px;
		border-bottom: 1px solid var(--lb-line);
	}
	.bar-meta {
		display: flex;
		gap: 8px;
		min-width: 0;
		color: var(--lb-dim);
		white-space: nowrap;
		overflow: hidden;
	}
	.bar-meta .num {
		color: var(--lb-ink);
	}
	.bar-tools {
		display: flex;
		align-items: center;
		gap: 2px;
		flex: none;
	}
	.lightbox .icon-btn {
		color: var(--lb-dim);
	}
	.pct {
		width: 44px;
		text-align: center;
		font-size: 11px;
		color: var(--lb-dim);
	}
	.tool-chip {
		height: 28px;
		padding: 0 9px;
		margin: 0 4px;
		border: 1px solid var(--lb-line);
		border-radius: var(--r-sm);
		font-size: 11.5px;
		font-weight: 500;
		color: var(--lb-dim);
		transition: color 120ms ease-out, border-color 120ms ease-out, background-color 120ms ease-out;
	}
	.tool-chip.on {
		border-color: var(--lb-ink);
		background: oklch(1 0 0 / 0.16);
		color: var(--lb-ink);
	}
	.image.enhanced {
		filter: grayscale(1) contrast(1.55) brightness(1.06);
	}
	.sha-badge {
		grid-column: 2;
		grid-row: 2;
		justify-self: end;
		display: inline-flex;
		align-items: center;
		gap: 5px;
		height: 26px;
		padding: 0 9px;
		border: 1px solid var(--lb-line);
		border-radius: var(--r-xs);
		font-size: 10.5px;
		color: var(--lb-dim);
		white-space: nowrap;
		transition: color 120ms ease-out, border-color 120ms ease-out;
	}
	.sha-badge:hover {
		color: var(--lb-ink);
		border-color: var(--lb-ink);
	}

	.workspace {
		position: relative;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		min-height: 0;
		overflow: hidden;
	}
	.workspace.split {
		grid-template-columns: minmax(0, 1.15fr) minmax(340px, 0.85fr);
	}
	.mobile-pane-tabs {
		display: none;
	}
	.transcript-pane {
		display: flex;
		flex-direction: column;
		min-height: 0;
		border-left: 1px solid var(--lb-line);
		background: oklch(0.14 0.005 260 / 0.96);
		padding: 16px 22px 24px;
	}
	.tr-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding-bottom: 12px;
		border-bottom: 1px solid var(--lb-line);
	}
	.tr-head-left {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
	.tr-kicker {
		color: var(--lb-dim);
	}
	.tr-badge {
		display: inline-flex;
		align-items: center;
		padding: 2px 8px;
		border: 1px solid oklch(0.75 0.12 155 / 0.45);
		border-radius: 999px;
		background: oklch(0.75 0.12 155 / 0.14);
		color: oklch(0.88 0.1 155);
		font-size: 10.5px;
		font-weight: 500;
	}
	.tr-body {
		margin-top: 14px;
		display: flex;
		flex-direction: column;
		gap: 12px;
	}
	.tr-heading {
		margin-top: 8px;
		font-size: 10.5px;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--lb-dim);
	}
	.tr-para {
		font-family: var(--font-serif);
		font-size: 15.5px;
		line-height: 1.62;
		color: var(--lb-ink);
		overflow-wrap: anywhere;
	}

	.stage {
		position: relative;
		display: grid;
		place-items: center;
		min-height: 0;
		overflow: hidden;
		cursor: zoom-in;
		touch-action: none;
		user-select: none;
		-webkit-user-select: none;
	}
	.stage.zoomed {
		cursor: grab;
	}
	.stage.dragging {
		cursor: grabbing;
	}
	.stage.still {
		cursor: default;
	}
	.image {
		max-width: calc(100% - 140px);
		max-height: calc(100% - 40px);
		object-fit: contain;
		outline: 1px solid oklch(1 0 0 / 0.1);
		outline-offset: -1px;
		opacity: 0;
		transition:
			opacity 200ms ease-out,
			transform 250ms var(--ease);
		will-change: transform;
	}
	.image.loaded {
		opacity: 1;
	}
	.dragging .image {
		transition: opacity 200ms ease-out;
	}
	.loading {
		position: absolute;
		color: var(--lb-dim);
	}
	.pdf-card {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 10px;
		max-width: 440px;
		padding: 40px 32px;
		border: 1px solid var(--lb-line);
		border-radius: var(--r-lg);
		text-align: center;
		color: var(--lb-dim);
		cursor: default;
	}
	.pdf-title {
		font-size: 24px;
		line-height: 1.2;
		color: var(--lb-ink);
		overflow-wrap: anywhere;
	}
	.pdf-note {
		font-size: 13px;
	}
	.pdf-open {
		margin-top: 8px;
		border-color: var(--lb-ink);
		color: var(--lb-ink);
	}

	.nav {
		position: absolute;
		top: 50%;
		display: grid;
		place-items: center;
		width: 48px;
		height: 64px;
		border-radius: var(--r-sm);
		color: var(--lb-dim);
		translate: 0 -50%;
		transition:
			color 150ms ease-out,
			background-color 150ms ease-out,
			scale 150ms ease-out;
	}
	.nav:not(:disabled):active {
		scale: 0.96;
	}
	.nav--prev {
		left: 8px;
	}
	.nav--next {
		right: 8px;
	}

	.caption {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: baseline;
		gap: 6px 24px;
		padding: 14px 20px 16px;
		border-top: 1px solid var(--lb-line);
	}
	.cap-title {
		font-size: 19px;
		line-height: 1.25;
		overflow-wrap: anywhere;
	}
	.cap-source {
		grid-column: 1;
		font-size: 12.5px;
		color: var(--lb-dim);
		overflow-wrap: anywhere;
	}
	.cap-people {
		grid-column: 1;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 12px;
		margin-top: 2px;
	}
	.cap-people .kicker,
	.cap-hint {
		color: var(--lb-dim);
	}
	.cap-person {
		min-height: 28px;
		font-size: 13px;
		text-decoration: underline;
		text-decoration-color: var(--lb-line);
		text-underline-offset: 3px;
	}
	.cap-more {
		font-size: 11px;
		color: var(--lb-dim);
	}
	.cap-hint {
		grid-column: 2;
		grid-row: 1;
		white-space: nowrap;
	}

	@media (hover: hover) and (pointer: fine) {
		.lightbox .icon-btn:not(:disabled):hover,
		.nav:hover {
			background: oklch(1 0 0 / 0.08);
			color: var(--lb-ink);
		}
		.cap-person:hover {
			text-decoration-color: var(--lb-ink);
		}
		.pdf-open:hover {
			background: oklch(1 0 0 / 0.08);
		}
	}

	@media (max-width: 899px) {
		.workspace.split {
			grid-template-columns: minmax(0, 1fr);
		}
		.mobile-hidden {
			display: none !important;
		}
		.mobile-pane-tabs {
			display: inline-flex;
			align-items: center;
			gap: 2px;
			grid-column: 1 / -2;
			grid-row: 2;
		}
		.transcript-pane {
			border-left: 0;
			padding: 14px 16px 20px;
		}
		.bar {
			display: grid;
			grid-template-columns: minmax(0, 1fr) auto auto auto auto auto 44px;
			align-items: center;
			padding: 4px 6px 6px 12px;
			gap: 2px 4px;
			max-width: 100%;
			overflow: hidden;
		}
		.bar-meta {
			grid-column: 1 / -2;
			grid-row: 1;
			min-width: 0;
			overflow: hidden;
			text-overflow: ellipsis;
		}
		.bar-tools {
			display: contents;
		}
		.bar-tools > button[aria-label='Close viewer'] {
			grid-column: -2 / -1;
			grid-row: 1;
			justify-self: end;
			min-width: 44px;
			min-height: 44px;
		}
		.bar-tools > :not([aria-label='Close viewer']) {
			grid-row: 2;
		}
		.bar-tools .icon-btn,
		.bar-tools .tool-chip {
			min-height: 38px;
		}
		.bar-tools .icon-btn {
			min-width: 38px;
		}
		.pct {
			display: none;
		}
		.image {
			max-width: 100%;
			max-height: 100%;
		}
		.nav {
			top: 50%;
			bottom: auto;
			width: 40px;
			height: 44px;
			background: oklch(0 0 0 / 0.55);
			translate: 0 -50%;
		}
		.nav--prev {
			left: 6px;
		}
		.nav--next {
			right: 6px;
		}
		.caption {
			grid-template-columns: minmax(0, 1fr);
			max-width: 100%;
			overflow: hidden;
			padding: 10px 14px calc(12px + env(safe-area-inset-bottom, 0px));
		}
		.cap-hint {
			display: none;
		}
		.sha-badge {
			grid-column: 1;
			grid-row: auto;
			justify-self: start;
			margin-top: 4px;
		}
		.cap-title {
			font-size: 16px;
		}
		.cap-person {
			min-height: 40px;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.image {
			transition: opacity 150ms ease-out;
		}
	}
</style>
