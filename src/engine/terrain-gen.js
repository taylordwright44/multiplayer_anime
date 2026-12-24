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
// The climate runs one way across the map (climate, coldSite): snow in the north (−z), whatever the height, desert only in
// the south, temperate country between — so the two never meet, and each comes on gradually. Only looks: the heights don't
// know of it (dry land out of the hot side is still terraced, but green, or under snow).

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
	meadow: hex( 0x8cc04a ), grass: hex( 0x62a23a ), forest: hex( 0x3b6b2c ), alpine: hex( 0x8b9a62 ), rock: hex( 0x8b887e ), snow: hex( 0xf0f5fa ),
	savanna: hex( 0xc2b352 ), heath: hex( 0x8c9468 ), frost: hex( 0xd3ded6 ),
	sand: hex( 0xdcc78e ), flat: hex( 0xe0bf85 ), silt: hex( 0x7d8a6e ), deep: hex( 0x3f5358 ), strata: [ hex( 0xd9a066 ), hex( 0xc0693d ), hex( 0xe6c58f ), hex( 0xb0522e ), hex( 0xcf8a52 ) ]
};

/** the land of a seed. half: the walkable world's half width (m) — the land ends in the sea around it */
export function createTerrain( seed = 7, half = HALF ) {

	const n = createNoise3( seed ), m = createNoise3( seed * 7 + 3 );

	let dryAt = 0; // (where the dry country's noise is read from: below)
	const warm = ( x, z ) => {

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
		const dry = sm( 0.05, 0.22, fbm( m, x / 2200 + dryAt, 2.2, z / 2200 + 5, { octaves: 2 } ) ) * sm( 600, 1300, r ) * ( 0.4 + 0.6 * inland );
		const moist = fbm( m, x / 650, 5.5, z / 650, { octaves: 3 } );
		return { wx, wz, r, home, cont, mtn, dry, moist, seaward };

	};

	// the land without rivers and their lakes (rivers.js traces them over it)
	const base = ( x, z, f = warm( x, z ) ) => {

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
	// (the dry country has to have a good piece in the south, where the desert is: its noise read a way along until it has)
	{

		let most = - 1, at = 0;
		for ( let k = 0; k < 12 && most < 30; k ++ ) {

			dryAt = k * 7.3;
			let hot = 0;
			for ( let i = - 9; i <= 9; i ++ ) for ( let j = 2; j <= 9; j ++ ) { const f = warm( i / 10 * half, j / 10 * half ); if ( f.dry > 0.5 && f.seaward < - 100 ) hot ++; }
			if ( hot > most ) { most = hot; at = dryAt; }

		}
		dryAt = at;

	}
	const R = createRivers( { base, fields: warm, half, noise: m, seed } );

	// ---- the climate: the cold lies north (−z), always; its middle, east or west, where there's the most gentle, low land for
	// snow to lie on
	const COLD_AT = 0.36, HOT_AT = 0.02; // (of the world's half width, along that way: snow past the one, desert short of the other)
	let site = null;
	const coldSite = () => {

		if ( site ) return site;
		const r = 0.2 * half, z0 = - 0.58 * half;
		let best = - 1;
		for ( const k of [ 0, - 1, 1, - 2, 2, - 3, 3, - 4, 4 ] ) {

			const x0 = k * 0.1 * half;
			let ok = 0;
			for ( let i = 0; i < 40; i ++ ) {

				const q = r * Math.sqrt( ( i + 0.5 ) / 40 ), b = i * 2.4, x = x0 + Math.cos( b ) * q, z = z0 + Math.sin( b ) * q, f = warm( x, z ), h = base( x, z, f );
				if ( h > SEA + 3 && h < 200 && f.mtn < 0.3 && Math.hypot( base( x + 6, z ) - h, base( x, z + 6 ) - h ) < 1.2 ) ok ++;

			}
			if ( ok > best ) { best = ok; site = { x: x0, z: z0, r, ux: 0, uz: - 1 }; }

		}
		return site;

	};
	// how far along the cold's way (in half widths), its lines wandering in bays and tongues, ragged close to
	const BEND = 0.55;
	const climate = ( x, z ) => {

		const S = coldSite(), w = 0.42 * half;
		return ( x * S.ux + z * S.uz + 70 * fbm( m, x / 330 + 40, 27.7, z / 330, { octaves: 3 } ) ) / half + BEND * fbm( m, x / w + 31, 33.3, z / w, { octaves: 2 } );

	};
	const chillAt = ( s, x, z ) => sm( COLD_AT - 0.11, COLD_AT + 0.11, s ) * sm( 420, 620, Math.hypot( x, z ) ); // (never the spawn's meadow)
	const fields = ( x, z ) => {

		const f = warm( x, z ), s = climate( x, z );
		f.cold = chillAt( s, x, z );
		f.heat = 1 - sm( - 0.3, 0.12, s ); // (the meadows' yellowing toward the hot side)
		f.arid = f.dry * ( 1 - sm( HOT_AT - 0.06, HOT_AT + 0.06, s ) );
		return f;

	};
	/** how cold it is there, 0 … 1 ( > ½: under snow) */
	const cold = ( x, z ) => {

		const S = coldSite();
		if ( ( x * S.ux + z * S.uz + 70 ) / half + BEND < COLD_AT - 0.11 ) return 0; // (nowhere near)
		return chillAt( climate( x, z ), x, z );

	};
	const height = ( x, z, f = fields( x, z ) ) => R.carve( x, z, base( x, z, f ) );
	let bridges = null;

	/** ground colour (linear 0..1, sRGB-encoded values) and biome weights at a point, given its height and slope (rise / run) */
	const biome = ( x, z, h, slope, f ) => {

		const lush = sm( - 0.15, 0.35, f.moist ) * ( 1 - f.arid );
		const coast = sm( - 400, - 100, f.seaward ); // (the sea's beaches: wider than a lake's)
		const shore = 1 - sm( SEA + 1, SEA + 3.5 + 2 * coast, h );
		const steep = sm( 0.55, 0.95, slope );
		const high = sm( 170, 300, h );
		let tree = sm( - 0.05, 0.3, f.moist ) * ( 1 - f.dry ) * ( 1 - sm( 0.45, 0.7, slope ) ) * ( 1 - sm( SNOW - 60, SNOW - 10, h ) ) * sm( SEA + 2.5, SEA + 5, h );
		tree *= sm( 60, 160, f.r ) * 0.95 + 0.05; // the spawn meadow: a few trees
		const grass = ( 1 - f.arid ) * ( 1 - shore ) * ( 1 - steep ) * ( 1 - sm( SNOW - 40, SNOW, h ) );
		const rocky = Math.max( steep, f.mtn * high * 0.6, f.dry * 0.5 );

		let c = mixc( C.meadow, C.grass, lush );
		c = mixc( c, C.forest, tree * 0.75 ); // forests read as dark masses from afar (where the trees themselves are culled)
		c = mixc( c, C.alpine, high * 0.7 );
		// (toward the desert the meadows turn to gold; toward the snow they dull, then frost over, paler and paler, before the snow itself: the grass takes its colour from here)
		c = mixc( c, C.savanna, 0.5 * f.heat * ( 1 - 0.7 * tree ) );
		c = mixc( c, C.heath, 0.5 * sm( 0, 0.15, f.cold ) );
		c = mixc( c, C.frost, 0.92 * sm( 0.03, 0.42, f.cold + 0.05 * n( x / 45, 3.9, z / 45 ) * sm( 0, 0.1, f.cold ) ) );
		if ( f.arid > 0 ) {

			const band = C.strata[ ( ( Math.floor( h / 7 ) % 5 ) + 5 ) % 5 ];
			c = mixc( c, slope < 0.25 ? C.flat : band, f.arid );

		}

		c = mixc( c, C.sand, shore );
		// the sea floor (and a lake's): sand by the shore, silt and weed further down, dark in the deep
		if ( h < SEA ) { c = mixc( c, C.silt, sm( 3, 18, SEA - h ) * 0.8 ); c = mixc( c, C.deep, sm( 25, 90, SEA - h ) ); }
		c = mixc( c, C.rock, steep * ( 1 - f.arid * 0.6 ) );
		// snow over it all but the cliffs, down to the water's edge, thin and patchy where the cold country begins
		// (by the sea a strip of beach is left bare; a lake's or a river's bank is white down to the water)
		const bare = 1 - sm( - 120, - 220, f.seaward );
		const snow = f.cold > 0 ? sm( 0.32, 0.62, f.cold + 0.14 * n( x / 21, 5.2, z / 21 ) + 0.12 * n( x / 90, 7.7, z / 90 ) ) * sm( SEA - 1.1 + 1.7 * bare, SEA - 0.5 + 2.3 * bare, h ) * ( 1 - 0.85 * steep ) : 0;
		if ( snow > 0 ) c = mixc( c, C.snow, snow );
		const v = 0.93 + 0.14 * n( x / 37, 2.2, z / 37 ) * ( 1 - 0.75 * snow ) + 0.05 * snow; // painterly brightness patches
		c = [ c[ 0 ] * v, c[ 1 ] * v, c[ 2 ] * v ];
		// surface for the detail textures: sand (beaches, dry flats) and rock (cliffs, high mountain ground)
		const sand = Math.max( shore, f.arid * ( 1 - steep ) ) * ( 1 - snow );
		const rock = Math.max( steep * ( 1 - f.arid * 0.4 ), f.mtn * high * 0.6 ) * ( 1 - snow );
		return { c, tree, grass, rocky, dry: f.arid, sand, rock };

	};

	return { fields, height, biome, cold, coldSite,
		/** the land without its rivers (its lakes in it), and how far out to sea (m; < 0 inland): ice.js */
		still: ( x, z ) => R.land( x, z ), seawardAt: ( x, z ) => warm( x, z ).seaward,
	 noise: n, rivers: R.rivers, lakes: R.lakes, caves: R.caves, rocks: R.rocks, flowAt: R.flowAt, flowMap: R.flowMap,
		get bridges() { return bridges ??= R.bridgesFor( height ); } };

}

/** inner grid: vertex count per side for a cell size */
export const innerN = ( cell ) => Math.round( WORLD / cell );
