// Northern lights over the snow country (terrain-gen.js coldSite: the north). Curtains
// hung at a real place, LOW … HIGH m up over it: overhead there, low over that horizon from the green country, out of
// sight from the desert side. Each pixel's ray crosses the curtains' layers from the bottom up: green, then teal, violet.
//
//   placeAurora( T.coldSite(), half )      where (world.js, once a world)
//   setAurora( strength )                  each frame: 0 … 1 (aurora-night.js)
//   auroraLight( from, dir, steps )        a TSL node: the light seen from `from` (m) along `dir` (unit)

import * as THREE from 'three/webgpu';
import { Fn, If, Loop, abs, dot, exp, float, fract, max, mix, mx_noise_float, screenCoordinate, smoothstep, uniform, vec2, vec3 } from 'three/tsl';

const LOW = 1000, HIGH = 2100, LOOP = 7200; // m, m, s

const uK = uniform( 0 ), uT = uniform( 0 ), uTo = uniform( new THREE.Vector2( 0, - 1 ) ), uHalf = uniform( 4096 );

export function placeAurora( site, half ) { uTo.value.set( site.ux, site.uz ); uHalf.value = half; }

export function setAurora( k ) {

	// (by the wall clock: every machine draws the same curtains; faded out and in where it starts over)
	const t = Date.now() / 1000 % LOOP;
	uT.value = t;
	uK.value = k * Math.min( 1, t / 15, ( LOOP - t ) / 15 );

}

export const auroraLight = ( from, dir, steps = 30 ) => Fn( () => {

	const sum = vec3( 0 ).toVar();
	If( uK.greaterThan( 0.002 ).and( dir.y.greaterThan( 0.03 ) ), () => {

		const along = dir.xz.div( max( dir.y, 0.03 ) ), low = from.xz.add( along.mul( float( LOW ).sub( from.y ) ) );
		const jit = fract( fract( dot( screenCoordinate.xy, vec2( 0.06711056, 0.00583715 ) ) ).mul( 52.9829189 ) );
		Loop( { start: 0, end: steps }, ( { i } ) => {

			const t = float( i ).add( jit ).div( steps ), p = low.add( along.mul( t.mul( HIGH - LOW ) ) );
			const v = p.div( uHalf ), s = dot( v, uTo ), side = v.x.mul( uTo.y ).sub( v.y.mul( uTo.x ) );
			const over = smoothstep( 0.4, 0.72, s ).mul( smoothstep( 2, 1.2, s ) ).mul( smoothstep( 1.5, 0.8, abs( side ) ) );
			// a curtain: where a slow noise crosses zero, long across the way north, folded, drifting
			const a = side.mul( uHalf ), b = s.mul( uHalf );
			const n = mx_noise_float( vec3( a.div( 1500 ).add( uT.mul( 0.004 ) ), b.div( 620 ), uT.mul( 0.012 ) ) ).add( mx_noise_float( vec3( p.div( 330 ), uT.mul( 0.03 ) ) ).mul( 0.16 ) );
			const sheet = exp( abs( n ).mul( - 13 ) );
			// its rays, running along it
			const rays = mx_noise_float( vec3( a.div( 75 ).add( uT.mul( 0.22 ) ), b.div( 260 ), uT.mul( 0.09 ) ) ).mul( 0.75 ).add( 0.6 );
			const up = smoothstep( 0, 0.12, t ).mul( exp( t.mul( - 2.6 ) ) );
			const c = mix( mix( vec3( 0.12, 1, 0.42 ), vec3( 0.1, 0.75, 0.85 ), smoothstep( 0.1, 0.45, t ) ), vec3( 0.75, 0.25, 1 ), smoothstep( 0.35, 0.85, t ) );
			sum.addAssign( c.mul( sheet.mul( max( rays, 0.08 ) ).mul( up ).mul( over ) ) );

		} );
		sum.mulAssign( uK.mul( 4.2 / steps ).mul( smoothstep( 0.04, 0.16, dir.y ) ) );
		sum.assign( sum.div( sum.mul( 0.6 ).add( 1 ) ) ); // (never burnt out)

	} );
	return sum;

} )();
