// The cel look's post-processing pieces, shared by the game (game.js) and the title's campfire scene (title-stage.js):
// the ink outlines, from the scene's depth and view normals, and the final grade.
//
//   outlineEdge( { depthTex, normalTex, uv, px, near, far } ) → { edge, z, nc }   (TSL, inside an Fn)
//   finalGrade( rgb, exposure, golden )                         → the colour on screen
//   cloudLayer( { dir, camPos, sunDir, sunCol } )                → the sky's painted clouds, by day (TSL)
//
// The scene pass writes view normals to a second target (mrt `normal`); a normal's w = 1 means "no outline here"
// (grass, leaf cards, flowers, the fire).

import { texture, vec2, vec3, float, max, mix, dot, pow, normalize, smoothstep, perspectiveDepthToViewZ, saturation, neutralToneMapping } from 'three/tsl';
import { cloudField, CLOUD_ALT, CLOUD_EDGE, cloudsOn } from './world.js';

/**
 * outlines: a pixel nearer than a neighbour by > 6 % of its depth (silhouette) or with a normal turning > ~40°
 * (crease). edge: 0 … 1; z: the pixel's view depth (m); nc: its normal texel (w: 1 = no line)
 */
export function outlineEdge( { depthTex, normalTex, uv, px, near, far } ) {

	const d = texture( depthTex, uv ).level( 0 ).x;
	const z = perspectiveDepthToViewZ( d, near, far ).negate();
	const nc = texture( normalTex, uv ).level( 0 );
	const edge = float( 0 ).toVar();
	for ( const [ ox, oy ] of [ [ 1, 0 ], [ - 1, 0 ], [ 0, 1 ], [ 0, - 1 ] ] ) {

		const o = uv.add( px.mul( vec2( ox, oy ) ) );
		const dn = texture( depthTex, o ).level( 0 ).x;
		const zn = perspectiveDepthToViewZ( dn, near, far ).negate();
		const nn = texture( normalTex, o ).level( 0 );
		const sil = smoothstep( 0.04, 0.09, zn.sub( z ).div( z ) );
		const crease = smoothstep( 0.82, 0.6, dot( nc.xyz, nn.xyz ) ).mul( float( 1 ).sub( nn.w ) );
		edge.assign( max( edge, max( sil, crease ) ) );

	}
	return { edge, z, nc, d };

}

/** an outline drawn into a colour: dark ink, `line` 0 … 1 */
export const ink = ( c, line ) => mix( c, c.mul( 0.28 ).add( vec3( 0.01, 0.012, 0.02 ) ), line.mul( 0.85 ) );

/** tone mapping (neutral) at an exposure, a little more saturation, and golden hour's warm grade (golden 0 … 1) */
export function finalGrade( rgb, exposure, golden ) {

	const graded = saturation( neutralToneMapping( rgb, exposure ), 1.12 );
	return mix( graded, graded.mul( vec3( 1.08, 0.99, 0.84 ) ).add( vec3( 0.025, 0.008, 0 ) ), golden.mul( 0.8 ) );

}

/**
 * the clouds (world.js cloudField: drifting with windTime, as many as cloudCover says) where the view ray `dir` meets
 * their layer. Painted: a crisp edge, two toon tones — lit, or shaded where the cloud is thicker toward the sun (the
 * field sampled 160 m that way) — and a bright rim against the sun, warm at sunset.
 * → { cc: their colour by day, rim: 0 … 1 at their edge, alpha: how much cloud, ct: how far (m) }; the caller adds
 * night, storms and haze
 */
export function cloudLayer( { dir, camPos, sunDir, sunCol } ) {

	const ct = float( CLOUD_ALT ).sub( camPos.y ).div( max( dir.y, 0.004 ) );
	const hit = camPos.xz.add( dir.xz.mul( ct ) );
	const detail = smoothstep( 14000, 5000, ct );
	const cn = cloudField( hit, detail );
	const toSun = normalize( sunDir.xz.add( vec2( 1e-4, 0 ) ) );
	const thick = smoothstep( 0.3, 0.36, cloudField( hit.add( toSun.mul( 160 ) ), detail ) );
	const alpha = smoothstep( CLOUD_EDGE[ 0 ], CLOUD_EDGE[ 1 ], cn ).mul( smoothstep( 0.0, 0.06, dir.y ) ).mul( cloudsOn );
	const sunset = float( 1 ).sub( smoothstep( 0.05, 0.4, sunDir.y ) );
	const lit = mix( vec3( 1.0, 0.99, 0.97 ), sunCol.mul( vec3( 1.05, 0.95, 0.9 ) ), sunset.mul( 0.7 ) );
	const shade = mix( vec3( 0.66, 0.73, 0.86 ), vec3( 0.62, 0.5, 0.58 ), sunset.mul( 0.8 ) );
	const rim = smoothstep( CLOUD_EDGE[ 0 ], CLOUD_EDGE[ 0 ] + 0.025, cn ).mul( smoothstep( CLOUD_EDGE[ 1 ] + 0.04, CLOUD_EDGE[ 0 ] + 0.025, cn ) );
	const cc = mix( lit, shade, thick.mul( 0.85 ) ).add( sunCol.mul( rim.mul( pow( max( dot( dir, sunDir ), 0 ), 6 ) ).mul( 0.9 ) ) );
	return { cc, rim, alpha, ct };

}
