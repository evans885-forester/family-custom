<script lang="ts">
	import Icon from './Icon.svelte';
	import { archiveStore } from '$lib/stores/archive.svelte';
	import { ui } from '$lib/ui/ui.svelte';
	import { familySideOf, getKinshipAnchors } from '$lib/ui/family-context';
	import { cleanName, lifespan } from '$lib/ui/format';

	interface Props {
		compact?: boolean;
	}

	let { compact = false }: Props = $props();

	const bundle = $derived(archiveStore.bundle);
	const anchors = $derived(bundle ? getKinshipAnchors(bundle) : []);
	const activeAnchor = $derived(
		ui.kinshipAnchorId ? (anchors.find((a) => a.id === ui.kinshipAnchorId) ?? null) : null
	);

	// If stored anchor is not present in the currently loaded bundle, silently clear it
	$effect(() => {
		if (bundle && ui.kinshipAnchorId && !anchors.some((a) => a.id === ui.kinshipAnchorId)) {
			ui.setKinshipAnchor(null);
		}
	});
</script>

{#if anchors.length > 0}
	<div class={['kinship-lens', compact && 'compact']} role="region" aria-label="Start from someone you know">
		<label class="lens-field">
			<span class="lens-label">
				<Icon name="target" size={13} />
				<span>Start from someone you know</span>
			</span>
			<select
				class="select lens-select"
				aria-label="Choose a close ancestor to see relationships"
				value={activeAnchor?.id ?? ''}
				onchange={(e) => ui.setKinshipAnchor(e.currentTarget.value || null)}
			>
				<option value="">Choose an ancestor…</option>
				{#each anchors as person (person.id)}
					{const side = $derived(familySideOf(person))}
					<option value={person.id}>
						{cleanName(person.displayName)} ({lifespan(person)}){side ? ` · ${side.replace(' Side', '')}` : ''}
					</option>
				{/each}
			</select>
		</label>
		{#if activeAnchor}
			<button
				type="button"
				class="btn btn--sm btn--ghost lens-reset"
				aria-label="Reset kinship anchor"
				onclick={() => ui.setKinshipAnchor(null)}
			>
				<Icon name="close" size={12} /> Reset
			</button>
		{/if}
	</div>
{/if}

<style>
	.kinship-lens {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 10px;
		padding: 7px 10px 7px 12px;
		border: 1px solid var(--line-strong);
		border-radius: var(--r-md);
		background: var(--surface);
		max-width: 100%;
	}
	.kinship-lens.compact {
		padding: 4px 8px 4px 10px;
		border-radius: var(--r-sm);
	}
	.lens-field {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		min-width: 0;
		max-width: 100%;
	}
	.lens-label {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 12px;
		font-weight: 500;
		color: var(--ink-2);
		white-space: nowrap;
	}
	.lens-select {
		max-width: 280px;
		height: 30px;
		font-size: 12.5px;
	}
	.lens-reset {
		flex: none;
	}
	@media (max-width: 899px) {
		.kinship-lens {
			width: 100%;
			justify-content: space-between;
		}
		.lens-field {
			flex: 1;
		}
		.lens-select {
			width: 100%;
			max-width: none;
		}
	}
</style>
