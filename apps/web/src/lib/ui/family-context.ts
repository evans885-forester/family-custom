import type { PublicPerson, PublishedBundle } from '@found/core/schema';
import { findRelationshipPath } from '$lib/engine';
import { cleanName, shortName } from './format';

export interface HistoricalMilestone {
	id: string;
	startYear: number;
	endYear: number;
	label: string;
	years: string;
	note: string;
}

/**
 * Curated historical context milestones. Always rendered with an explicit
 * "Historical Context" label and visually separated from verified family claims.
 */
export const HISTORICAL_MILESTONES: readonly HistoricalMilestone[] = [
	{
		id: 'rev-war',
		startYear: 1775,
		endYear: 1783,
		label: 'Revolutionary War',
		years: '1775–1783',
		note: 'American War of Independence'
	},
	{
		id: 'ky-statehood',
		startYear: 1792,
		endYear: 1792,
		label: 'Kentucky Statehood',
		years: '1792',
		note: '15th U.S. state admitted from Virginia'
	},
	{
		id: 'lawrence-ky',
		startYear: 1821,
		endYear: 1821,
		label: 'Lawrence Co., KY Formed',
		years: '1821',
		note: 'Carved from Floyd & Greenup Counties along the Big Sandy'
	},
	{
		id: 'civil-war',
		startYear: 1861,
		endYear: 1865,
		label: 'U.S. Civil War',
		years: '1861–1865',
		note: 'Border-state conflict across Kentucky, Virginia & West Virginia'
	},
	{
		id: 'flu-1918',
		startYear: 1918,
		endYear: 1919,
		label: '1918 Flu Pandemic',
		years: '1918–1919',
		note: 'Global influenza outbreak across rural & industrial towns'
	},
	{
		id: 'great-depression',
		startYear: 1929,
		endYear: 1939,
		label: 'Great Depression',
		years: '1929',
		note: 'Economic collapse accelerating Appalachian migration north'
	}
];

export interface StorySpotlight {
	id: string;
	personId: string;
	kicker: string;
	title: string;
	blurb: string;
}

const CURATED_SPOTLIGHTS: readonly StorySpotlight[] = [
	{
		id: 'spot_i0052',
		personId: 'I0052',
		kicker: 'Revolutionary War Patriot',
		title: 'George Pack Sr.',
		blurb: 'Virginia militia soldier (DAR A132846) who migrated from western Virginia to Georges Creek in Lawrence County, KY.'
	},
	{
		id: 'spot_i0054',
		personId: 'I0054',
		kicker: 'Revolutionary War Patriot',
		title: 'John B. "Colonel" Van Hoose Jr.',
		blurb: 'Big Sandy Valley pioneer & Prestonsburg Academy trustee (DAR A118126), enumerated alive at age 95 in 1860.'
	},
	{
		id: 'spot_i0092',
		personId: 'I0092',
		kicker: 'Revolutionary War Patriot',
		title: 'Nathan Preston',
		blurb: '14th Virginia Regiment Continental soldier at Brandywine & Germantown — full Pension File W8532 transcribed.'
	},
	{
		id: 'spot_i0001',
		personId: 'I0001',
		kicker: 'WWII & Ohio Migration',
		title: 'George Willis Matney',
		blurb: 'WWII U.S. Navy electrician who moved from the Appalachian coal belt to 35 years at Federal Glass in Columbus.'
	},
	{
		id: 'spot_i0008',
		personId: 'I0008',
		kicker: 'Primary Record Breakthrough',
		title: 'Frances Hylton Bellomy',
		blurb: 'Her transcribed 1956 Kentucky death certificate resolved both a gravestone date error and a maiden-name myth.'
	}
];

export interface ResolvedSpotlight extends StorySpotlight {
	person: PublicPerson;
}

export function getFeaturedSpotlights(bundle: PublishedBundle): ResolvedSpotlight[] {
	const byId = new Map(bundle.people.map((p) => [p.id, p]));
	const resolved: ResolvedSpotlight[] = [];
	for (const spec of CURATED_SPOTLIGHTS) {
		const person = byId.get(spec.personId);
		if (!person || person.isLiving || person.isRedactedPlaceholder) continue;
		// Strict guard: never surface excluded William Brown (I0085) as a Rev. War patriot
		if (person.id === 'I0085') continue;
		resolved.push({ ...spec, person });
	}
	return resolved;
}

export function milestonesForRange(lo: number, hi: number): HistoricalMilestone[] {
	return HISTORICAL_MILESTONES.filter((m) => m.endYear >= lo && m.startYear <= hi);
}

export function milestonesForDecade(decadeStart: number): HistoricalMilestone[] {
	const decadeEnd = decadeStart + 9;
	return HISTORICAL_MILESTONES.filter((m) => m.startYear >= decadeStart && m.startYear <= decadeEnd);
}

export const SIDE_TAGS = ['Evans–Matney Side', 'Lomax–Grubbs Side'] as const;
export type FamilySideTag = (typeof SIDE_TAGS)[number];

export function familySideOf(person: Pick<PublicPerson, 'tags'> | undefined | null): string | null {
	if (!person?.tags?.length) return null;
	for (const side of SIDE_TAGS) {
		if (person.tags.includes(side)) return side;
	}
	return null;
}

/**
 * Returns ONLY the closest deceased generations (Gen 1–2 deceased ancestors
 * directly below the zero-PII `syn_*` structural bridges). Never includes any
 * living or redacted person.
 */
export function getKinshipAnchors(bundle: PublishedBundle): PublicPerson[] {
	const deceased = bundle.people.filter(
		(p) => !p.isLiving && !p.isRedactedPlaceholder && !p.id.startsWith('syn_')
	);
	if (deceased.length === 0) return [];

	const byId = new Map(deceased.map((p) => [p.id, p]));
	const bridgeAdjacent = new Set<string>();
	for (const rel of bundle.relationships) {
		if (rel.fromId.startsWith('syn_') && byId.has(rel.toId)) bridgeAdjacent.add(rel.toId);
		if (rel.toId.startsWith('syn_') && byId.has(rel.fromId)) bridgeAdjacent.add(rel.fromId);
	}

	let candidates: PublicPerson[];
	if (bridgeAdjacent.size > 0) {
		candidates = [...bridgeAdjacent].map((id) => byId.get(id)!).filter(Boolean);
	} else {
		const gens = deceased
			.map((p) => p.generation)
			.filter((g): g is number => typeof g === 'number');
		const minGen = gens.length > 0 ? Math.min(...gens) : 1;
		candidates = deceased.filter((p) => typeof p.generation === 'number' && p.generation <= minGen + 1);
	}

	return candidates.sort(
		(a, b) =>
			(a.generation ?? 99) - (b.generation ?? 99) ||
			cleanName(a.displayName).localeCompare(cleanName(b.displayName))
	);
}

const kinshipCache = new WeakMap<PublishedBundle, Map<string, string | null>>();

function titleCaseKinship(label: string): string {
	if (!label) return '';
	return label
		.split(' ')
		.map((word) => {
			if (/^\d+(st|nd|rd|th)$/i.test(word)) return word.toLowerCase();
			if (['of', 'in', 'the', 'and', 'or'].includes(word.toLowerCase())) return word.toLowerCase();
			return word
				.split('-')
				.map((part) => (part ? part[0]!.toUpperCase() + part.slice(1) : ''))
				.join('-');
		})
		.join(' ');
}

/**
 * Computes a plain-English relationship badge from a chosen deceased anchor to
 * any deceased target (e.g., "Great-Grandfather of George Willis Matney").
 */
export function computeKinshipBadge(
	bundle: PublishedBundle | null,
	anchorId: string | null,
	targetId: string
): string | null {
	if (!bundle || !anchorId) return null;
	const target = bundle.people.find((p) => p.id === targetId);
	const anchor = bundle.people.find((p) => p.id === anchorId);
	if (!target || !anchor || target.isLiving || target.isRedactedPlaceholder || anchor.isLiving) {
		return null;
	}
	if (anchorId === targetId) return 'Selected anchor';

	let bundleMap = kinshipCache.get(bundle);
	if (!bundleMap) {
		bundleMap = new Map();
		kinshipCache.set(bundle, bundleMap);
	}
	const key = `${anchorId}>${targetId}`;
	if (bundleMap.has(key)) return bundleMap.get(key) ?? null;

	const path = findRelationshipPath(bundle, anchorId, targetId);
	const badge =
		path.found && path.label
			? `${titleCaseKinship(path.label)} of ${shortName(anchor.displayName, 26)}`
			: null;
	bundleMap.set(key, badge);
	return badge;
}
