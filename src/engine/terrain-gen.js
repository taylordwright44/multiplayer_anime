// The world's terrain as pure functions (no three.js): used by the generation workers (gen-worker.js) and the
// page. Deterministic from a seed.
//
//   inner world  WORLD m square (walkable), a CELL m grid, cut into tiles of TILE cells
//   outer ring   OUTER m square around it, an OCELL m grid (the far view: mountains past the world's edge)
//
// The world's size is chosen when it's made (WORLD_SIZES: 4, 8 or 16 km; setWorldSize, before anything is built —
// world.js createWorld): the land is the same for a seed whatever its size (a bigger world, more of it) except at its
// edges, where it comes down to the sea that rings it (createTerrain's half): the walkable world is an island, the
// outer ring (at least twice the world's width) open sea with a few islands far out.
//
// Landscape, from large to small: a domain-warped continent field (lowlands, lakes where it dips under the sea level),
// ridged mountain ranges in a mask that keeps them 0.4–1 km away from the spawn, rolling hills, fine detail; dry
// regions are terraced into mesas (striped red rock and sand). Biomes come from moisture, dryness, height and slope.

import { createNoise3, fbm, ridged } from './lib/noise.js';
import { createRivers } from './rivers.js';

export const TILE = 64; // cells per tile (inner and outer)
export const OCELL = 32;
// (what grows, the ground's grid and its tiles are made in pieces as the players move — world.js, grid.js — so a
// bigger world costs little more memory: ~4.7 GB of Chrome's at 16 km, ~4.1 GB at 8 km; it takes longer to load)
export const WORLD_SIZES = [ 4096, 8192, 16384 ], DEFAULT_WORLD = 8192;
export let WORLD = DEFAULT_WORLD, HALF = WORLD / 2;
export let OUTER = 24576, OHALF = OUTER / 2, ON = OUTER / OCELL;
/** the walkable world's width (m): one of WORLD_SIZES (anything else: the nearest) */
export function setWorldSize( size ) {

	const s = WORLD_SIZES.reduce( ( a, b ) => ( Math.abs( b - size ) < Math.abs( a - size ) ? b : a ) );
	WORLD = s; HALF = s / 2;
	// (the ring: its inner edge on its own tile grid — (OHALF − HALF) a whole number of OCELL × TILE)
	OUTER = Math.max( 24576, 2 * s ); OHALF = OUTER / 2; ON = OUTER / OCELL;
	return s;

}
export const SEA = 0;
export const SNOW = 330; // m: the snow line (± its noise)

const sm = ( a, b, x ) => { const t = Math.min( 1, Math.max( 0, ( x - a ) / ( b - a ) ) ); return t * t * ( 3 - 2 * t ); };
const mix = ( a, b, t ) => a + ( b - a ) * t;
const hex = ( h ) => [ ( ( h >> 16 ) & 255 ) / 255, ( ( h >> 8 ) & 255 ) / 255, ( h & 255 ) / 255 ];
const mixc = ( a, b, t ) => [ mix( a[ 0 ], b[ 0 ], t ), mix( a[ 1 ], b[ 1 ], t ), mix( a[ 2 ], b[ 2 ], t ) ];

const C = {
	meadow: hex( 0x8cc04a ), grass: hex( 0x62a23a ), forest: hex( 0x3b6b2c ), alpine: hex( 0x8b9a62 ), rock: hex( 0x8b887e ),
	sand: hex( 0xdcc78e ), flat: hex( 0xe0bf85 ), silt: hex( 0x7d8a6e ), deep: hex( 0x3f5358 ), strata: [ hex( 0xd9a066 ), hex( 0xc0693d ), hex( 0xe6c58f ), hex( 0xb0522e ), hex( 0xcf8a52 ) ]
};

/** the land of a seed. half: the walkable world's half width (m) — the land ends in the sea around it */
export function createTerrain( seed = 7, half = HALF ) {

	const n = createNoise3( seed ), m = createNoise3( seed * 7 + 3 );

	const fields = ( x, z ) => {

		const wx = x + 240 * fbm( m, x / 1100, 1.7, z / 1100, { octaves: 3 } );
		const wz = z + 240 * fbm( m, x / 1100, 8.3, z / 1100, { octaves: 3 } );
		const r = Math.hypot( x, z );
		const home = sm( 220, 700, r ); // 0 in the spawn meadow
		const cont = fbm( n, wx / 2600, 0.5, wz / 2600, { octaves: 3 } );
		// the sea round the world: the walkable world is an island. seaward: m past its coastline (< 0 inland), a
		// rounded square ~700 m in from the world's edge, wandering ±400 m; past the edge, open sea
		const ex = Math.abs( wx ) / half, ez = Math.abs( wz ) / half, edge = half * ( 1 - Math.pow( ex ** 4 + ez ** 4, 1 / 4 ) ); // (m in from the edge)
		const wander = 330 + 0.06 * half; // (bays and headlands: bigger round a bigger world)
		const coastIn = Math.min( half - 900, 550 + 0.035 * half + wander * fbm( m, x / ( 1200 + 0.1 * half ) + 17, 3.3, z / ( 1200 + 0.1 * half ), { octaves: 3 } ) + 160 * fbm( n, x / 480, 6.1, z / 480, { octaves: 2 } ) );
		const seaward = coastIn - edge;
		const inland = 1 - sm( - 900, - 250, seaward ); // (mountains and deserts end short of it)
		const mtn = sm( - 0.08, 0.22, fbm( n, wx / 1800 + 7, 4.4, wz / 1800, { octaves: 2 } ) ) * sm( 400, 1000, r ) * inland;
		const dry = sm( 0.05, 0.22, fbm( m, x / 2200, 2.2, z / 2200 + 5, { octaves: 2 } ) ) * sm( 600, 1300, r ) * ( 0.4 + 0.6 * inland );
		const moist = fbm( m, x / 650, 5.5, z / 650, { octaves: 3 } );
		return { wx, wz, r, home, cont, mtn, dry, moist, seaward };

	};

	// the land without rivers and their lakes (rivers.js traces them over it)
	const base = ( x, z, f = fields( x, z ) ) => {

		const { wx, wz, home, cont, mtn, dry } = f;
		// lowlands; lakes where the continent dips deepest (never at the spawn): a few, not big
		let h = 28 + ( cont > 0 ? cont * 200 : cont * 125 ) * home;
		h += fbm( n, wx / 420, 3.1, wz / 420, { octaves: 4 } ) * mix( 10, 42, home );
		h += fbm( n, x / 80, 9.9, z / 80, { octaves: 3 } ) * 3.5;
		h += mtn * Math.pow( ridged( n, wx / 1100, 6.6, wz / 1100, { octaves: 6 } ), 1.7 ) * 720;
		if ( dry > 0 ) { // mesas: terraces 24 m high with steep risers

			const step = 24, k = h / step, fl = Math.floor( k );
			h = mix( h, ( fl + sm( 0.5, 0.92, k - fl ) ) * step, dry * 0.85 );

		}

		// to the sea: the land comes down to a beach a couple of metres up (here and there it doesn't: cliffs), then
		// sinks — a shelf a few metres down, a slope to the deep floor (~150 m); far out, now and then an island
		const s = f.seaward;
		if ( s > - 400 ) {

			const cliff = sm( 0.12, 0.32, fbm( m, x / 700 + 9, 21.1, z / 700, { octaves: 2 } ) );
			const beach = 1.8 + 1.4 * fbm( n, x / 120, 17.3, z / 120, { octaves: 2 } );
			if ( h > beach ) h = mix( h, beach + ( h - beach ) * 0.1, sm( - 380, - 110, s ) * ( 1 - cliff ) );
			const depth = 4 + 36 * sm( 0, 450, s ) + 110 * sm( 450, 1500, s ) + fbm( n, wx / 300, 14.1, wz / 300, { octaves: 3 } ) * 10 * sm( 100, 600, s );
			const isle = sm( 0.16, 0.36, fbm( m, x / 1500 + 3, 12.3, z / 1500, { octaves: 3 } ) ) * ( depth + 22 + fbm( n, x / 160, 4.7, z / 160, { octaves: 3 } ) * 12 ) * sm( 1800, 2800, s );
			h = mix( h, SEA - depth + isle, sm( - 160, 140, s ) );

		}

		return h;

	};
	const R = createRivers( { base, fields, half, noise: m, seed } );
	const height = ( x, z, f = fields( x, z ) ) => R.carve( x, z, base( x, z, f ) );
	let bridges = null;

	/** ground colour (linear 0..1, sRGB-encoded values) and biome weights at a point, given its height and slope (rise / run) */
	const biome = ( x, z, h, slope, f ) => {

		const lush = sm( - 0.15, 0.35, f.moist ) * ( 1 - f.dry );
		const coast = sm( - 400, - 100, f.seaward ); // (the sea's beaches: wider than a lake's)
		const shore = 1 - sm( SEA + 1, SEA + 3.5 + 2 * coast, h );
		const steep = sm( 0.55, 0.95, slope );
		const high = sm( 170, 300, h );
		let tree = sm( - 0.05, 0.3, f.moist ) * ( 1 - f.dry ) * ( 1 - sm( 0.45, 0.7, slope ) ) * ( 1 - sm( SNOW - 60, SNOW - 10, h ) ) * sm( SEA + 2.5, SEA + 5, h );
		tree *= sm( 60, 160, f.r ) * 0.95 + 0.05; // the spawn meadow: a few trees
		const grass = ( 1 - f.dry ) * ( 1 - shore ) * ( 1 - steep ) * ( 1 - sm( SNOW - 40, SNOW, h ) );
		const rocky = Math.max( steep, f.mtn * high * 0.6, f.dry * 0.5 );

		let c = mixc( C.meadow, C.grass, lush );
		c = mixc( c, C.forest, tree * 0.75 ); // forests read as dark masses from afar (where the trees themselves are culled)
		c = mixc( c, C.alpine, high * 0.7 );
		if ( f.dry > 0 ) {

			const band = C.strata[ ( ( Math.floor( h / 7 ) % 5 ) + 5 ) % 5 ];
			c = mixc( c, slope < 0.25 ? C.flat : band, f.dry );

		}

		c = mixc( c, C.sand, shore );
		// the sea floor (and a lake's): sand by the shore, silt and weed further down, dark in the deep
		if ( h < SEA ) { c = mixc( c, C.silt, sm( 3, 18, SEA - h ) * 0.8 ); c = mixc( c, C.deep, sm( 25, 90, SEA - h ) ); }
		c = mixc( c, C.rock, steep * ( 1 - f.dry * 0.6 ) );
		const v = 0.93 + 0.14 * n( x / 37, 2.2, z / 37 ); // painterly brightness patches
		c = [ c[ 0 ] * v, c[ 1 ] * v, c[ 2 ] * v ];
		// surface for the detail textures: sand (beaches, dry flats) and rock (cliffs, high mountain ground)
		const sand = Math.max( shore, f.dry * ( 1 - steep ) );
		const rock = Math.max( steep * ( 1 - f.dry * 0.4 ), f.mtn * high * 0.6 );
		return { c, tree, grass, rocky, dry: f.dry, sand, rock };

	};

	return { fields, height, biome, noise: n, rivers: R.rivers, lakes: R.lakes, caves: R.caves, rocks: R.rocks, flowAt: R.flowAt, flowMap: R.flowMap,
		get bridges() { return bridges ??= R.bridgesFor( height ); } };

}

/** inner grid: vertex count per side for a cell size */
export const innerN = ( cell ) => Math.round( WORLD / cell );
