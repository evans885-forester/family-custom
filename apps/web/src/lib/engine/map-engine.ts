import maplibregl, {
	type ExpressionSpecification,
	type GeoJSONSource,
	type Map as MapLibreMap,
	type StyleSpecification,
	type LayerSpecification
} from 'maplibre-gl';
import { FileSource, PMTiles, Protocol } from 'pmtiles';
import type {
	EpistemicGrade,
	Place,
	PublishedBundle
} from '@found/core/schema';
import {
	MIN_COARSE_CORE_RADIUS,
	MIN_COARSE_NODE_RADIUS,
	MIN_PRECISE_NODE_RADIUS,
	SELECTION_COLLAR_GAP,
	buildZoomScaledClusterRadius,
	buildZoomScaledPropertyRadius,
	buildZoomScaledStrokeWidth,
	coarseBaseRadius,
	coarseCoreBaseRadius,
	createGeodesicCircleGeometry,
	isCoarsePrecision,
	minZoomForGeodesicArea,
	placeBaseRadius,
	resolveUncertaintyRadiusKm
} from './map-scale';

export type AtlasMapTheme = 'paper' | 'obsidian';
export type AtlasMapProjection = 'globe' | 'mercator';

export interface AtlasMapFilters {
	yearRange?: [number, number] | null;
	branch?: string | null;
	tag?: string | null;
	epistemic?: EpistemicGrade | null;
	selectedPersonId?: string | null;
	selectedPlaceId?: string | null;
	selectedCorridorId?: string | null;
}

export interface AtlasMapOptions {
	theme?: AtlasMapTheme;
	projection?: AtlasMapProjection;
	worldGeoJsonUrl?: string;
	/** Optional self-hosted .pmtiles URL (same-origin) */
	pmtilesUrl?: string;
	initialCenter?: [number, number];
	initialZoom?: number;
	onPlaceSelect?: (placeId: string | null) => void;
	onPlaceHover?: (placeId: string | null) => void;
	onCorridorSelect?: (corridorId: string | null) => void;
	onReady?: () => void;
}

export interface AtlasMapDebugState {
	ready: boolean;
	theme: AtlasMapTheme;
	projection: AtlasMapProjection;
	center: [number, number];
	zoom: number;
	visiblePlaceCount: number;
	visibleCorridorCount: number;
	/** Count of rendered selected geodesic estimated-area polygons (0 at rest, 1 when a place is selected). */
	visibleHaloCount: number;
	pmtilesLoaded: boolean;
	pmtilesName: string | null;
	vectorBasemapActive?: boolean;
}

export interface AtlasMapHandle {
	readonly map: MapLibreMap;
	setData(bundle: PublishedBundle, filters?: AtlasMapFilters): void;
	flyToPlace(place: Place, options?: { zoom?: number; duration?: number }): void;
	fitToCorridors(padding?: number): void;
	safeFitBounds(
		bounds: maplibregl.LngLatBounds,
		options: {
			padding?: number | { top: number; bottom: number; left: number; right: number };
			maxZoom?: number;
			duration?: number;
		}
	): void;
	resetView(): void;
	setTheme(theme: AtlasMapTheme): void;
	setProjection(projection: AtlasMapProjection): void;
	loadLocalPmtiles(file: File): Promise<{ name: string; bounds?: [number, number, number, number] }>;
	getRenderedDebugState(): AtlasMapDebugState;
	destroy(): void;
}

// --- Singleton PMTiles protocol registration ---
let sharedPmtilesProtocol: Protocol | null = null;
let pmtilesProtocolRegistered = false;

function ensurePmtilesProtocol(): Protocol {
	if (!sharedPmtilesProtocol) {
		sharedPmtilesProtocol = new Protocol();
	}
	if (!pmtilesProtocolRegistered) {
		maplibregl.addProtocol('pmtiles', sharedPmtilesProtocol.tile);
		pmtilesProtocolRegistered = true;
	}
	return sharedPmtilesProtocol;
}

// --- Theme Palettes (Editorial Paper & Deep Obsidian, Tufte muted gray-slate) ---

interface MapPalette {
	ocean: string;
	landFill: string;
	landBorder: string;
	waterFill: string;
	waterLine: string;
	woodFill: string;
	grassFill: string;
	parkFill: string;
	riverLine: string;
	streamLine: string;
	riverLabel: string;
	countryBorder: string;
	stateBorder: string;
	countyBorder: string;
	countyLabel: string;
	labelPrimary: string;
	labelSecondary: string;
	labelSubtle: string;
	labelHalo: string;
	graticule: string;
	selectedAreaFill: string;
	arcCasing: string;
	arcRestStart: string;
	arcRestEnd: string;
	arcStart: string;
	arcMid: string;
	arcEnd: string;
	clusterInner: string;
	pointFill: string;
	pointWeakFill: string;
	pointStroke: string;
	coarseFill: string;
	pointHighlight: string;
	hoverCollar: string;
	pmtilesLine: string;
	pmtilesWater: string;
}

const PALETTES: Record<AtlasMapTheme, MapPalette> = {
	// Paper: muted editorial gray-slate basemap (Tufte/Imhof quiet base layer),
	// archival-ink nodes (● exact/town, ◌ approx county/state), cyanotype blue (#1D549F) for emphasis.
	paper: {
		ocean: '#dfe5ec',
		landFill: '#edeff2',
		landBorder: '#adb5c0',
		waterFill: '#dde4ec',
		waterLine: '#b8c4d2',
		woodFill: '#e2e7e2',
		grassFill: '#e7ebe7',
		parkFill: '#dce4de',
		riverLine: '#9fb3c8',
		streamLine: '#b5c5d6',
		riverLabel: '#6f859c',
		countryBorder: '#8d96a4',
		stateBorder: '#9aa3b0',
		countyBorder: 'rgba(110, 119, 134, 0.38)',
		countyLabel: '#7c8594',
		labelPrimary: '#4d5563',
		labelSecondary: '#667080',
		labelSubtle: '#7c8696',
		labelHalo: 'rgba(237, 239, 242, 0.90)',
		graticule: 'rgba(29, 33, 41, 0.055)',
		selectedAreaFill: 'rgba(29, 84, 159, 0.068)',
		arcCasing: 'rgba(237, 239, 242, 0.86)',
		arcRestStart: 'rgba(29, 33, 41, 0.13)',
		arcRestEnd: 'rgba(29, 33, 41, 0.44)',
		arcStart: 'rgba(29, 33, 41, 0.24)',
		arcMid: 'rgba(40, 100, 180, 0.80)',
		arcEnd: '#1d549f',
		clusterInner: '#1d2129',
		pointFill: '#1d2129',
		pointWeakFill: '#6d7482',
		pointStroke: '#f5f6f8',
		coarseFill: 'rgba(237, 239, 242, 0.72)',
		pointHighlight: '#1d549f',
		hoverCollar: 'rgba(29, 33, 41, 0.32)',
		pmtilesLine: 'rgba(29, 33, 41, 0.24)',
		pmtilesWater: 'rgba(176, 194, 218, 0.42)'
	},
	// Obsidian: muted blue-black editorial slate, lifted archival ink, cyanotype blue (#6BA3F5).
	obsidian: {
		ocean: '#12161d',
		landFill: '#1c2028',
		landBorder: '#424957',
		waterFill: '#131821',
		waterLine: '#273140',
		woodFill: '#1f2624',
		grassFill: '#1e2426',
		parkFill: '#202927',
		riverLine: '#48607a',
		streamLine: '#384b61',
		riverLabel: '#6c86a3',
		countryBorder: '#4d5668',
		stateBorder: '#414a5b',
		countyBorder: 'rgba(142, 155, 176, 0.24)',
		countyLabel: '#788396',
		labelPrimary: '#aeb7c6',
		labelSecondary: '#8c96a8',
		labelSubtle: '#737d8f',
		labelHalo: 'rgba(24, 28, 36, 0.90)',
		graticule: 'rgba(230, 234, 242, 0.055)',
		selectedAreaFill: 'rgba(107, 163, 245, 0.105)',
		arcCasing: 'rgba(18, 22, 29, 0.86)',
		arcRestStart: 'rgba(230, 234, 242, 0.12)',
		arcRestEnd: 'rgba(230, 234, 242, 0.42)',
		arcStart: 'rgba(230, 234, 242, 0.24)',
		arcMid: 'rgba(84, 136, 214, 0.82)',
		arcEnd: '#6ba3f5',
		clusterInner: '#e6eaf2',
		pointFill: '#e6eaf2',
		pointWeakFill: '#8b94a5',
		pointStroke: '#12161d',
		coarseFill: 'rgba(28, 32, 40, 0.72)',
		pointHighlight: '#6ba3f5',
		hoverCollar: 'rgba(230, 234, 242, 0.34)',
		pmtilesLine: 'rgba(230, 234, 242, 0.22)',
		pmtilesWater: 'rgba(38, 48, 66, 0.55)'
	}
};

// --- Procedural Graticules (100% offline, zero external tiles) ---

function createGraticulesGeoJson(): GeoJSON.FeatureCollection<GeoJSON.LineString> {
	const features: GeoJSON.Feature<GeoJSON.LineString>[] = [];

	for (let lng = -180; lng <= 180; lng += 20) {
		const coords: [number, number][] = [];
		for (let lat = -80; lat <= 80; lat += 4) {
			coords.push([lng, lat]);
		}
		features.push({
			type: 'Feature',
			properties: { kind: 'meridian', value: lng },
			geometry: { type: 'LineString', coordinates: coords }
		});
	}

	for (let lat = -60; lat <= 80; lat += 20) {
		const coords: [number, number][] = [];
		for (let lng = -180; lng <= 180; lng += 6) {
			coords.push([lng, lat]);
		}
		features.push({
			type: 'Feature',
			properties: { kind: 'parallel', value: lat },
			geometry: { type: 'LineString', coordinates: coords }
		});
	}

	return { type: 'FeatureCollection', features };
}

// --- Curved Migration Arc Interpolation (Quadratic Bezier + Great-Circle Atlantic Arch) ---

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

function interpolateCurvedArc(
	fromCoords: [number, number],
	toCoords: [number, number],
	curveBias = 1,
	segments = 48
): [number, number][][] {
	const [lng1Deg, lat1Deg] = fromCoords;
	const [lng2Deg, lat2Deg] = toCoords;
	const dLngRaw = lng2Deg - lng1Deg;
	const dLatRaw = lat2Deg - lat1Deg;

	// Long intercontinental / transatlantic crossings: spherical great-circle with a gentle northern arch
	if (Math.abs(dLngRaw) > 18 || Math.hypot(dLngRaw, dLatRaw) > 22) {
		const lat1 = lat1Deg * DEG_TO_RAD;
		const lng1 = lng1Deg * DEG_TO_RAD;
		const lat2 = lat2Deg * DEG_TO_RAD;
		const lng2 = lng2Deg * DEG_TO_RAD;

		const v1: [number, number, number] = [
			Math.cos(lat1) * Math.cos(lng1),
			Math.cos(lat1) * Math.sin(lng1),
			Math.sin(lat1)
		];
		const v2: [number, number, number] = [
			Math.cos(lat2) * Math.cos(lng2),
			Math.cos(lat2) * Math.sin(lng2),
			Math.sin(lat2)
		];

		const dot = Math.max(-1, Math.min(1, v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]));
		const omega = Math.acos(dot);

		const rawPoints: [number, number][] = [];
		for (let i = 0; i <= segments; i++) {
			const t = i / segments;
			let x: number;
			let y: number;
			let z: number;

			if (omega < 1e-5) {
				x = v1[0] + (v2[0] - v1[0]) * t;
				y = v1[1] + (v2[1] - v1[1]) * t;
				z = v1[2] + (v2[2] - v1[2]) * t;
			} else {
				const sinOmega = Math.sin(omega);
				const a = Math.sin((1 - t) * omega) / sinOmega;
				const b = Math.sin(t * omega) / sinOmega;
				x = a * v1[0] + b * v2[0];
				y = a * v1[1] + b * v2[1];
				z = a * v1[2] + b * v2[2];
			}

			const archLift = 2.6 * 4 * t * (1 - t);
			const lat = Math.min(84, Math.atan2(z, Math.sqrt(x * x + y * y)) * RAD_TO_DEG + archLift);
			const lng = Math.atan2(y, x) * RAD_TO_DEG;
			rawPoints.push([Number(lng.toFixed(4)), Number(lat.toFixed(4))]);
		}

		const lines: [number, number][][] = [];
		let current: [number, number][] = [];
		for (const pt of rawPoints) {
			const prev = current[current.length - 1];
			if (prev && Math.abs(pt[0] - prev[0]) > 180) {
				if (current.length >= 2) lines.push(current);
				current = [pt];
			} else {
				current.push(pt);
			}
		}
		if (current.length >= 2) lines.push(current);
		return lines;
	}

	// Regional / Appalachian / Ohio hops: gentle quadratic Bezier curve perpendicular to chord
	// so overlapping multi-hop corridors fan apart legibly.
	const midLatRad = ((lat1Deg + lat2Deg) * 0.5) * DEG_TO_RAD;
	const cosLat = Math.max(0.25, Math.cos(midLatRad));
	const dx = dLngRaw * cosLat;
	const dy = dLatRaw;
	const dist = Math.hypot(dx, dy);
	if (dist < 1e-4) {
		return [[fromCoords, toCoords]];
	}

	// Perpendicular unit vector in isotropic space
	const nx = -dy / dist;
	const ny = dx / dist;
	const bendMagnitude = Math.min(1.85, Math.max(0.055, dist * 0.21)) * curveBias;
	const ctrlLng = (lng1Deg + lng2Deg) * 0.5 + (nx * bendMagnitude) / cosLat;
	const ctrlLat = Math.max(-84, Math.min(84, (lat1Deg + lat2Deg) * 0.5 + ny * bendMagnitude));

	const pts: [number, number][] = [];
	const steps = Math.max(20, Math.min(segments, 32));
	for (let i = 0; i <= steps; i++) {
		const t = i / steps;
		const u = 1 - t;
		const lng = u * u * lng1Deg + 2 * u * t * ctrlLng + t * t * lng2Deg;
		const lat = u * u * lat1Deg + 2 * u * t * ctrlLat + t * t * lat2Deg;
		pts.push([Number(lng.toFixed(4)), Number(lat.toFixed(4))]);
	}
	return [pts];
}

const EMPTY_FC: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

const STRONG_EPISTEMIC: ReadonlySet<EpistemicGrade> = new Set([
	'verified',
	'documented',
	'strongly_supported'
]);

const OPENFREEMAP_TILEJSON_URL = 'https://tiles.openfreemap.org/planet';
const OPENFREEMAP_GLYPHS_URL = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';

const LATIN_NAME_EXPR: ExpressionSpecification = [
	'coalesce',
	['get', 'name:en'],
	['get', 'name_en'],
	['get', 'name:latin'],
	['get', 'name']
];

function buildOfflineStyle(
	theme: AtlasMapTheme,
	projection: AtlasMapProjection,
	worldGeoJsonUrl: string
): StyleSpecification {
	const p = PALETTES[theme];
	const inkToneExpr = (): ExpressionSpecification => [
		'case',
		['==', ['get', 'isWeakEvidence'], true],
		p.pointWeakFill,
		p.pointFill
	];

	const layers: LayerSpecification[] = [
		{
			id: 'found-ocean',
			type: 'background',
			paint: {
				'background-color': p.ocean
			}
		},
		{
			id: 'found-graticules',
			type: 'line',
			source: 'found-graticules',
			paint: {
				'line-color': p.graticule,
				'line-width': 0.65,
				'line-opacity': ['interpolate', ['linear'], ['zoom'], 1.5, 0.85, 4.2, 0]
			}
		},
		// Instant-render & offline fallback land polygons (faded out automatically once OpenFreeMap vector tiles load)
		{
			id: 'found-land-fill',
			type: 'fill',
			source: 'found-world',
			paint: {
				'fill-color': p.landFill,
				'fill-opacity': 1
			}
		},
		{
			id: 'found-land-border',
			type: 'line',
			source: 'found-world',
			paint: {
				'line-color': p.landBorder,
				'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.55, 5, 1.0, 9, 1.3],
				'line-opacity': 1
			}
		},
		// --- OpenFreeMap Muted Editorial Vector Basemap (Tufte / Imhof quiet base layer) ---
		// Subtle topographic / forested valley context (10-15% tonal contrast)
		{
			id: 'ofm-landcover-grass',
			type: 'fill',
			source: 'openmaptiles',
			'source-layer': 'landcover',
			minzoom: 5,
			filter: ['in', ['get', 'class'], ['literal', ['grass', 'wetland']]],
			paint: {
				'fill-color': p.grassFill,
				'fill-opacity': ['interpolate', ['linear'], ['zoom'], 5, 0.25, 9, 0.55]
			}
		},
		{
			id: 'ofm-landcover-wood',
			type: 'fill',
			source: 'openmaptiles',
			'source-layer': 'landcover',
			minzoom: 4,
			filter: ['==', ['get', 'class'], 'wood'],
			paint: {
				'fill-color': p.woodFill,
				'fill-opacity': ['interpolate', ['linear'], ['zoom'], 4, 0.35, 8, 0.72, 11, 0.82]
			}
		},
		{
			id: 'ofm-park',
			type: 'fill',
			source: 'openmaptiles',
			'source-layer': 'park',
			minzoom: 5,
			filter: ['match', ['geometry-type'], ['MultiPolygon', 'Polygon'], true, false],
			paint: {
				'fill-color': p.parkFill,
				'fill-opacity': ['interpolate', ['linear'], ['zoom'], 5, 0.25, 8, 0.52]
			}
		},
		// Crisp oceans, Great Lakes, reservoirs, and wide rivers
		{
			id: 'ofm-water',
			type: 'fill',
			source: 'openmaptiles',
			'source-layer': 'water',
			filter: [
				'all',
				['match', ['geometry-type'], ['MultiPolygon', 'Polygon'], true, false],
				['!=', ['get', 'brunnel'], 'tunnel']
			],
			paint: {
				'fill-color': p.waterFill
			}
		},
		{
			id: 'ofm-water-outline',
			type: 'line',
			source: 'openmaptiles',
			'source-layer': 'water',
			minzoom: 4,
			filter: [
				'all',
				['match', ['geometry-type'], ['MultiPolygon', 'Polygon'], true, false],
				['!=', ['get', 'brunnel'], 'tunnel']
			],
			paint: {
				'line-color': p.waterLine,
				'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.45, 9, 0.9]
			}
		},
		// Whisper-quiet dusty slate-blue rivers (Ohio, Big Sandy, Levisa/Tug Forks, Cumberland, Clinch)
		{
			id: 'ofm-waterway-river',
			type: 'line',
			source: 'openmaptiles',
			'source-layer': 'waterway',
			minzoom: 4,
			filter: ['all', ['==', ['get', 'class'], 'river'], ['!=', ['get', 'brunnel'], 'tunnel']],
			layout: {
				'line-cap': 'round',
				'line-join': 'round'
			},
			paint: {
				'line-color': p.riverLine,
				'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.55, 7, 1.05, 10, 1.65, 12, 2.2],
				'line-opacity': ['interpolate', ['linear'], ['zoom'], 4, 0.45, 6.5, 0.78, 10, 0.9]
			}
		},
		{
			id: 'ofm-waterway-stream',
			type: 'line',
			source: 'openmaptiles',
			'source-layer': 'waterway',
			minzoom: 7.5,
			filter: [
				'all',
				['in', ['get', 'class'], ['literal', ['stream', 'canal']]],
				['!=', ['get', 'brunnel'], 'tunnel']
			],
			layout: {
				'line-cap': 'round',
				'line-join': 'round'
			},
			paint: {
				'line-color': p.streamLine,
				'line-width': ['interpolate', ['linear'], ['zoom'], 7.5, 0.45, 10, 0.85, 12, 1.2],
				'line-opacity': ['interpolate', ['linear'], ['zoom'], 7.5, 0.0, 8.5, 0.6, 11, 0.8]
			}
		},
		// Self-hosted US Census county borders (zero external CDN requests)
		{
			id: 'found-us-counties-line',
			type: 'line',
			source: 'found-us-counties',
			minzoom: 5.2,
			paint: {
				'line-color': p.countyBorder,
				'line-width': ['interpolate', ['linear'], ['zoom'], 5.5, 0.45, 7.5, 0.7, 10, 0.95],
				'line-opacity': ['interpolate', ['linear'], ['zoom'], 5.2, 0, 6.2, 0.58, 8.2, 0.92]
			}
		},
		// Clean, thin US state boundaries visible from z3+ (self-hosted + OpenFreeMap vector)
		{
			id: 'found-us-states-line',
			type: 'line',
			source: 'found-us-states',
			minzoom: 2.5,
			paint: {
				'line-color': p.stateBorder,
				'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.6, 6, 0.95, 9, 1.3],
				'line-opacity': ['interpolate', ['linear'], ['zoom'], 2.5, 0.25, 3.2, 0.78, 8, 0.92]
			}
		},
		{
			id: 'ofm-boundary-state',
			type: 'line',
			source: 'openmaptiles',
			'source-layer': 'boundary',
			minzoom: 3,
			filter: [
				'all',
				['==', ['get', 'admin_level'], 4],
				['!=', ['get', 'maritime'], 1],
				['!=', ['get', 'disputed'], 1],
				['!', ['has', 'claimed_by']]
			],
			paint: {
				'line-color': p.stateBorder,
				'line-width': ['interpolate', ['linear'], ['zoom'], 3, 0.55, 6, 0.9, 9, 1.2],
				'line-opacity': ['interpolate', ['linear'], ['zoom'], 3, 0.45, 5, 0.75]
			}
		},
		{
			id: 'ofm-boundary-country',
			type: 'line',
			source: 'openmaptiles',
			'source-layer': 'boundary',
			filter: [
				'all',
				['==', ['get', 'admin_level'], 2],
				['!=', ['get', 'maritime'], 1],
				['!=', ['get', 'disputed'], 1],
				['!', ['has', 'claimed_by']]
			],
			paint: {
				'line-color': p.countryBorder,
				'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.6, 5, 1.05, 9, 1.45]
			}
		},
		// --- Restrained Vector Basemap Labels (quiet editorial typography under archive pins) ---
		{
			id: 'ofm-waterway-label',
			type: 'symbol',
			source: 'openmaptiles',
			'source-layer': 'waterway',
			minzoom: 7.2,
			filter: ['all', ['==', ['get', 'class'], 'river'], ['has', 'name']],
			layout: {
				'symbol-placement': 'line',
				'symbol-spacing': 360,
				'text-field': LATIN_NAME_EXPR,
				'text-font': ['Noto Sans Italic'],
				'text-size': ['interpolate', ['linear'], ['zoom'], 7.2, 9, 10, 10.5],
				'text-letter-spacing': 0.08,
				'text-max-angle': 30
			},
			paint: {
				'text-color': p.riverLabel,
				'text-halo-color': p.labelHalo,
				'text-halo-width': 1.2,
				'text-opacity': ['interpolate', ['linear'], ['zoom'], 7.2, 0.0, 8.0, 0.72]
			}
		},
		{
			id: 'ofm-peak-label',
			type: 'symbol',
			source: 'openmaptiles',
			'source-layer': 'mountain_peak',
			minzoom: 8.8,
			filter: ['<=', ['coalesce', ['get', 'rank'], 99], 4],
			layout: {
				'text-field': ['concat', '▲ ', LATIN_NAME_EXPR],
				'text-font': ['Noto Sans Italic'],
				'text-size': 9,
				'text-max-width': 8,
				'text-padding': 6
			},
			paint: {
				'text-color': p.labelSubtle,
				'text-halo-color': p.labelHalo,
				'text-halo-width': 1.1,
				'text-opacity': ['interpolate', ['linear'], ['zoom'], 8.8, 0, 9.6, 0.65]
			}
		},
		// Self-hosted US county small-caps labels (fading in gently z6 -> z9)
		{
			id: 'found-us-county-labels',
			type: 'symbol',
			source: 'found-us-county-labels',
			minzoom: 6.0,
			maxzoom: 11.8,
			layout: {
				'text-field': ['get', 'l'],
				'text-font': ['Noto Sans Regular'],
				'text-size': ['interpolate', ['linear'], ['zoom'], 6.2, 8.0, 8.0, 9.2, 10.0, 10.5],
				'text-letter-spacing': 0.13,
				'text-max-width': 8,
				'text-padding': 4,
				'text-allow-overlap': false
			},
			paint: {
				'text-color': p.countyLabel,
				'text-halo-color': p.labelHalo,
				'text-halo-width': 1.25,
				'text-opacity': ['interpolate', ['linear'], ['zoom'], 6.0, 0, 7.0, 0.56, 8.8, 0.78]
			}
		},
		{
			id: 'ofm-place-country',
			type: 'symbol',
			source: 'openmaptiles',
			'source-layer': 'place',
			minzoom: 1.5,
			maxzoom: 5.5,
			filter: ['all', ['==', ['get', 'class'], 'country'], ['<=', ['coalesce', ['get', 'rank'], 9], 3]],
			layout: {
				'text-field': ['upcase', LATIN_NAME_EXPR],
				'text-font': ['Noto Sans Regular'],
				'text-size': ['interpolate', ['linear'], ['zoom'], 2, 9.5, 4.5, 11.5],
				'text-letter-spacing': 0.18,
				'text-max-width': 8
			},
			paint: {
				'text-color': p.labelSubtle,
				'text-halo-color': p.labelHalo,
				'text-halo-width': 1.2,
				'text-opacity': ['interpolate', ['linear'], ['zoom'], 1.8, 0.65, 4.8, 0.55, 5.5, 0]
			}
		},
		{
			id: 'ofm-place-state',
			type: 'symbol',
			source: 'openmaptiles',
			'source-layer': 'place',
			minzoom: 3.4,
			maxzoom: 8.2,
			filter: ['==', ['get', 'class'], 'state'],
			layout: {
				'text-field': ['upcase', LATIN_NAME_EXPR],
				'text-font': ['Noto Sans Regular'],
				'text-size': ['interpolate', ['linear'], ['zoom'], 3.5, 8.5, 6.2, 10.5],
				'text-letter-spacing': 0.16,
				'text-max-width': 8
			},
			paint: {
				'text-color': p.labelSubtle,
				'text-halo-color': p.labelHalo,
				'text-halo-width': 1.3,
				'text-opacity': ['interpolate', ['linear'], ['zoom'], 3.4, 0, 4.2, 0.72, 7.2, 0.55, 8.2, 0]
			}
		},
		// Major anchor metros at z4-6+ (Columbus, Cincinnati, Charleston, Lexington, Pittsburgh, Richmond, Manchester)
		{
			id: 'ofm-place-metro',
			type: 'symbol',
			source: 'openmaptiles',
			'source-layer': 'place',
			minzoom: 4.0,
			maxzoom: 13,
			filter: ['all', ['==', ['get', 'class'], 'city'], ['<=', ['coalesce', ['get', 'rank'], 10], 6]],
			layout: {
				'text-field': LATIN_NAME_EXPR,
				'text-font': ['Noto Sans Regular'],
				'text-size': ['interpolate', ['linear'], ['zoom'], 4.2, 10, 7, 11.5, 10, 13],
				'text-max-width': 8,
				'text-padding': 4
			},
			paint: {
				'text-color': p.labelPrimary,
				'text-halo-color': p.labelHalo,
				'text-halo-width': 1.4,
				'text-opacity': ['interpolate', ['linear'], ['zoom'], 4.0, 0, 4.6, 0.84, 10, 0.9]
			}
		},
		// Secondary cities (z7+)
		{
			id: 'ofm-place-city-small',
			type: 'symbol',
			source: 'openmaptiles',
			'source-layer': 'place',
			minzoom: 6.8,
			maxzoom: 14,
			filter: ['all', ['==', ['get', 'class'], 'city'], ['>', ['coalesce', ['get', 'rank'], 10], 6]],
			layout: {
				'text-field': LATIN_NAME_EXPR,
				'text-font': ['Noto Sans Regular'],
				'text-size': ['interpolate', ['linear'], ['zoom'], 7, 9.8, 10, 11.5],
				'text-max-width': 8,
				'text-padding': 4
			},
			paint: {
				'text-color': p.labelSecondary,
				'text-halo-color': p.labelHalo,
				'text-halo-width': 1.3,
				'text-opacity': ['interpolate', ['linear'], ['zoom'], 6.8, 0, 7.6, 0.82]
			}
		},
		// Small towns & localities fading in at z7.8-11 (Louisa, Ashland, Paintsville, Barbourville, Loudonville, Bury)
		{
			id: 'ofm-place-town',
			type: 'symbol',
			source: 'openmaptiles',
			'source-layer': 'place',
			minzoom: 7.6,
			maxzoom: 14,
			filter: ['==', ['get', 'class'], 'town'],
			layout: {
				'text-field': LATIN_NAME_EXPR,
				'text-font': ['Noto Sans Regular'],
				'text-size': ['interpolate', ['linear'], ['zoom'], 7.8, 9.2, 10.5, 11],
				'text-max-width': 8,
				'text-padding': 3
			},
			paint: {
				'text-color': p.labelSecondary,
				'text-halo-color': p.labelHalo,
				'text-halo-width': 1.25,
				'text-opacity': ['interpolate', ['linear'], ['zoom'], 7.6, 0, 8.4, 0.82]
			}
		},
		{
			id: 'ofm-place-village',
			type: 'symbol',
			source: 'openmaptiles',
			'source-layer': 'place',
			minzoom: 9.2,
			maxzoom: 14,
			filter: ['in', ['get', 'class'], ['literal', ['village', 'hamlet']]],
			layout: {
				'text-field': LATIN_NAME_EXPR,
				'text-font': ['Noto Sans Regular'],
				'text-size': ['interpolate', ['linear'], ['zoom'], 9.4, 8.8, 12, 10.5],
				'text-max-width': 8,
				'text-padding': 3
			},
			paint: {
				'text-color': p.labelSubtle,
				'text-halo-color': p.labelHalo,
				'text-halo-width': 1.15,
				'text-opacity': ['interpolate', ['linear'], ['zoom'], 9.2, 0, 10.0, 0.78]
			}
		},
		// --- Archive Data Layers (ALWAYS above basemap & basemap labels) ---
		// Selected place only: true-radius geodesic estimated area (hidden at rest,
		// and suppressed below minAreaZoom when smaller than the selection collar).
		{
			id: 'found-selected-halo-fill',
			type: 'fill',
			source: 'found-selected-halo',
			paint: {
				'fill-color': p.selectedAreaFill
			}
		},
		{
			id: 'found-selected-halo-stroke-solid',
			type: 'line',
			source: 'found-selected-halo',
			filter: ['!=', ['get', 'isCoarse'], true],
			paint: {
				'line-color': p.pointHighlight,
				'line-width': 1.35,
				'line-opacity': 0.8
			}
		},
		{
			id: 'found-selected-halo-stroke-dashed',
			type: 'line',
			source: 'found-selected-halo',
			filter: ['==', ['get', 'isCoarse'], true],
			paint: {
				'line-color': p.pointHighlight,
				'line-width': 1.35,
				'line-opacity': 0.82,
				'line-dasharray': [4, 3]
			}
		},
		// Resting great-circle migration arcs: quiet archival ink so cyanotype blue
		// belongs strictly to active routes, selection, and Tier I significance.
		{
			id: 'found-corridors-rest',
			type: 'line',
			source: 'found-corridors-rest',
			layout: {
				'line-cap': 'round',
				'line-join': 'round'
			},
			paint: {
				'line-width': [
					'interpolate',
					['linear'],
					['get', 'count'],
					1,
					1.2,
					5,
					2.2,
					15,
					3.4
				],
				'line-opacity': ['case', ['==', ['get', 'isDimmed'], true], 0.36, 0.82],
				'line-gradient': [
					'interpolate',
					['linear'],
					['line-progress'],
					0,
					p.arcRestStart,
					1,
					p.arcRestEnd
				]
			}
		},
		// Active/connected migration arcs: cyanotype blue directional gradient
		{
			id: 'found-corridors-highlight-casing',
			type: 'line',
			source: 'found-corridors-highlight',
			layout: {
				'line-cap': 'round',
				'line-join': 'round'
			},
			paint: {
				'line-color': p.arcCasing,
				'line-width': [
					'interpolate',
					['linear'],
					['get', 'count'],
					1,
					3.6,
					5,
					5.6,
					15,
					8.0
				],
				'line-opacity': 0.88
			}
		},
		{
			id: 'found-corridors-highlight-line',
			type: 'line',
			source: 'found-corridors-highlight',
			layout: {
				'line-cap': 'round',
				'line-join': 'round'
			},
			paint: {
				'line-width': [
					'interpolate',
					['linear'],
					['get', 'count'],
					1,
					1.8,
					5,
					3.2,
					15,
					4.8
				],
				'line-opacity': 0.94,
				'line-gradient': [
					'interpolate',
					['linear'],
					['line-progress'],
					0,
					p.arcStart,
					0.5,
					p.arcMid,
					1,
					p.arcEnd
				]
			}
		},
		// Clustered place badges: flat archival ink disc sized by grouped place count
		// (no decorative outer halo that mimics uncertainty).
		{
			id: 'found-places-cluster',
			type: 'circle',
			source: 'found-places',
			filter: ['has', 'point_count'],
			paint: {
				'circle-color': p.clusterInner,
				'circle-radius': buildZoomScaledClusterRadius(0),
				'circle-stroke-color': p.pointStroke,
				'circle-stroke-width': buildZoomScaledStrokeWidth(1.6, 1.1)
			}
		},
		// Hover collar (O(1) filter update on pointer move, no GeoJSON rebuild)
		{
			id: 'found-places-hover-collar',
			type: 'circle',
			source: 'found-places',
			filter: ['all', ['!', ['has', 'point_count']], ['==', ['get', 'placeId'], '']],
			paint: {
				'circle-color': 'rgba(0, 0, 0, 0)',
				'circle-radius': buildZoomScaledPropertyRadius(
					'pointRadius',
					['case', ['==', ['get', 'isCoarse'], true], MIN_COARSE_NODE_RADIUS, MIN_PRECISE_NODE_RADIUS],
					3.0
				),
				'circle-stroke-color': p.hoverCollar,
				'circle-stroke-width': 1.6
			}
		},
		// Approximate area centroids (county / region / country): soft hollow ring ◌
		// rendered beneath pinpointed town discs so exact towns stay crisp on top.
		{
			id: 'found-places-coarse-knockout',
			type: 'circle',
			source: 'found-places',
			filter: ['all', ['!', ['has', 'point_count']], ['==', ['get', 'isCoarse'], true]],
			paint: {
				'circle-color': p.pointStroke,
				'circle-opacity': 0.7,
				'circle-radius': buildZoomScaledPropertyRadius('pointRadius', MIN_COARSE_NODE_RADIUS, 1.25)
			}
		},
		{
			id: 'found-places-coarse-ring',
			type: 'circle',
			source: 'found-places',
			filter: ['all', ['!', ['has', 'point_count']], ['==', ['get', 'isCoarse'], true]],
			paint: {
				'circle-color': p.coarseFill,
				'circle-opacity': 0.82,
				'circle-radius': buildZoomScaledPropertyRadius('pointRadius', MIN_COARSE_NODE_RADIUS),
				'circle-stroke-color': inkToneExpr(),
				'circle-stroke-width': buildZoomScaledStrokeWidth(1.65, 1.25)
			}
		},
		{
			id: 'found-places-coarse-core',
			type: 'circle',
			source: 'found-places',
			filter: ['all', ['!', ['has', 'point_count']], ['==', ['get', 'isCoarse'], true]],
			paint: {
				'circle-color': inkToneExpr(),
				'circle-opacity': 0.55,
				'circle-radius': buildZoomScaledPropertyRadius('coreRadius', MIN_COARSE_CORE_RADIUS)
			}
		},
		// Pinpointed localities (exact / city): solid archival ink disc ●
		{
			id: 'found-places-point',
			type: 'circle',
			source: 'found-places',
			filter: ['all', ['!', ['has', 'point_count']], ['!=', ['get', 'isCoarse'], true]],
			paint: {
				'circle-color': inkToneExpr(),
				'circle-radius': buildZoomScaledPropertyRadius('pointRadius', MIN_PRECISE_NODE_RADIUS),
				'circle-stroke-color': p.pointStroke,
				'circle-stroke-width': buildZoomScaledStrokeWidth(1.5, 1.0)
			}
		},
		// Unclustered top layer for selected / active-person places so selection
		// never disappears inside a cluster at regional/country zoom levels.
		{
			id: 'found-selected-place-collar',
			type: 'circle',
			source: 'found-selected-place',
			paint: {
				'circle-color': p.pointStroke,
				'circle-opacity': 0.94,
				'circle-radius': buildZoomScaledPropertyRadius(
					'pointRadius',
					['case', ['==', ['get', 'isCoarse'], true], MIN_COARSE_NODE_RADIUS, MIN_PRECISE_NODE_RADIUS],
					SELECTION_COLLAR_GAP
				),
				'circle-stroke-color': p.pointHighlight,
				'circle-stroke-width': 1.9
			}
		},
		{
			id: 'found-selected-place-coarse-ring',
			type: 'circle',
			source: 'found-selected-place',
			filter: ['==', ['get', 'isCoarse'], true],
			paint: {
				'circle-color': p.pointStroke,
				'circle-opacity': 0.9,
				'circle-radius': buildZoomScaledPropertyRadius('pointRadius', MIN_COARSE_NODE_RADIUS),
				'circle-stroke-color': inkToneExpr(),
				'circle-stroke-width': buildZoomScaledStrokeWidth(1.5, 1.2)
			}
		},
		{
			id: 'found-selected-place-coarse-core',
			type: 'circle',
			source: 'found-selected-place',
			filter: ['==', ['get', 'isCoarse'], true],
			paint: {
				'circle-color': inkToneExpr(),
				'circle-radius': buildZoomScaledPropertyRadius('coreRadius', MIN_COARSE_CORE_RADIUS)
			}
		},
		{
			id: 'found-selected-place-precise',
			type: 'circle',
			source: 'found-selected-place',
			filter: ['!=', ['get', 'isCoarse'], true],
			paint: {
				'circle-color': inkToneExpr(),
				'circle-radius': buildZoomScaledPropertyRadius('pointRadius', MIN_PRECISE_NODE_RADIUS),
				'circle-stroke-color': p.pointStroke,
				'circle-stroke-width': buildZoomScaledStrokeWidth(1.4, 1.0)
			}
		},
		// Invisible hit targets so every node remains effortless to hover and click
		{
			id: 'found-places-point-hit',
			type: 'circle',
			source: 'found-places',
			filter: ['!', ['has', 'point_count']],
			paint: {
				'circle-color': 'rgba(0, 0, 0, 0)',
				'circle-radius': buildZoomScaledPropertyRadius('pointRadius', 11)
			}
		},
		{
			id: 'found-selected-place-hit',
			type: 'circle',
			source: 'found-selected-place',
			paint: {
				'circle-color': 'rgba(0, 0, 0, 0)',
				'circle-radius': buildZoomScaledPropertyRadius('pointRadius', 12)
			}
		}
	];

	return {
		version: 8,
		glyphs: OPENFREEMAP_GLYPHS_URL,
		projection: { type: projection },
		transition: { duration: 0, delay: 0 },
		sources: {
			openmaptiles: {
				type: 'vector',
				url: OPENFREEMAP_TILEJSON_URL
			},
			'found-world': {
				type: 'geojson',
				data: worldGeoJsonUrl
			},
			'found-us-states': {
				type: 'geojson',
				data: '/geo/us-states.geojson'
			},
			'found-us-counties': {
				type: 'geojson',
				data: '/geo/us-counties.geojson'
			},
			'found-us-county-labels': {
				type: 'geojson',
				data: '/geo/us-county-labels.geojson'
			},
			'found-graticules': {
				type: 'geojson',
				data: createGraticulesGeoJson()
			},
			'found-selected-halo': {
				type: 'geojson',
				data: EMPTY_FC
			},
			'found-corridors-rest': {
				type: 'geojson',
				data: EMPTY_FC,
				lineMetrics: true
			},
			'found-corridors-highlight': {
				type: 'geojson',
				data: EMPTY_FC,
				lineMetrics: true
			},
			'found-places': {
				type: 'geojson',
				data: EMPTY_FC,
				cluster: true,
				clusterMaxZoom: 7,
				clusterRadius: 30,
				clusterProperties: {
					totalPeople: ['+', ['get', 'personCount']]
				}
			},
			'found-selected-place': {
				type: 'geojson',
				data: EMPTY_FC
			}
		},
		layers
	};
}

function buildFilteredMapGeoJson(
	bundle: PublishedBundle,
	filters: AtlasMapFilters = {}
): {
	placesFc: GeoJSON.FeatureCollection<GeoJSON.Point>;
	selectedPlaceFc: GeoJSON.FeatureCollection<GeoJSON.Point>;
	selectedHaloFc: GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
	selectedAreaMinZoom: number;
	corridorsRestFc: GeoJSON.FeatureCollection<GeoJSON.LineString>;
	corridorsHighlightFc: GeoJSON.FeatureCollection<GeoJSON.LineString>;
	corridorCoords: [number, number][];
} {
	const yearRange = filters.yearRange ?? null;
	const branchFilter = filters.branch?.trim().toLowerCase() || null;
	const tagFilter = filters.tag?.trim().toLowerCase() || null;
	const epistemicFilter = filters.epistemic ?? null;
	const selectedPersonId = filters.selectedPersonId ?? null;
	const selectedPlaceId = filters.selectedPlaceId ?? null;
	const selectedCorridorId = filters.selectedCorridorId ?? null;

	// Filter matching people first
	const matchingPeople = new Map<string, EpistemicGrade>();
	for (const person of bundle.people) {
		if (branchFilter && (person.branch ?? '').toLowerCase() !== branchFilter) continue;
		if (tagFilter && !(person.tags ?? []).some((t) => t.toLowerCase() === tagFilter)) continue;
		if (epistemicFilter && person.epistemic !== epistemicFilter) continue;

		if (yearRange) {
			const [minY, maxY] = yearRange;
			const bY = person.birth?.sortYear ?? person.birth?.earliestYear;
			const dY = person.death?.sortYear ?? person.death?.latestYear;
			if (bY !== undefined && dY !== undefined) {
				if (dY < minY || bY > maxY) continue;
			} else if (bY !== undefined) {
				if (bY < minY - 90 || bY > maxY) continue;
			} else if (dY !== undefined) {
				if (dY < minY || dY > maxY + 90) continue;
			}
		}

		matchingPeople.set(person.id, person.epistemic);
	}

	// Track per-place people, selected person's places, and strongest evidence grade
	const placePersonCounts = new Map<string, Set<string>>();
	const selectedPersonPlaces = new Set<string>();
	const placeEventGrades = new Map<string, EpistemicGrade[]>();
	const placePersonEventCoverage = new Map<string, Set<string>>();
	const placeFallbackGrades = new Map<string, EpistemicGrade[]>();

	const recordPersonAtPlace = (placeId: string | undefined, personId: string) => {
		if (!placeId) return;
		if (!matchingPeople.has(personId)) return;
		let set = placePersonCounts.get(placeId);
		if (!set) {
			set = new Set<string>();
			placePersonCounts.set(placeId, set);
		}
		set.add(personId);
		if (personId === selectedPersonId) {
			selectedPersonPlaces.add(placeId);
		}
	};

	// Record event-level epistemic grades first (preferred over person-level fallback)
	for (const ev of bundle.events) {
		if (!ev.placeId) continue;
		if (yearRange && ev.date?.sortYear !== undefined) {
			if (ev.date.sortYear < yearRange[0] || ev.date.sortYear > yearRange[1]) continue;
		}
		let matchedAny = false;
		for (const pid of ev.personIds) {
			if (!matchingPeople.has(pid)) continue;
			matchedAny = true;
			recordPersonAtPlace(ev.placeId, pid);
			let cov = placePersonEventCoverage.get(ev.placeId);
			if (!cov) {
				cov = new Set<string>();
				placePersonEventCoverage.set(ev.placeId, cov);
			}
			cov.add(pid);
		}
		if (matchedAny) {
			let list = placeEventGrades.get(ev.placeId);
			if (!list) {
				list = [];
				placeEventGrades.set(ev.placeId, list);
			}
			list.push(ev.epistemic);
		}
	}

	for (const person of bundle.people) {
		if (!matchingPeople.has(person.id)) continue;
		const personGrade = person.epistemic;
		for (const pid of [person.birthPlaceId, person.deathPlaceId, person.burialPlaceId]) {
			if (!pid) continue;
			recordPersonAtPlace(pid, person.id);
			if (!placePersonEventCoverage.get(pid)?.has(person.id)) {
				let list = placeFallbackGrades.get(pid);
				if (!list) {
					list = [];
					placeFallbackGrades.set(pid, list);
				}
				list.push(personGrade);
			}
		}
	}

	const hasActiveFilters = Boolean(yearRange || branchFilter || tagFilter || epistemicFilter);

	const placeFeatures: GeoJSON.Feature<GeoJSON.Point>[] = [];
	const selectedPlaceFeatures: GeoJSON.Feature<GeoJSON.Point>[] = [];
	const selectedHaloFeatures: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>[] = [];
	let selectedAreaMinZoom = 0;

	// Group exact-coordinate pileups (e.g. Adams + Salyers Cemetery + Hayes Cemetery,
	// or Lawrence County + Low Gap Cemetery) so pins never bury each other at high zoom.
	interface CoordStack {
		key: string;
		lng: number;
		lat: number;
		places: Place[];
		people: Set<string>;
		grades: EpistemicGrade[];
	}
	const coordStacks = new Map<string, CoordStack>();

	for (const place of bundle.places) {
		if (typeof place.lat !== 'number' || typeof place.lng !== 'number') continue;
		const personSet = placePersonCounts.get(place.id);
		const personCount = personSet?.size ?? 0;

		if (hasActiveFilters && personCount === 0 && place.id !== selectedPlaceId) continue;

		const key = `${place.lat.toFixed(4)},${place.lng.toFixed(4)}`;
		let stack = coordStacks.get(key);
		if (!stack) {
			stack = {
				key,
				lng: place.lng,
				lat: place.lat,
				places: [],
				people: new Set<string>(),
				grades: []
			};
			coordStacks.set(key, stack);
		}
		stack.places.push(place);
		if (personSet) {
			for (const pid of personSet) stack.people.add(pid);
		}
		for (const g of placeEventGrades.get(place.id) ?? []) stack.grades.push(g);
		for (const g of placeFallbackGrades.get(place.id) ?? []) stack.grades.push(g);
	}

	const precRank = (pr: Place['precision']) =>
		pr === 'exact' ? 0 : pr === 'city' ? 1 : pr === 'county' ? 2 : pr === 'region' ? 3 : 4;

	for (const stack of coordStacks.values()) {
		// Pick the cleanest primary representative (selected place first, then non-cemetery town/county with most people)
		stack.places.sort((a, b) => {
			if (a.id === selectedPlaceId) return -1;
			if (b.id === selectedPlaceId) return 1;
			const aCem = /cemetery|memorial gardens/i.test(a.canonicalName) ? 1 : 0;
			const bCem = /cemetery|memorial gardens/i.test(b.canonicalName) ? 1 : 0;
			if (aCem !== bCem) return aCem - bCem;
			const diffCount = (placePersonCounts.get(b.id)?.size ?? 0) - (placePersonCounts.get(a.id)?.size ?? 0);
			if (diffCount !== 0) return diffCount;
			return precRank(a.precision) - precRank(b.precision);
		});

		const primary = stack.places[0]!;
		const isSelected = stack.places.some((pl) => pl.id === selectedPlaceId);
		const isPersonMatch = stack.places.some((pl) => selectedPersonPlaces.has(pl.id));
		const coarse = stack.places.every((pl) => isCoarsePrecision(pl.precision));
		const effectiveCount = Math.max(1, stack.people.size);
		const emphasis = isSelected ? 'selected' : isPersonMatch ? 'personMatch' : 'default';
		const pointRadius = coarse
			? coarseBaseRadius(effectiveCount, emphasis)
			: placeBaseRadius(effectiveCount, emphasis);
		const coreRadius = coarse ? coarseCoreBaseRadius(pointRadius) : 0;
		const isWeakEvidence =
			stack.grades.length > 0 && !stack.grades.some((g) => STRONG_EPISTEMIC.has(g));
		const activePlace = isSelected
			? (stack.places.find((pl) => pl.id === selectedPlaceId) ?? primary)
			: primary;

		const feature: GeoJSON.Feature<GeoJSON.Point> = {
			type: 'Feature',
			properties: {
				placeId: activePlace.id,
				canonicalName: activePlace.canonicalName,
				country: activePlace.country,
				precision: activePlace.precision,
				isCoarse: coarse,
				isWeakEvidence,
				uncertaintyRadiusKm: resolveUncertaintyRadiusKm(activePlace.uncertaintyRadiusKm, activePlace.precision),
				personCount: effectiveCount,
				stackCount: stack.places.length,
				pointRadius,
				coreRadius,
				isSelected,
				isPersonMatch
			},
			geometry: {
				type: 'Point',
				coordinates: [stack.lng, stack.lat]
			}
		};

		placeFeatures.push(feature);
		if (isSelected || isPersonMatch) {
			selectedPlaceFeatures.push(feature);
		}

		if (isSelected) {
			const trueRadiusKm = resolveUncertaintyRadiusKm(activePlace.uncertaintyRadiusKm, activePlace.precision);
			const collarRadius =
				Math.max(coarse ? MIN_COARSE_NODE_RADIUS : MIN_PRECISE_NODE_RADIUS, pointRadius) +
				SELECTION_COLLAR_GAP;
			selectedAreaMinZoom = minZoomForGeodesicArea(trueRadiusKm, stack.lat, collarRadius);

			selectedHaloFeatures.push({
				type: 'Feature',
				properties: {
					placeId: activePlace.id,
					canonicalName: activePlace.canonicalName,
					precision: activePlace.precision,
					isCoarse: coarse,
					uncertaintyRadiusKm: trueRadiusKm
				},
				geometry: createGeodesicCircleGeometry(stack.lng, stack.lat, trueRadiusKm)
			});
		}
	}

	const hasAnyFocus = Boolean(selectedPlaceId || selectedPersonId || selectedCorridorId);
	const corridorsRestFeatures: GeoJSON.Feature<GeoJSON.LineString>[] = [];
	const corridorsHighlightFeatures: GeoJSON.Feature<GeoJSON.LineString>[] = [];
	const corridorCoords: [number, number][] = [];

	// Fan nearby/reverse corridors deterministically so overlapping Appalachian hops separate cleanly
	const pairCount = new Map<string, number>();
	for (const corridor of bundle.corridors) {
		const matchingInCorridor = corridor.personIds.filter((pid) => matchingPeople.has(pid));
		if (hasActiveFilters && matchingInCorridor.length === 0) continue;

		if (yearRange) {
			const [minY, maxY] = yearRange;
			if (corridor.latestYear !== undefined && corridor.latestYear < minY) continue;
			if (corridor.earliestYear !== undefined && corridor.earliestYear > maxY) continue;
		}

		const isHighlighted = Boolean(
			(selectedCorridorId && corridor.id === selectedCorridorId) ||
				(selectedPersonId && corridor.personIds.includes(selectedPersonId)) ||
				(selectedPlaceId &&
					(corridor.fromPlaceId === selectedPlaceId || corridor.toPlaceId === selectedPlaceId))
		);

		corridorCoords.push(corridor.fromCoords, corridor.toCoords);
		const pairKey = [corridor.fromPlaceId, corridor.toPlaceId].sort().join('::');
		const seenIdx = pairCount.get(pairKey) ?? 0;
		pairCount.set(pairKey, seenIdx + 1);
		// Alternate gentle left/right curve bias when multiple corridors share endpoints;
		// otherwise bias consistently northward/westward for natural reading flow.
		const baseSign = corridor.fromCoords[0] <= corridor.toCoords[0] ? 1 : -1;
		const curveBias = seenIdx === 0 ? baseSign : baseSign * (seenIdx % 2 === 1 ? -1.15 : 1.35);

		const segments = interpolateCurvedArc(corridor.fromCoords, corridor.toCoords, curveBias, 48);
		segments.forEach((coords, segIdx) => {
			const feat: GeoJSON.Feature<GeoJSON.LineString> = {
				type: 'Feature',
				properties: {
					corridorId: corridor.id,
					segmentIndex: segIdx,
					fromLabel: corridor.fromLabel,
					toLabel: corridor.toLabel,
					count: hasActiveFilters ? matchingInCorridor.length : corridor.count,
					earliestYear: corridor.earliestYear ?? null,
					latestYear: corridor.latestYear ?? null,
					isHighlighted,
					isDimmed: hasAnyFocus && !isHighlighted
				},
				geometry: {
					type: 'LineString',
					coordinates: coords
				}
			};
			if (isHighlighted) {
				corridorsHighlightFeatures.push(feat);
			} else {
				corridorsRestFeatures.push(feat);
			}
		});
	}

	return {
		placesFc: { type: 'FeatureCollection', features: placeFeatures },
		selectedPlaceFc: { type: 'FeatureCollection', features: selectedPlaceFeatures },
		selectedHaloFc: { type: 'FeatureCollection', features: selectedHaloFeatures },
		selectedAreaMinZoom,
		corridorsRestFc: { type: 'FeatureCollection', features: corridorsRestFeatures },
		corridorsHighlightFc: { type: 'FeatureCollection', features: corridorsHighlightFeatures },
		corridorCoords
	};
}

export function createAtlasMap(
	container: HTMLElement,
	options: AtlasMapOptions = {}
): AtlasMapHandle {
	const worldGeoJsonUrl = options.worldGeoJsonUrl ?? '/maps/world-land.geojson';
	let currentTheme: AtlasMapTheme = options.theme ?? 'paper';
	let currentProjection: AtlasMapProjection = options.projection ?? 'globe';
	const defaultCenter: [number, number] = options.initialCenter ?? [-32, 39];
	const defaultZoom = options.initialZoom ?? 1.85;

	const protocol = ensurePmtilesProtocol();

	let isReady = false;
	let vectorBasemapActive = false;
	let latestBundle: PublishedBundle | null = null;
	let latestFilters: AtlasMapFilters = {};
	let hoveredPlaceId: string | null = null;
	let lastCounts = { places: 0, corridors: 0, halos: 0 };
	let lastCorridorCoords: [number, number][] = [];
	let activePmtilesArchive: PMTiles | null = null;
	let activePmtilesUrl: string | null = options.pmtilesUrl ?? null;
	let activePmtilesName: string | null = options.pmtilesUrl ? 'hosted-extract.pmtiles' : null;
	let activePmtilesLayers: string[] = [];
	const ownedPmtilesKeys = new Set<string>();
	let pendingSync = false;

	const map = new maplibregl.Map({
		container,
		style: buildOfflineStyle(currentTheme, currentProjection, worldGeoJsonUrl),
		center: defaultCenter,
		zoom: defaultZoom,
		attributionControl: false
	});

	const applyProjectionSafe = (proj: AtlasMapProjection) => {
		try {
			map.setProjection({ type: proj });
		} catch {
			// Style may still be initializing; projection is already set in StyleSpecification
		}
	};

	const applyHoverFilter = (placeId: string | null) => {
		if (!map.getLayer('found-places-hover-collar')) return;
		map.setFilter('found-places-hover-collar', [
			'all',
			['!', ['has', 'point_count']],
			['==', ['get', 'placeId'], placeId ?? '']
		]);
	};

	const applyThemePalette = (theme: AtlasMapTheme) => {
		const p = PALETTES[theme];
		const inkTone: ExpressionSpecification = [
			'case',
			['==', ['get', 'isWeakEvidence'], true],
			p.pointWeakFill,
			p.pointFill
		];
		const setPaint = (layerId: string, prop: string, value: unknown) => {
			if (map.getLayer(layerId)) {
				map.setPaintProperty(layerId, prop, value);
			}
		};

		setPaint('found-ocean', 'background-color', vectorBasemapActive ? p.landFill : p.ocean);
		setPaint('found-graticules', 'line-color', p.graticule);
		setPaint('found-land-fill', 'fill-color', p.landFill);
		setPaint('found-land-fill', 'fill-opacity', vectorBasemapActive ? 0 : 1);
		setPaint('found-land-border', 'line-color', p.landBorder);
		setPaint('found-land-border', 'line-opacity', vectorBasemapActive ? 0 : 1);
		setPaint('ofm-landcover-grass', 'fill-color', p.grassFill);
		setPaint('ofm-landcover-wood', 'fill-color', p.woodFill);
		setPaint('ofm-park', 'fill-color', p.parkFill);
		setPaint('ofm-water', 'fill-color', p.waterFill);
		setPaint('ofm-water-outline', 'line-color', p.waterLine);
		setPaint('ofm-waterway-river', 'line-color', p.riverLine);
		setPaint('ofm-waterway-stream', 'line-color', p.streamLine);
		setPaint('found-us-counties-line', 'line-color', p.countyBorder);
		setPaint('found-us-states-line', 'line-color', p.stateBorder);
		setPaint('ofm-boundary-state', 'line-color', p.stateBorder);
		setPaint('ofm-boundary-country', 'line-color', p.countryBorder);
		setPaint('ofm-waterway-label', 'text-color', p.riverLabel);
		setPaint('ofm-waterway-label', 'text-halo-color', p.labelHalo);
		setPaint('ofm-peak-label', 'text-color', p.labelSubtle);
		setPaint('ofm-peak-label', 'text-halo-color', p.labelHalo);
		setPaint('found-us-county-labels', 'text-color', p.countyLabel);
		setPaint('found-us-county-labels', 'text-halo-color', p.labelHalo);
		setPaint('ofm-place-country', 'text-color', p.labelSubtle);
		setPaint('ofm-place-country', 'text-halo-color', p.labelHalo);
		setPaint('ofm-place-state', 'text-color', p.labelSubtle);
		setPaint('ofm-place-state', 'text-halo-color', p.labelHalo);
		setPaint('ofm-place-metro', 'text-color', p.labelPrimary);
		setPaint('ofm-place-metro', 'text-halo-color', p.labelHalo);
		setPaint('ofm-place-city-small', 'text-color', p.labelSecondary);
		setPaint('ofm-place-city-small', 'text-halo-color', p.labelHalo);
		setPaint('ofm-place-town', 'text-color', p.labelSecondary);
		setPaint('ofm-place-town', 'text-halo-color', p.labelHalo);
		setPaint('ofm-place-village', 'text-color', p.labelSubtle);
		setPaint('ofm-place-village', 'text-halo-color', p.labelHalo);
		setPaint('found-selected-halo-fill', 'fill-color', p.selectedAreaFill);
		setPaint('found-selected-halo-stroke-solid', 'line-color', p.pointHighlight);
		setPaint('found-selected-halo-stroke-dashed', 'line-color', p.pointHighlight);
		setPaint('found-corridors-rest', 'line-gradient', [
			'interpolate',
			['linear'],
			['line-progress'],
			0,
			p.arcRestStart,
			1,
			p.arcRestEnd
		]);
		setPaint('found-corridors-highlight-casing', 'line-color', p.arcCasing);
		setPaint('found-corridors-highlight-line', 'line-gradient', [
			'interpolate',
			['linear'],
			['line-progress'],
			0,
			p.arcStart,
			0.5,
			p.arcMid,
			1,
			p.arcEnd
		]);
		setPaint('found-places-cluster', 'circle-color', p.clusterInner);
		setPaint('found-places-cluster', 'circle-stroke-color', p.pointStroke);
		setPaint('found-places-hover-collar', 'circle-stroke-color', p.hoverCollar);
		setPaint('found-places-coarse-knockout', 'circle-color', p.pointStroke);
		setPaint('found-places-coarse-ring', 'circle-color', p.coarseFill);
		setPaint('found-places-coarse-ring', 'circle-stroke-color', inkTone);
		setPaint('found-places-coarse-core', 'circle-color', inkTone);
		setPaint('found-places-point', 'circle-color', inkTone);
		setPaint('found-places-point', 'circle-stroke-color', p.pointStroke);
		setPaint('found-selected-place-collar', 'circle-color', p.pointStroke);
		setPaint('found-selected-place-collar', 'circle-stroke-color', p.pointHighlight);
		setPaint('found-selected-place-coarse-ring', 'circle-color', p.pointStroke);
		setPaint('found-selected-place-coarse-ring', 'circle-stroke-color', inkTone);
		setPaint('found-selected-place-coarse-core', 'circle-color', inkTone);
		setPaint('found-selected-place-precise', 'circle-color', inkTone);
		setPaint('found-selected-place-precise', 'circle-stroke-color', p.pointStroke);

		for (const layerId of activePmtilesLayers) {
			if (!map.getLayer(layerId)) continue;
			if (layerId === 'found-pmtiles-raster') continue;
			if (layerId.toLowerCase().includes('water')) {
				setPaint(layerId, 'fill-color', p.pmtilesWater);
			} else {
				setPaint(layerId, 'line-color', p.pmtilesLine);
			}
		}
		map.triggerRepaint();
	};

	const syncSources = () => {
		if (!latestBundle) return;
		const placesSrc = map.getSource('found-places') as GeoJSONSource | undefined;
		const selectedPlaceSrc = map.getSource('found-selected-place') as GeoJSONSource | undefined;
		const selectedHaloSrc = map.getSource('found-selected-halo') as GeoJSONSource | undefined;
		const corridorsRestSrc = map.getSource('found-corridors-rest') as GeoJSONSource | undefined;
		const corridorsHiSrc = map.getSource('found-corridors-highlight') as GeoJSONSource | undefined;
		if (!placesSrc || !selectedPlaceSrc || !selectedHaloSrc || !corridorsRestSrc || !corridorsHiSrc) {
			pendingSync = true;
			return;
		}
		pendingSync = false;

		const {
			placesFc,
			selectedPlaceFc,
			selectedHaloFc,
			selectedAreaMinZoom,
			corridorsRestFc,
			corridorsHighlightFc,
			corridorCoords
		} = buildFilteredMapGeoJson(latestBundle, latestFilters);

		lastCounts = {
			places: placesFc.features.length,
			corridors: corridorsRestFc.features.length + corridorsHighlightFc.features.length,
			halos: selectedHaloFc.features.length
		};
		lastCorridorCoords = corridorCoords;

		placesSrc.setData(placesFc);
		selectedPlaceSrc.setData(selectedPlaceFc);
		selectedHaloSrc.setData(selectedHaloFc);
		corridorsRestSrc.setData(corridorsRestFc);
		corridorsHiSrc.setData(corridorsHighlightFc);

		// Gate selected geodesic area layers so sub-collar polygons stay hidden at low zoom
		for (const layerId of [
			'found-selected-halo-fill',
			'found-selected-halo-stroke-solid',
			'found-selected-halo-stroke-dashed'
		]) {
			if (map.getLayer(layerId)) {
				map.setLayerZoomRange(layerId, selectedAreaMinZoom, 24);
			}
		}
		applyHoverFilter(hoveredPlaceId);
	};

	const releasePmtiles = () => {
		for (const key of ownedPmtilesKeys) protocol.tiles.delete(key);
		ownedPmtilesKeys.clear();
	};

	const detachPmtilesLayers = () => {
		for (const layerId of activePmtilesLayers) {
			if (map.getLayer(layerId)) map.removeLayer(layerId);
		}
		activePmtilesLayers = [];
		if (map.getSource('found-pmtiles')) map.removeSource('found-pmtiles');
	};

	const attachPmtilesLayers = async (pmtilesKeyUrl: string, archive?: PMTiles) => {
		const palette = PALETTES[currentTheme];
		let vectorLayerIds: string[] = [];
		let isRaster = false;

		if (archive) {
			try {
				const header = await archive.getHeader();
				isRaster = header.tileType !== 1;
				if (!isRaster) {
					const meta = (await archive.getMetadata()) as {
						vector_layers?: Array<{ id: string }>;
					} | null;
					if (Array.isArray(meta?.vector_layers)) {
						vectorLayerIds = meta.vector_layers.map((v) => v.id);
					}
				}
			} catch {
				// Proceed with default vector layer detection
			}
		}

		if (pmtilesKeyUrl !== activePmtilesUrl) return;
		detachPmtilesLayers();
		// Always anchor custom basemaps below archive data layers
		const beforeLayerId = map.getLayer('found-selected-halo-fill')
			? 'found-selected-halo-fill'
			: map.getLayer('found-corridors-rest')
				? 'found-corridors-rest'
				: undefined;

		if (isRaster) {
			map.addSource('found-pmtiles', {
				type: 'raster',
				url: `pmtiles://${pmtilesKeyUrl}`,
				tileSize: 256
			});
			map.addLayer(
				{
					id: 'found-pmtiles-raster',
					type: 'raster',
					source: 'found-pmtiles',
					paint: { 'raster-opacity': 0.88 }
				},
				beforeLayerId
			);
			activePmtilesLayers.push('found-pmtiles-raster');
		} else {
			map.addSource('found-pmtiles', {
				type: 'vector',
				url: `pmtiles://${pmtilesKeyUrl}`
			});
			const targets =
				vectorLayerIds.length > 0
					? vectorLayerIds.slice(0, 8)
					: ['water', 'boundaries', 'roads', 'places'];

			for (const sourceLayer of targets) {
				const layerId = `found-pmtiles-${sourceLayer}`;
				const isWater = sourceLayer.toLowerCase().includes('water');
				map.addLayer(
					isWater
						? {
								id: layerId,
								type: 'fill',
								source: 'found-pmtiles',
								'source-layer': sourceLayer,
								paint: { 'fill-color': palette.pmtilesWater }
							}
						: {
								id: layerId,
								type: 'line',
								source: 'found-pmtiles',
								'source-layer': sourceLayer,
								paint: { 'line-color': palette.pmtilesLine, 'line-width': 0.9 }
							},
					beforeLayerId
				);
				activePmtilesLayers.push(layerId);
			}
		}
	};

	const bindInteractions = () => {
		const setHover = (placeId: string | null) => {
			if (hoveredPlaceId === placeId) return;
			hoveredPlaceId = placeId;
			applyHoverFilter(placeId);
			options.onPlaceHover?.(placeId);
		};

		// Cluster click zooms smoothly into cluster, or selects top leaf if already expanded
		map.on('click', 'found-places-cluster', async (e) => {
			// If a selected unclustered node sits on top of the cluster, let its click win
			const topSelected = map.queryRenderedFeatures(e.point, {
				layers: map.getLayer('found-selected-place-hit') ? ['found-selected-place-hit'] : []
			});
			if (topSelected.length > 0) return;

			const feature = e.features?.[0];
			if (!feature || feature.geometry.type !== 'Point') return;
			const clusterId = feature.properties?.cluster_id;
			const src = map.getSource('found-places') as GeoJSONSource | undefined;
			if (!src || typeof clusterId !== 'number') return;
			try {
				const zoom = await src.getClusterExpansionZoom(clusterId);
				if (zoom <= map.getZoom() + 0.15) {
					const leaves = await src.getClusterLeaves(clusterId, 1, 0);
					const leafPlaceId = leaves[0]?.properties?.placeId;
					if (typeof leafPlaceId === 'string') {
						options.onPlaceSelect?.(leafPlaceId);
						return;
					}
				}
				map.easeTo({
					center: feature.geometry.coordinates as [number, number],
					zoom: Math.min(Math.max(zoom + 0.6, map.getZoom() + 1.2), 11.5)
				});
			} catch {
				// Ignore transient cluster errors
			}
		});

		for (const hitLayer of ['found-selected-place-hit', 'found-places-point-hit'] as const) {
			map.on('click', hitLayer, (e) => {
				const placeId = e.features?.[0]?.properties?.placeId;
				if (typeof placeId === 'string') {
					options.onPlaceSelect?.(placeId);
				}
			});

			map.on('mouseenter', hitLayer, (e) => {
				map.getCanvas().style.cursor = 'pointer';
				const placeId = e.features?.[0]?.properties?.placeId;
				if (typeof placeId === 'string') setHover(placeId);
			});

			map.on('mousemove', hitLayer, (e) => {
				const placeId = e.features?.[0]?.properties?.placeId;
				if (typeof placeId === 'string') setHover(placeId);
			});

			map.on('mouseleave', hitLayer, () => {
				map.getCanvas().style.cursor = '';
				setHover(null);
			});
		}

		for (const corridorLayer of ['found-corridors-highlight-line', 'found-corridors-rest'] as const) {
			map.on('click', corridorLayer, (e) => {
				const placeHitLayers = ['found-selected-place-hit', 'found-places-point-hit'].filter((id) =>
					Boolean(map.getLayer(id))
				);
				if (placeHitLayers.length > 0 && map.queryRenderedFeatures(e.point, { layers: placeHitLayers }).length > 0) {
					return;
				}
				const corridorId = e.features?.[0]?.properties?.corridorId;
				if (typeof corridorId === 'string') {
					options.onCorridorSelect?.(corridorId);
				}
			});

			map.on('mouseenter', corridorLayer, () => {
				map.getCanvas().style.cursor = 'pointer';
			});

			map.on('mouseleave', corridorLayer, () => {
				map.getCanvas().style.cursor = '';
			});
		}

		map.on('mouseenter', 'found-places-cluster', () => {
			map.getCanvas().style.cursor = 'pointer';
		});

		map.on('mouseleave', 'found-places-cluster', () => {
			map.getCanvas().style.cursor = '';
		});
	};

	bindInteractions();

	map.on('style.load', () => {
		applyProjectionSafe(currentProjection);
		syncSources();
		if (activePmtilesUrl) {
			void attachPmtilesLayers(activePmtilesUrl, activePmtilesArchive ?? undefined);
		}
	});

	map.on('load', () => {
		isReady = true;
		applyProjectionSafe(currentProjection);
		syncSources();
		options.onReady?.();
	});

	map.on('sourcedata', (e) => {
		const hasDecodedTile = Boolean((e as { tile?: unknown }).tile);
		if (!vectorBasemapActive && e.sourceId === 'openmaptiles' && (hasDecodedTile || e.isSourceLoaded)) {
			if (hasDecodedTile) {
				vectorBasemapActive = true;
				applyThemePalette(currentTheme);
			}
		}
	});

	map.on('error', () => {
		// Gracefully preserve offline GeoJSON basemap if remote vector tiles fail
	});

	const reconcile = () => {
		if (pendingSync) syncSources();
	};
	map.on('styledata', reconcile);
	map.on('idle', reconcile);

	const safeFitBounds = (
		bounds: maplibregl.LngLatBounds,
		opts: {
			padding?: number | { top: number; bottom: number; left: number; right: number };
			maxZoom?: number;
			duration?: number;
		} = {}
	) => {
		try {
			const rect = map.getContainer().getBoundingClientRect();
			const maxWPad = Math.max(0, rect.width - 120);
			const maxHPad = Math.max(0, rect.height - 120);
			const rawPad = opts.padding ?? 48;
			let padObj =
				typeof rawPad === 'number'
					? { top: rawPad, bottom: rawPad, left: rawPad, right: rawPad }
					: { ...rawPad };
			const horiz = padObj.left + padObj.right;
			if (horiz > maxWPad && horiz > 0) {
				const scale = maxWPad / horiz;
				padObj.left = Math.round(padObj.left * scale);
				padObj.right = Math.round(padObj.right * scale);
			}
			const vert = padObj.top + padObj.bottom;
			if (vert > maxHPad && vert > 0) {
				const scale = maxHPad / vert;
				padObj.top = Math.round(padObj.top * scale);
				padObj.bottom = Math.round(padObj.bottom * scale);
			}
			const cam = map.cameraForBounds(bounds, {
				padding: padObj,
				maxZoom: opts.maxZoom ?? 6.5
			});
			if (cam && cam.center) {
				map.flyTo({
					center: cam.center,
					zoom: cam.zoom ?? opts.maxZoom ?? 4,
					bearing: cam.bearing ?? 0,
					duration: opts.duration ?? 850,
					essential: true
				});
				return;
			}
		} catch {
			// Fall back to bounds center below
		}
		try {
			const center = bounds.getCenter();
			if (Number.isFinite(center.lng) && Number.isFinite(center.lat)) {
				map.flyTo({
					center: [center.lng, center.lat],
					zoom: Math.min(opts.maxZoom ?? 4, 3.6),
					duration: opts.duration ?? 850,
					essential: true
				});
			}
		} catch {
			// Ignore if map was destroyed during transition
		}
	};

	return {
		map,

		safeFitBounds,

		setData(bundle: PublishedBundle, filters: AtlasMapFilters = {}) {
			latestBundle = bundle;
			latestFilters = filters;
			syncSources();
		},

		flyToPlace(place: Place, flyOptions = {}) {
			if (typeof place.lat !== 'number' || typeof place.lng !== 'number') return;
			const targetZoom =
				flyOptions.zoom ??
				(place.precision === 'exact'
					? 9.5
					: place.precision === 'city'
						? 7.5
						: place.precision === 'county'
							? 6.2
							: place.precision === 'region'
								? 5.0
								: 3.5);
			map.flyTo({
				center: [place.lng, place.lat],
				zoom: targetZoom,
				duration: flyOptions.duration ?? 900,
				essential: true
			});
		},

		fitToCorridors(padding = 64) {
			if (lastCorridorCoords.length === 0) return;
			const bounds = new maplibregl.LngLatBounds();
			for (const coord of lastCorridorCoords) {
				bounds.extend(coord);
			}
			const pad =
				currentProjection === 'mercator' && typeof padding === 'number'
					? { top: padding, bottom: padding, left: Math.round(padding * 0.6), right: Math.max(padding, 160) }
					: padding;
			safeFitBounds(bounds, { padding: pad, maxZoom: 6.5, duration: 850 });
		},

		resetView() {
			map.flyTo({
				center: defaultCenter,
				zoom: defaultZoom,
				pitch: 0,
				bearing: 0,
				duration: 750
			});
		},

		setTheme(theme: AtlasMapTheme) {
			if (theme === currentTheme) return;
			currentTheme = theme;
			// Update paint properties in place instead of replacing the Globe style,
			// keeping sources, zoom ranges, and PMTiles layers flicker-free.
			if (map.getLayer('found-ocean')) {
				applyThemePalette(currentTheme);
			} else {
				map.setStyle(buildOfflineStyle(currentTheme, currentProjection, worldGeoJsonUrl), {
					diff: false
				});
				pendingSync = true;
			}
		},

		setProjection(projection: AtlasMapProjection) {
			if (projection === currentProjection) return;
			currentProjection = projection;
			applyProjectionSafe(currentProjection);
		},

		async loadLocalPmtiles(file: File) {
			const archive = new PMTiles(new FileSource(file));
			const header = await archive.getHeader();
			const bounds: [number, number, number, number] = [
				header.minLon,
				header.minLat,
				header.maxLon,
				header.maxLat
			];

			const key = archive.source.getKey();
			detachPmtilesLayers();
			releasePmtiles();
			protocol.add(archive);
			ownedPmtilesKeys.add(key);
			activePmtilesArchive = archive;
			activePmtilesUrl = key;
			activePmtilesName = file.name;

			try {
				if (!map.isStyleLoaded()) {
					await new Promise<void>((resolve) => void map.once('idle', () => resolve()));
				}
				await attachPmtilesLayers(key, archive);
			} catch (err) {
				detachPmtilesLayers();
				releasePmtiles();
				activePmtilesArchive = null;
				activePmtilesUrl = null;
				activePmtilesName = null;
				throw err;
			}

			if (
				Number.isFinite(bounds[0]) &&
				Number.isFinite(bounds[1]) &&
				Number.isFinite(bounds[2]) &&
				Number.isFinite(bounds[3])
			) {
				safeFitBounds(
					new maplibregl.LngLatBounds([bounds[0], bounds[1]], [bounds[2], bounds[3]]),
					{ padding: 48, maxZoom: 11, duration: 900 }
				);
			}

			return { name: file.name, bounds };
		},

		getRenderedDebugState(): AtlasMapDebugState {
			const center = map.getCenter();
			const lng = Number.isFinite(center?.lng) ? center.lng : defaultCenter[0];
			const lat = Number.isFinite(center?.lat) ? center.lat : defaultCenter[1];
			return {
				ready: isReady,
				theme: currentTheme,
				projection: currentProjection,
				center: [Number(lng.toFixed(4)), Number(lat.toFixed(4))],
				zoom: Number(map.getZoom().toFixed(2)),
				visiblePlaceCount: lastCounts.places,
				visibleCorridorCount: lastCounts.corridors,
				visibleHaloCount: lastCounts.halos,
				pmtilesLoaded: Boolean(activePmtilesUrl),
				pmtilesName: activePmtilesName,
				vectorBasemapActive
			};
		},

		destroy() {
			releasePmtiles();
			map.remove();
		}
	};
}
