// What the villages' streets are made of (world.js paints them on the ground): one small repeating texture, a pattern a
// channel — r cobbles, g flagstones, b trodden dirt and gravel; each is how light it is there, 0 (the joints, the ruts)
// … 1 (a stone's top) — and the colours each kind of street gives it.

import * as THREE from 'three/webgpu';

export const STREET_M = 4; // m a repeat

export const STREETS = {
	cobble: { which: [ 1, 0, 0 ], low: 0x6b5f4e, high: 0xb3aca0 },
	dirt: { which: [ 0, 0, 1 ], low: 0x86683f, high: 0xb3925f },
	flags: { which: [ 0, 1, 0 ], low: 0xb08a55, high: 0xe0c08c },
	sand: { which: [ 0, 0, 1 ], low: 0xc9ad74, high: 0xe9d6a4 },
	snow: { which: [ 0, 0, 1 ], low: 0x9fb0c2, high: 0xd6e0ea },
	icy: { which: [ 1, 0, 0 ], low: 0xc9d6e2, high: 0x98a3b0 } // (cobbles swept clear, snow in the joints)
};

/** the patterns' levels ( Uint8Array, rgba, n × n ): cells of stones that wrap round the edges */
export function streetPattern( n = 512 ) {

	let s = 77;
	const rnd = () => ( s = ( s * 16807 ) % 2147483647 ) / 2147483647;
	const out = new Uint8Array( n * n * 4 ), lerp = ( a, b, t ) => a + ( b - a ) * t, sm = ( a, b, x ) => { const t = Math.min( 1, Math.max( 0, ( x - a ) / ( b - a ) ) ); return t * t * ( 3 - 2 * t ); };
	// stones: a jittered point in each of g × g cells; a texel's distance to the joint between the two nearest
	const stones = ( g, jitter, stagger ) => {

		const P = Array.from( { length: g * g }, () => [ 0.5 + ( rnd() - 0.5 ) * jitter, 0.5 + ( rnd() - 0.5 ) * jitter, rnd() ] );
		return ( u, v ) => {

			const x = u * g, y = v * g, i = Math.floor( x ), j = Math.floor( y );
			let d1 = 9, d2 = 9, tone = 0;
			for ( let b = - 1; b <= 1; b ++ ) for ( let a = - 2; a <= 2; a ++ ) {

				const jj = ( j + b + g ) % g, p = P[ jj * g + ( i + a + g ) % g ], d = Math.hypot( i + a + p[ 0 ] + ( jj % 2 ) * stagger - x, j + b + p[ 1 ] - y );
				if ( d < d1 ) { d2 = d1; d1 = d; tone = p[ 2 ]; } else if ( d < d2 ) d2 = d;

			}
			return [ d2 - d1, tone ];

		};

	};
	// smooth noise that wraps, and its octaves
	const noise = ( g ) => {

		const V = Array.from( { length: g * g }, rnd );
		return ( u, v ) => { const x = u * g, y = v * g, i = Math.floor( x ), j = Math.floor( y ), a = sm( 0, 1, x - i ), b = sm( 0, 1, y - j ), at = ( p, q ) => V[ ( q % g ) * g + p % g ]; return lerp( lerp( at( i, j ), at( i + 1, j ), a ), lerp( at( i, j + 1 ), at( i + 1, j + 1 ), a ), b ); };

	};
	const cob = stones( 14, 0.5, 0.5 ), flag = stones( 6, 0.62, 0.5 ), pebble = stones( 34, 0.9, 0 );
	const N = [ noise( 4 ), noise( 9 ), noise( 21 ), noise( 64 ) ];
	for ( let j = 0; j < n; j ++ ) for ( let i = 0; i < n; i ++ ) {

		const u = i / n, v = j / n, o = ( j * n + i ) * 4, f = N[ 0 ]( u, v ) * 0.4 + N[ 1 ]( u, v ) * 0.3 + N[ 2 ]( u, v ) * 0.2 + N[ 3 ]( u, v ) * 0.1;
		const [ c, ct ] = cob( u, v ), [ g, gt ] = flag( u, v ), [ p, pt ] = pebble( u, v );
		out[ o ] = 255 * sm( 0.05, 0.3, c ) * ( 0.62 + 0.38 * ct );
		out[ o + 1 ] = 255 * sm( 0.02, 0.09, g ) * ( 0.66 + 0.24 * gt + 0.2 * ( f - 0.5 ) );
		// (dirt: soft patches, a pebble here and there)
		out[ o + 2 ] = 255 * Math.min( 1, 0.2 + 0.6 * f + ( pt > 0.86 ? 0.3 * sm( 0.1, 0.4, p ) : 0 ) );
		out[ o + 3 ] = 255;

	}
	return out;

}

export function streetTexture( n = 512 ) {

	const t = new THREE.DataTexture( streetPattern( n ), n, n, THREE.RGBAFormat, THREE.UnsignedByteType );
	t.wrapS = t.wrapT = THREE.RepeatWrapping;
	t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
	t.generateMipmaps = true;
	t.anisotropy = 8;
	t.needsUpdate = true;
	return t;

}
