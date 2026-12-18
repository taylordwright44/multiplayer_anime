// World seeds. Every seed makes a world: the terrain's noise and every random choice go through mulberry32, which
// takes any 32-bit number (lib/noise.js), and the terrain keeps the spawn a meadow by design (terrain-gen.js: no
// mountains within ~400 m, no lakes, a few trees) — test/seed.test.js checks hundreds of them. Seeds are kept to
// 1 … 2³¹ − 1; a seed typed as words is hashed to one (the same words, the same world).

export const SEED_MAX = 2147483647;

export const randomSeed = () => 1 + Math.floor( Math.random() * 999999 );

/** @param {string|number} input @return {number} the seed (an integer, 1 … 2³¹ − 1) */
export function parseSeed( input ) {

	const t = String( input ?? '' ).trim();
	if ( ! t ) return randomSeed();
	if ( /^-?\d+$/.test( t ) ) {

		const n = Math.abs( Number( t ) ) % SEED_MAX;
		return n || 1;

	}

	// words: FNV-1a over the UTF-16 code units, folded into the range
	let h = 0x811c9dc5;
	for ( let i = 0; i < t.length; i ++ ) { h ^= t.charCodeAt( i ); h = Math.imul( h, 0x01000193 ); }
	return ( h >>> 0 ) % SEED_MAX || 1;

}
