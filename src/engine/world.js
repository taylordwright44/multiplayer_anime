// The world: an 8 km procedural landscape (terrain-gen.js) for three's meshlet pipeline. Meadows, forests,
// lakes, mountain ranges with snow, mesa country; an outer ring of coarse terrain out to 24.6 km as the far view.
// Everything is closed, front-side meshes; trees and rocks are InstancedMeshes (per-instance culling and levels of
// detail); the grass (stylized blades coloured by the ground under them) is a ring of chunks around the player.
//
// Loading: the heightfield, ground colours and biome weights are computed in workers (one per core), then the
// terrain tiles and their meshlets (gen-worker.js, meshlet-adopt.js).
//
// returns { scene, sun, time (wind), heightAt( x, z ), deckAt( x, z ) (a bridge's deck, else −∞), obstacles, nodes, spawn, half, size, update( position ), counts, … }

import * as THREE from 'three/webgpu';
import { MeshToonNodeMaterial } from 'three/webgpu';
import { If, fract, clamp, mod, normalGeometry, cameraViewMatrix, normalize, mx_noise_vec3, mx_worley_noise_float, mx_worley_noise_vec2, reflect, min, varying, mrt, dFdx, dFdy, log2, vec4, Fn, texture, screenUV, length, distance, mx_noise_float, cameraPosition, diffuseColor, uv, positionWorld, uniform, positionLocal, positionGeometry, normalView, normalWorld, positionViewDirection, vec2, vec3, float, sin, cos, smoothstep, mix, max, dot, pow, color, select, abs, inverseSqrt, exp } from 'three/tsl';
import { createNoise3, fbm, mulberry32 } from './lib/noise.js';
import { broadleafTree, coniferTree } from './trees.js';
import { loadPack, needleMask, pineTree } from './pack.js';
import { createRockGeometry } from './lib/rock.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { WORLD, HALF, OUTER, OHALF, OCELL, ON, TILE, SEA, SNOW, setWorldSize, DEFAULT_WORLD } from './terrain-gen.js';
import { adoptClusters, setClusters } from './meshlet-adopt.js';
import { createTerrainStream } from './terrain-stream.js';
import { createForest } from './forest.js';
import { createIce } from './ice.js';
import { placeAurora, auroraLight } from './aurora.js';
import { createScatter, createPacked } from './scatter.js';
import { createGridCache, GT } from './grid.js';
import { createTerrain } from './terrain-gen.js';
import { streetTexture, STREETS, STREET_M } from './streets.js';
import { rankCards, cardFade } from './card-lod.js';
import { createMeshlets, ready as meshletsReady } from 'three/addons/utils/MeshletGeometryUtils.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { BASE as here, DECODERS } from './paths.js';

export { HALF, SEA };

// ------------------------------------------------------------------ toon materials

// two light bands with a soft step (the cel look); the shadow band stays fairly bright: the cool sky fill does the rest
function toonGradient() {

	const n = 16, data = new Uint8Array( n * 4 );
	for ( let i = 0; i < n; i ++ ) {

		const t = i / ( n - 1 ); // dotNL × 0.5 + 0.5
		const v = t < 0.47 ? 0.32 : t < 0.53 ? 0.32 + ( t - 0.47 ) / 0.06 * 0.68 : 1.0;
		data.set( [ v * 255, v * 255, v * 255, 255 ], i * 4 );

	}

	const tex = new THREE.DataTexture( data, n, 1 );
	tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter;
	tex.needsUpdate = true;
	return tex;

}

export const GRADIENT = toonGradient();

/** the sun direction (world, toward the sun) for the rim light; set by main.js */
export const sunDirUniform = uniform( new THREE.Vector3( 0.4, 0.6, 0.3 ) );
export const sunColorUniform = uniform( new THREE.Color( 1, 0.92, 0.78 ) );

// terrain shadow over the inner world: the shadow map covers 70 m around the player (and 200 m toward the sun), so a
// slope behind a ridge, or a valley once the sun is behind a range, would stay sunlit. Per texel (8 m): march the
// heightfield toward the light (out over the outer ring), the steepest rise above the ray → a soft shade. Every
// material multiplies its received shadow by it (receivedShadowNode), the rim light too. Outside the inner world: 1.
// Recomputed each time the light has moved ~0.25° (about once a second at the normal time speed), into the older of
// two maps: shading cross-fades from the one before to the newest over the time until the next (uTerrainMix: the
// second map's weight), so the hills' shadows creep rather than jump.
const COVER_N = 1024, COVER_M = 0.5; // (the covered ground's window: texels a side, m a texel)
let TSN = 1024; // (at the default world's 8 km: 8 m texels; createWorld scales it with the world's size)
const terrainShadowRTs = [ 0, 1 ].map( () => new THREE.RenderTarget( TSN, TSN, { type: THREE.HalfFloatType, depthBuffer: false } ) );
const uTerrainMix = uniform( 0 );
const terrainSun = () => {

	const p = positionWorld.xz, uv = p.add( HALF ).div( WORLD );
	const inside = max( abs( p.x ), abs( p.y ) ).lessThan( HALF );
	const s = mix( texture( terrainShadowRTs[ 0 ].texture, uv ).level( 0 ).r, texture( terrainShadowRTs[ 1 ].texture, uv ).level( 0 ).r, uTerrainMix );
	return select( inside, s, float( 1 ) );

};
// clouds: one flat layer CLOUD_ALT up, drifting with the wind high up (24 m/s); how much of the sky they cover is
// cloudCover (0 clear … 0.5 broken … 1 overcast; main.js changes it over time: the weather). cloudField(xz) is the layer's density there
// (noise); main.js paints the sky's clouds from it (where the view ray meets the layer), and every surface that
// receives shadows looks up the same field where its ray TO THE LIGHT meets the layer — so each shadow lies under
// its cloud. (The cloud shadows began as the scrolling cloud texture of the stylized-grass demo,
// github.com/James-Smyth/three-grass-demo.)
export const windTime = uniform( 0 ); // seconds (the wind, the clouds)
// how hard the wind blows in the grass (0 still … 1 a storm), and the phase of its gusts: advanced by the game, faster
// as the wind rises (a phase, not time × speed: a change of speed doesn't jump the blades)
export const windStrength = uniform( 0.15 );
export const windPhase = uniform( 0 );
export const cloudsOn = uniform( 1 ); // 0: a clear sky
export const cloudShadows = uniform( 1 ); // 0: the clouds cast no shade on the land (the title's clearing)
export const cloudCover = uniform( 0.5 );
export const leafLight = uniform( 2.2 );
/** the sky's colours, zenith and horizon (main.js sets them as it paints the sky): what the water reflects */
export const skyZenithUniform = uniform( new THREE.Color( 0x3f86d6 ) );
export const skyHorizonUniform = uniform( new THREE.Color( 0xcfe6f2 ) ); // light through the leaves (0: none)
export const CLOUD_ALT = 1400; // m
export const CLOUD_EDGE = [ 0.16, 0.22 ]; // field values: from open sky to the painted edge of a cloud
export const cloudField = ( xz, detail = float( 1 ) ) => {

	const p = xz.add( vec2( windTime.mul( 22 ), windTime.mul( 9 ) ) );
	return mx_noise_float( vec3( p.div( 1500 ), 0.3 ) ).add( mx_noise_float( vec3( p.div( 520 ), 1.7 ) ).mul( 0.5 ) )
		.add( mx_noise_float( vec3( p.div( 170 ), 4.1 ) ).mul( detail.mul( 0.16 ) ) ).sub( float( 0.6 ).sub( cloudCover.mul( 1.04 ) ) );

};

const cloudShade = () => {

	const L = sunDirUniform, h = max( float( CLOUD_ALT ).sub( positionWorld.y ), 0 );
	const n = cloudField( positionWorld.xz.add( L.xz.mul( h.div( max( L.y, 0.08 ) ) ) ), float( 0.6 ) );
	return float( 1 ).sub( smoothstep( CLOUD_EDGE[ 0 ] - 0.04, CLOUD_EDGE[ 1 ] + 0.06, n ).mul( cloudsOn.mul( cloudShadows ).mul( 0.6 ) ) );

};

export const terrainShadowNode = ( s ) => s.mul( terrainSun() ).mul( cloudShade() );
/** the terrain's shadow maps set to `v` all over (1: no hill shades anything) — a scene with no world (the title's) */
export function clearTerrainShadow( renderer, v = 1 ) {

	const was = renderer.getRenderTarget(), col = renderer.getClearColor( new THREE.Color() ), a = renderer.getClearAlpha();
	renderer.setClearColor( new THREE.Color( v, v, v ), 1 );
	for ( const rt of terrainShadowRTs ) { renderer.setRenderTarget( rt ); renderer.clear(); }
	renderer.setRenderTarget( was );
	renderer.setClearColor( col, a );

}

// how frosted a ground colour is (0 … 1): as near white as blue comes to red and green
const frostOf = ( c ) => smoothstep( 0.42, 0.88, c.b.div( max( max( c.r, c.g ), 0.01 ) ) );
// the stylized-grass demo's field texture: a mottle of yellow-green highlights and dark blue-green spots ~0.5–3 m
// across, made procedural over a base colour (and the demo shader's contrast ×1.2 and lift)
export const fieldColor = ( base, p = positionWorld.xz ) => {

	const m1 = mx_noise_float( vec3( p.mul( 0.55 ), 0.5 ) ), m2 = mx_noise_float( vec3( p.mul( 0.17 ), 2.5 ) );
	const hoar = float( 1 ).sub( frostOf( base ) ); // (frosted: the mottle fades out)
	let c = base.mul( hoar.mul( 0.2 ).add( 1 ) ).add( 0.025 );
	c = mix( c, c.mul( vec3( 1.18, 1.14, 0.55 ) ).add( vec3( 0.05, 0.05, 0 ) ), smoothstep( 0.05, 0.45, m1.add( m2.mul( 0.6 ) ) ).mul( 0.8 ).mul( hoar ) );
	return mix( c, c.mul( vec3( 0.5, 0.72, 0.78 ) ), smoothstep( - 0.15, - 0.5, m1.mul( 0.5 ).add( m2 ) ).mul( 0.75 ).mul( hoar ) );

};

// the grass's wind (and the flowers'): how far a blade at p (world xz) leans, gusts travelling across the field;
// SWAY the way it leans. (windStrength 0.15, a breeze: as it always was; a storm: blades flattened further and whipping)
export const grassSway = ( p ) => {

	const phase = windPhase.sub( p.x.mul( 0.3 ) ).sub( p.y.mul( 0.12 ) ), k = windStrength.sub( 0.15 ).max( 0 );
	return sin( phase ).mul( k.mul( 0.2 ).add( 0.2 ) ).add( sin( phase.mul( 2.3 ).add( positionGeometry.x.mul( 9 ) ) ).mul( k.mul( 0.12 ).add( 0.05 ) ) ).add( k.mul( 0.3 ).add( 0.1 ) );

};
export const SWAY = vec2( 0.93, 0.37 );

// rim light: a bright edge on surfaces seen at a grazing angle, stronger on the sunlit side (the painted-edge look)
const rim = ( strength ) => {

	const nv = max( dot( normalView, positionViewDirection ), 0 );
	const edge = pow( float( 1 ).sub( nv ), 3 );
	const lit = smoothstep( - 0.2, 0.6, dot( normalWorld, sunDirUniform ) );
	return sunColorUniform.mul( edge.mul( lit ).mul( strength ).mul( terrainSun() ) );

};

export function toon( { colorNode = null, col = 0xffffff, rimStrength = 0.35 } = {} ) {

	const m = new MeshToonNodeMaterial( { color: col, gradientMap: GRADIENT } );
	if ( colorNode ) m.colorNode = colorNode;
	m.emissiveNode = rim( rimStrength );
	return m;

}

// ------------------------------------------------------------------ geometry helpers

function blob( radius, detail, noise, seed, rough = 0.18 ) {

	return createRockGeometry( radius, detail, ( x, y, z ) => rough * fbm( noise, x * 1.6 + seed, y * 1.6, z * 1.6 - seed, { octaves: 3 } ) + 0.06 * y );

}

const tidy = ( g ) => { g.deleteAttribute( 'uv' ); if ( ! g.index ) g.setIndex( [ ...Array( g.attributes.position.count ).keys() ] ); return g; };

// cacti, 6 kinds (textured): saguaros (2 arms, 1 arm and tall, 3 arms, young with none), a barrel and a prickly
// pear. Ribbed: each column's radius swells on its ribs (the texture's ridges line up: u = ribs around, v keeps the
// texels square, so 2 areoles a rib-width climb each ridge). Pads: flattened spheres, uv flat across them
function ribbed( g, ribs, r, depth = 0.09 ) {

	const p = g.attributes.position, uvA = g.attributes.uv, w = 2 * Math.PI * r / ribs;
	for ( let i = 0; i < p.count; i ++ ) {

		const u = uvA.getX( i ) * ribs, f = 1 + depth * Math.cos( 2 * Math.PI * ( u - 0.5 ) ) - depth / 2;
		p.setXYZ( i, p.getX( i ) * f, p.getY( i ), p.getZ( i ) * f );
		uvA.setXY( i, u, p.getY( i ) / w );

	}

	g.computeVertexNormals();
	return g;

}

function cactusKinds() {

	const RIBS = 12;
	const col = ( r, l, x, y, z, rz = 0, ry = 0 ) => {

		const g = ribbed( new THREE.CapsuleGeometry( r, l, 4, RIBS * 2 ), RIBS, r );
		g.rotateZ( rz ); g.translate( x, y, 0 ); g.rotateY( ry ); g.translate( 0, 0, z );
		return g;

	};
	// an arm: out from the column at height y, toward angle ry, then up
	const arm = ( out, y, ry, reach, up, r = 0.2 ) => { out.push( col( r, reach, 0.18 + reach / 2, y, 0, Math.PI / 2, ry ), col( r, up, 0.18 + reach + r * 0.6, y + up / 2 + r * 0.4, 0, 0, ry ) ); };
	const saguaro = ( h, arms ) => {

		const parts = [ col( 0.32, h, 0, h / 2 + 0.3, 0 ) ];
		for ( const [ y, ry, reach, up ] of arms ) arm( parts, y, ry, reach, up );
		return mergeGeometries( parts );

	};

	const barrel = ribbed( new THREE.SphereGeometry( 0.55, 32, 12 ), 16, 0.55, 0.08 );
	barrel.scale( 1, 0.85, 1 ); barrel.translate( 0, 0.35, 0 );

	const pad = ( x, y, z, rz, ry, s = 1 ) => {

		const g = new THREE.SphereGeometry( 0.34 * s, 14, 10 );
		g.scale( 1, 1.25, 0.24 );
		const p = g.attributes.position, uvA = g.attributes.uv;
		for ( let i = 0; i < p.count; i ++ ) uvA.setXY( i, p.getX( i ) / 0.3, p.getY( i ) / 0.3 );
		g.translate( 0, 0.4 * s, 0 ); g.rotateZ( rz ); g.rotateY( ry ); g.translate( x, y, z );
		return g;

	};
	const pear = mergeGeometries( [ pad( 0, 0, 0, 0, 0 ), pad( 0.18, 0.72, 0, - 0.5, 0.3, 0.85 ), pad( - 0.2, 0.7, 0.03, 0.55, - 0.4, 0.8 ), pad( 0.05, 0.85, 0.05, 0.1, 1.4, 0.75 ), pad( 0.36, 1.3, 0, - 0.35, 0.5, 0.6 ) ] );

	return [
		{ g: saguaro( 3.2, [ [ 1.7, 0, 0.55, 1.0 ], [ 2.3, Math.PI, 0.45, 0.8 ] ] ) },
		{ g: saguaro( 4.2, [ [ 2.4, 2.0, 0.5, 1.3 ] ] ) },
		{ g: saguaro( 3.6, [ [ 1.6, 0.4, 0.6, 1.1 ], [ 2.2, 2.6, 0.45, 0.9 ], [ 2.8, 4.4, 0.4, 0.6 ] ] ) },
		{ g: saguaro( 1.5, [] ) },
		{ g: barrel },
		{ g: pear, pad: true }
	];

}

// a cactus: a column and two arms (capsules)
function cactusGeometry() {

	const parts = [];
	const cap = ( r, l, x, y, z, rz = 0 ) => { const g = new THREE.CapsuleGeometry( r, l, 3, 8 ); g.rotateZ( rz ); g.translate( x, y, z ); return tidy( g ); };
	parts.push( cap( 0.32, 3.2, 0, 1.9, 0 ) );
	parts.push( cap( 0.2, 0.7, 0.55, 1.7, 0, Math.PI / 2 ), cap( 0.2, 1.0, 0.95, 2.3, 0 ) );
	parts.push( cap( 0.18, 0.5, - 0.5, 2.3, 0, Math.PI / 2 ), cap( 0.18, 0.8, - 0.8, 2.75, 0 ) );
	return mergeGeometries( parts );

}

// the pack's trees and bushes: leaf cards (pack.js gives them soft normals). Cel tricks over the toon bands:
// - the leaves cut out of the mask; the cut keeps its coverage down the mip chain (far crowns don't thin out)
// - the painted crown: darker low, lighter on top, a slow mottle across it
// - hue-shifted light: the side turned from the sun cool blue-green, the sunlit side warm yellow-green
// - light through the leaves at the edges, toward the sun (as the other crowns)
// - no outline around every card (the outline pass skips normal.w = 1); the wood keeps its outlines
// - a sway, more up high, and a flutter
export const cardShadow = new WeakMap(); // (not in userData: that's serialized)
export const cardMaterial = ( mask, height, { light = 1, flutterAmp = 0.03, rimStrength = 0.3, cards = false, snow = false } = {} ) => {

	// (the slow terms per vertex: cards overlap many deep, so per pixel the noises and the cloud and hill
	// shadows cost several ms)
	const leafNoise = varying( mx_noise_float( positionWorld.mul( 0.9 ) ) );
	const shadowed = varying( terrainSun().mul( cloudShade() ) );
	const a = texture( mask, uv() ).a;
	const lod = max( log2( max( length( dFdx( uv().mul( 512 ) ) ), length( dFdy( uv().mul( 512 ) ) ) ) ), 0 );
	const shade = mix( float( 0.66 ), float( 1.12 ), smoothstep( height * 0.3, height, positionGeometry.y ) );
	const sunSide = smoothstep( - 0.35, 0.45, dot( normalWorld, sunDirUniform ) );
	// (snow: lying on the boughs that face up, more toward the top)
	const under = snow ? mix( color( 0x3d6f56 ), color( 0xf4f8fc ), smoothstep( 0.1, 0.55, normalWorld.y.add( leafNoise.mul( 0.35 ) ).add( smoothstep( 0, height, positionGeometry.y ).mul( 0.25 ) ) ) ) : color( 0xffffff );
	const col = under.mul( shade ).mul( leafNoise.mul( 0.14 ).add( 1 ) ).mul( mix( vec3( 0.8, 0.95, 1.1 ), vec3( 1.07, 1.03, 0.88 ), sunSide ) );
	// cards: levels of whole cards (card-lod.js): this card fades out before the level that drops it; the kept cards'
	// cut widens as fewer are kept (coverage ~ count × size)
	const fade = cardFade( cards );
	const m = toon( { colorNode: vec4( col, a.mul( lod.mul( 0.35 ).add( 1 ) ).mul( pow( fade.keep, - 0.3 ) ).mul( fade.visible ) ), rimStrength } );
	m.alphaTest = 0.5;
	m.mrtNode = mrt( { normal: vec4( normalView, 1 ) } );
	cardShadow.set( m, shadowed ); // (the hills' and clouds' shadow on the cards: per vertex)
	const V = cameraPosition.sub( positionWorld ).normalize();
	const back = pow( max( dot( V.negate(), sunDirUniform ), 0 ), 2.5 );
	const thin = pow( float( 1 ).sub( abs( dot( normalWorld, V ) ) ), 1.6 ).mul( 0.9 ).add( 0.1 ).mul( smoothstep( - 0.3, 0.5, leafNoise ).mul( 0.6 ).add( 0.4 ) );
	m.emissiveNode = m.emissiveNode.add( diffuseColor.rgb.pow( vec3( 0.75 ) ).mul( vec3( 1.25, 1.3, 0.55 ) ).mul( sunColorUniform ).mul( back.mul( thin ).mul( leafLight ).mul( light ) ).mul( shadowed ) );
	const wp = positionLocal, hgt = smoothstep( 0, height, positionGeometry.y );
	const sway = sin( windTime.mul( 1.1 ).add( wp.x.mul( 0.21 ) ).add( wp.z.mul( 0.17 ) ) ).mul( hgt ).mul( 0.012 * height );
	const flutter = sin( windTime.mul( 2.6 ).add( wp.x.mul( 0.9 ) ).add( wp.y.mul( 1.7 ) ).add( wp.z.mul( 1.2 ) ) ).mul( flutterAmp );
	m.positionNode = wp.add( vec3( sway.add( flutter ), flutter.mul( 0.5 ), sway.mul( 0.6 ).sub( flutter.mul( 0.7 ) ) ) );
	return m;

};
export const paintedMaterial = ( map, rim = 0.2 ) => toon( { colorNode: texture( map, uv() ).rgb, rimStrength: rim } );

// a patch of grass blades (the stylized-grass demo's blade): per blade bottom-left, bottom-right, middle-right,
// middle-left, tip; three triangles, both windings (front faces only in the meshlet pipeline); normals up (the blades
// shade like the ground under them: the material says so, as the normal attribute holds the blade's root instead,
// (x, 1, z) at all five vertices — the distance thinning collapses a blade onto it. Not uv: the meshlet pipeline can
// bound (and so cull) a deformed position that reads only position and normal; any other attribute and it culls
// nothing). Origin at the patch centre, blades over size × size, heights 0.55–1 m
export function bladePatch( rand, size, blades, from = 0, to = blades ) {

	const W = 0.075, pos = [], nrm = [], idx = [];
	for ( let b = 0; b < blades; b ++ ) {

		const cx = ( rand() - 0.5 ) * size, cz = ( rand() - 0.5 ) * size, h = 0.55 + rand() * 0.45;
		const yaw = rand() * Math.PI * 2, bend = rand() * Math.PI * 2;
		const ux = Math.sin( yaw ), uz = - Math.cos( yaw ), tx = Math.sin( bend ) * 0.1, tz = - Math.cos( bend ) * 0.1;
		if ( b < from || b >= to ) continue;
		const o = pos.length / 3;
		pos.push( cx + ux * W / 2, 0, cz + uz * W / 2, cx - ux * W / 2, 0, cz - uz * W / 2 ); // bl, br
		pos.push( cx - ux * W / 4, h / 2, cz - uz * W / 4, cx + ux * W / 4, h / 2, cz + uz * W / 4 ); // tr, tl
		pos.push( cx + tx, h, cz + tz ); // tip
		for ( let k = 0; k < 5; k ++ ) nrm.push( cx, 1, cz );
		idx.push( o, o + 1, o + 2, o + 2, o + 4, o + 3, o + 3, o, o + 2 ); // (the demo's triangles)
		idx.push( o, o + 2, o + 1, o + 2, o + 3, o + 4, o + 3, o + 2, o ); // and their backs

	}

	const g = new THREE.BufferGeometry();
	g.setAttribute( 'position', new THREE.Float32BufferAttribute( pos, 3 ) );
	g.setAttribute( 'normal', new THREE.Float32BufferAttribute( nrm, 3 ) );
	g.setIndex( idx );
	g.computeBoundingSphere();
	return g;

}

// ------------------------------------------------------------------ generation workers

function workerPool( seed, count ) {

	const idle = [], queue = [], pending = new Map(), workers = [];
	let nextId = 0;
	const pump = () => {

		while ( idle.length && queue.length ) {

			const w = idle.pop(), job = queue.shift(), id = nextId ++;
			pending.set( id, { job, w } );
			w.postMessage( { ...job.msg, id }, job.transfer ?? [] );

		}

	};

	const ready = Promise.all( [ ...Array( count ) ].map( () => new Promise( ( res, rej ) => {

		const w = new Worker( new URL( './gen-worker.js', import.meta.url ), { type: 'module' } );
		workers.push( w );
		w.onerror = ( e ) => rej( new Error( 'generation worker: ' + ( e.message ?? e ) ) );
		w.onmessage = ( e ) => {

			if ( e.data.type === 'ready' ) { idle.push( w ); res(); pump(); return; }
			const p = pending.get( e.data.id );
			pending.delete( e.data.id );
			idle.push( p.w );
			p.job.res( e.data );
			pump();

		};

		w.postMessage( { type: 'init', seed, half: HALF } );

	} ) ) );

	return {
		ready,
		run: ( msg, transfer ) => new Promise( ( res ) => { queue.push( { msg, transfer, res } ); pump(); } ),
		close: () => workers.forEach( ( w ) => w.terminate() )
	};

}

// a grid's heights, colours (RGBA8, sRGB) and biome weights (dry, tree, grass, rocky), in bands of rows
async function computeGrid( pool, { x0, z0, spacing, cols }, progress ) {

	const h = new Float32Array( cols * cols ), rgba = new Uint8Array( cols * cols * 4 ), bio = new Uint8Array( cols * cols * 4 );
	const jobs = [];
	let done = 0;
	for ( let j0 = 0; j0 < cols; j0 += 24 ) {

		const j1 = Math.min( cols - 1, j0 + 23 );
		jobs.push( pool.run( { type: 'band', x0, z0, spacing, cols, j0, j1 } ).then( ( r ) => {

			h.set( r.h, j0 * cols ); rgba.set( r.rgba, j0 * cols * 4 ); bio.set( r.bio, j0 * cols * 4 );
			progress( ++ done / Math.ceil( cols / 24 ) );

		} ) );

	}

	await Promise.all( jobs );
	return { h, rgba, bio, cols, x0, z0, spacing };

}

// ------------------------------------------------------------------ the world

// textures (textures, KTX2: Basis-compressed, transcoded to the GPU's own format — BC on desktops). CC0
// photos from ambientCG, stylized for the cel look by textures/stylize.py: bark, rock and sand are
// grayscale detail maps (mean ½: × 2 is a multiplier around 1, so far away, where the mips average, they vanish);
// the leaf atlas is 4 leaf clumps with alpha
// (served from paths.js's BASE: the dev server's root, or a build's folder)

export async function loadTextures( renderer ) {

	const loader = new KTX2Loader().setTranscoderPath( DECODERS + 'basis/' ).detectSupport( renderer );
	const get = async ( name ) => {

		const t = await loader.loadAsync( here + 'textures/' + name + '.ktx2' );
		t.wrapS = t.wrapT = THREE.RepeatWrapping;
		t.anisotropy = 8;
		return t;

	};

	const names = [ 'bark', 'rock', 'sand', 'foliage', 'cactus', 'sg-leaf', 'sg-birchleaf', 'sg-bushleaf', 'sg-flowers', 'sg-bark', 'sg-birch', 'sg-lantern', 'sg-bridge',
		'build-boards', 'build-planks', 'build-shingles', 'build-stone', 'build-flags', 'build-slate' ]; // (build-*: the building pieces', build-view.js)
	const list = await Promise.all( names.map( get ) );
	loader.dispose();
	const t = Object.fromEntries( names.map( ( n, i ) => [ n.replace( /-(\w)/, ( _, c ) => c.toUpperCase() ), list[ i ] ] ) ); // sg-leaf → sgLeaf
	for ( const k of [ 'sgLeaf', 'sgBirchleaf', 'sgBushleaf', 'sgFlowers' ] ) t[ k ].wrapS = t[ k ].wrapT = THREE.ClampToEdgeWrapping;
	return t;

}

// a detail map as a multiplier around 1 (strength 0: none)
const detailMul = ( t, strength ) => mix( float( 1 ), t.r.mul( 2 ), strength );
const detailMulF = ( v, strength ) => mix( float( 1 ), v.mul( 2 ), strength );
// a detail map without a visible repeat: the map at its scale and again turned 53° at 2.4 × the size, mixed by a
// mask (low-frequency, from the caller); the mix re-stretched to the maps' contrast (two averaged maps are flatter)
const untiled = ( tex, uvn, w ) => {

	const r = vec2( uvn.x.mul( 0.6 ).sub( uvn.y.mul( 0.8 ) ), uvn.x.mul( 0.8 ).add( uvn.y.mul( 0.6 ) ) ).mul( 0.41 ).add( 0.37 );
	const v = mix( texture( tex, uvn ).r, texture( tex, r ).r, w );
	return v.sub( 0.5 ).mul( inverseSqrt( w.mul( w ).add( float( 1 ).sub( w ).pow( 2 ) ) ) ).add( 0.5 );

};
const triplanarUntiled = ( tex, p, n, scale, w ) => {

	const a = pow( abs( n ), vec3( 4 ) ), ws = a.div( a.x.add( a.y ).add( a.z ) );
	return untiled( tex, p.zy.mul( scale ), w ).mul( ws.x ).add( untiled( tex, p.xz.mul( scale ), w ).mul( ws.y ) ).add( untiled( tex, p.xy.mul( scale ), w ).mul( ws.z ) );

};
// projected from the three axes, blended by the normal (cliffs, boulders: no uv, no stretching)
const triplanar = ( tex, p, n, scale ) => {

	const w = pow( abs( n ), vec3( 4 ) ), ws = w.div( w.x.add( w.y ).add( w.z ) );
	return texture( tex, p.zy.mul( scale ) ).mul( ws.x ).add( texture( tex, p.xz.mul( scale ) ).mul( ws.y ) ).add( texture( tex, p.xy.mul( scale ) ).mul( ws.z ) );

};

export async function createWorld( { seed = 7, size = DEFAULT_WORLD, cell = 4, keepOut = [], pipeline = null, renderer = null, grassLevel = 'full', grassWind = true, grassThin = null, treeRing = 3, treeTile = 0, impostors = true, bushShadows = true, canopyGrass = 0.45, viewHeight = 1080, onProgress = () => {} } = {} ) {

	// (never waits more than 20 s: a transcoder that fails to start leaves the loader's promise pending — the world
	// then comes untextured)
	const texturesLoading = renderer ? Promise.race( [
		loadTextures( renderer ),
		new Promise( ( _, no ) => setTimeout( () => no( new Error( 'timed out' ) ), 20000 ) )
	] ).catch( ( e ) => { console.warn( 'forest: textures not loaded —', e.message ); return null; } ) : Promise.resolve( null );

	// the world's size, before anything is built from it (terrain-gen.js; its HALF, WORLD, … read live from here on);
	// the hills' shadow map as fine per metre as at the default size
	setWorldSize( size );
	TSN = Math.round( 1024 * WORLD / DEFAULT_WORLD );
	for ( const rt of terrainShadowRTs ) rt.setSize( TSN, TSN );
	const t0 = performance.now();
	const N = Math.round( WORLD / cell ), V = N + 1, OV = ON + 1;
	if ( N % TILE !== 0 ) throw new Error( `cell ${ cell }: ${ WORLD } / cell must be a multiple of ${ TILE }` );
	const pool = workerPool( seed, Math.max( 2, Math.min( 12, ( navigator.hardwareConcurrency || 4 ) - 1 ) ) );
	await pool.ready;
	const say = ( s, f ) => onProgress( s, f ); // (f: 0 … 1 of the whole world)

	// the walkable world's grid: in tiles, made when asked for and kept while near (grid.js; the workers make those
	// near the camera and the players ahead of time: prefetch) — not one grid of the whole world. Its whole is
	// scanned once, in bands, by the workers: what grows and stands there (scan.js), and a coarser grid of it every
	// MID m (the map, the far ground's colours, the hills' shadows)
	const T = createTerrain( seed, HALF );
	const G = createGridCache( T, { half: HALF, cell } );
	const MID = Math.max( 2 * cell, WORLD / 1024 ), MSTEP = MID / cell, MV = N / MSTEP + 1;
	const mid = { h: new Float32Array( MV * MV ), rgba: new Uint8Array( MV * MV * 4 ), bio: new Uint8Array( MV * MV * 4 ), cols: MV, x0: - HALF, z0: - HALF, spacing: MID };
	const BAND = 512, scanJobs = [];
	let scanned = 0;
	const nBands = Math.ceil( WORLD / BAND );
	for ( let b = 0; b < nBands; b ++ ) {

		const z0 = - HALF + b * BAND, z1 = b === nBands - 1 ? HALF + BAND : z0 + BAND;
		scanJobs.push( pool.run( { type: 'scan', seed, half: HALF, cell, keepOut, pack: { nb: 0, nbush: 0 }, z0, z1, mid: MID } ).then( ( r ) => {

			mid.h.set( r.mid.h, r.mid.j0 * MV ); mid.rgba.set( r.mid.rgba, r.mid.j0 * MV * 4 ); mid.bio.set( r.mid.bio, r.mid.j0 * MV * 4 );
			say( 'shaping the terrain', 0.4 * ++ scanned / nBands );
			return r;

		} ) );

	}
	const scan = await Promise.all( scanJobs );
	const coarse = await computeGrid( pool, { x0: - OHALF, z0: - OHALF, spacing: OCELL, cols: OV }, ( f ) => say( 'shaping the far lands', 0.4 + f * 0.15 ) );
	const tGrid = performance.now() - t0;
	// tiles from the workers into the cache, those within r m of ( x, z ) not here yet (each asked for once at a time)
	const asked = new Set();
	const prefetch = ( x, z, r ) => {

		const out = [];
		const t0i = Math.max( 0, Math.floor( ( x - r + HALF ) / ( GT * cell ) ) ), t1i = Math.min( G.TI - 1, Math.floor( ( x + r + HALF ) / ( GT * cell ) ) );
		const t0j = Math.max( 0, Math.floor( ( z - r + HALF ) / ( GT * cell ) ) ), t1j = Math.min( G.TI - 1, Math.floor( ( z + r + HALF ) / ( GT * cell ) ) );
		for ( let tj = t0j; tj <= t1j; tj ++ ) for ( let ti = t0i; ti <= t1i; ti ++ ) {

			const k = tj * G.TI + ti;
			if ( G.has( ti, tj ) || asked.has( k ) ) continue;
			asked.add( k );
			out.push( pool.run( { type: 'grid', half: HALF, cell, ti, tj } ).then( ( d ) => { asked.delete( k ); G.put( ti, tj, d ); } ) );

		}
		return Promise.all( out );

	};

	// ---- queries (CPU): heights as the tiles triangulate them (inner), bilinear (outer); biome weights, nearest
	const heightAt = ( x, z ) => {

		if ( Math.abs( x ) < HALF && Math.abs( z ) < HALF ) return G.heightAt( x, z );

		const fx = THREE.MathUtils.clamp( ( x + OHALF ) / OCELL, 0, ON - 1e-3 ), fz = THREE.MathUtils.clamp( ( z + OHALF ) / OCELL, 0, ON - 1e-3 );
		const i = Math.floor( fx ), j = Math.floor( fz ), u = fx - i, w = fz - j, H = coarse.h, k = j * OV + i;
		return ( H[ k ] * ( 1 - u ) + H[ k + 1 ] * u ) * ( 1 - w ) + ( H[ k + OV ] * ( 1 - u ) + H[ k + OV + 1 ] * u ) * w;

	};

	const bioAt = G.bioAt;
	// a rougher height anywhere, from the whole grids (the walkable world's every MID m, bilinear; the far lands'): for
	// what looks far across the land (game.js: is the sun behind the hills?) — no tiles made for it
	const farHeightAt = ( x, z ) => {

		if ( Math.abs( x ) >= HALF || Math.abs( z ) >= HALF ) return heightAt( x, z );
		const fx = Math.min( MV - 1 - 1e-6, ( x + HALF ) / MID ), fz = Math.min( MV - 1 - 1e-6, ( z + HALF ) / MID );
		const i = Math.floor( fx ), j = Math.floor( fz ), u = fx - i, w = fz - j, H = mid.h, k = j * MV + i;
		return ( H[ k ] * ( 1 - u ) + H[ k + 1 ] * u ) * ( 1 - w ) + ( H[ k + MV ] * ( 1 - u ) + H[ k + MV + 1 ] * u ) * w;

	};

	const kept = ( x, z, d ) => ! keepOut.some( ( [ x0, z0, x1, z1 ] ) => x > x0 - d && x < x1 + d && z > z0 - d && z < z1 + d );

	// ---- GPU textures: heights (terrain shadow, water depth), ground colours
	const dataTex = ( data, size, format, type, srgb ) => {

		const t = new THREE.DataTexture( data, size, size, format, type );
		t.minFilter = t.magFilter = THREE.LinearFilter; // (float32-filterable: requested by lib/device.js)
		if ( srgb ) t.colorSpace = THREE.SRGBColorSpace;
		t.needsUpdate = true;
		return t;

	};

	// the walkable world: the coarser whole grid (every MID m), and a window of the fine one (every cell m, NW cells a
	// side, ~4 km) round the camera, filled from the tiles and moved as the camera goes (moveNear); the ground's
	// colour fades from the window's to the coarser grid's over its last ~250 m
	const midH = dataTex( mid.h, MV, THREE.RedFormat, THREE.FloatType ), coarseH = dataTex( coarse.h, OV, THREE.RedFormat, THREE.FloatType );
	const midC = dataTex( mid.rgba, MV, THREE.RGBAFormat, THREE.UnsignedByteType, true ), coarseC = dataTex( coarse.rgba, OV, THREE.RGBAFormat, THREE.UnsignedByteType, true );
	const NW = Math.min( N, 1024 ), NV = NW + 1, WH = NW * cell / 2;
	const nearH = dataTex( new Float32Array( NV * NV ), NV, THREE.RedFormat, THREE.FloatType ), nearC = dataTex( new Uint8Array( NV * NV * 4 ), NV, THREE.RGBAFormat, THREE.UnsignedByteType, true );
	const uNear = uniform( new THREE.Vector2( - HALF, - HALF ) ); // (the window's first vertex, m)
	const near = { i0: - 1, j0: - 1 };
	// the window from vertex ( i0, j0 ): tile by tile, row by row
	const fillNear = ( i0, j0 ) => {

		const Hd = nearH.image.data, Cd = nearC.image.data, TV = G.TV;
		for ( let tj = Math.floor( j0 / GT ); tj * GT <= j0 + NW && tj < G.TI; tj ++ ) for ( let ti = Math.floor( i0 / GT ); ti * GT <= i0 + NW && ti < G.TI; ti ++ ) {

			const d = G.tile( ti, tj );
			const a = Math.max( 0, i0 - ti * GT ), b = Math.min( GT, i0 + NW - ti * GT ); // (the tile's columns in the window)
			if ( b < a ) continue;
			for ( let r = Math.max( 0, j0 - tj * GT ); r <= Math.min( GT, j0 + NW - tj * GT ); r ++ ) {

				const wo = ( tj * GT + r - j0 ) * NV + ti * GT + a - i0, to = r * TV + a, n = b - a + 1;
				Hd.set( d.h.subarray( to, to + n ), wo );
				Cd.set( d.rgba.subarray( to * 4, ( to + n ) * 4 ), wo * 4 );

			}

		}
		nearH.needsUpdate = nearC.needsUpdate = true;
		uNear.value.set( - HALF + i0 * cell, - HALF + j0 * cell );
		near.i0 = i0; near.j0 = j0;

	};
	// the window wanted round ( x, z ): on tile corners, inside the world
	const nearFor = ( x, z ) => {

		const at = ( v ) => Math.max( 0, Math.min( N - NW, Math.round( ( ( v + HALF ) / cell - NW / 2 ) / GT ) * GT ) );
		return [ at( x ), at( z ) ];

	};
	let nearMoving = false;
	const moveNear = ( x, z, force = false ) => {

		const [ i0, j0 ] = nearFor( x, z );
		if ( nearMoving || ( ! force && Math.abs( i0 - near.i0 ) < NW / 8 && Math.abs( j0 - near.j0 ) < NW / 8 ) ) return null;
		nearMoving = true;
		const c = [ - HALF + ( i0 + NW / 2 ) * cell, - HALF + ( j0 + NW / 2 ) * cell ];
		return prefetch( c[ 0 ], c[ 1 ], WH ).then( () => { fillNear( i0, j0 ); nearMoving = false; } );

	};
	// texel centres sit on the grid vertices
	const uvMid = ( p ) => p.add( HALF ).div( MID ).add( 0.5 ).div( MV ), uvCoarse = ( p ) => p.add( OHALF ).div( OCELL ).add( 0.5 ).div( OV );
	const uvNear = ( p ) => p.sub( uNear ).div( cell ).add( 0.5 ).div( NV );
	const nearW = ( p ) => { const d = max( abs( p.x.sub( uNear.x ).sub( WH ) ), abs( p.y.sub( uNear.y ).sub( WH ) ) ); return float( 1 ).sub( smoothstep( WH - 320, WH - 64, d ) ); };
	// the ground's colour (rgb) and detail weight (a: > ½ sand, < ½ rock) in the walkable world
	const groundAt = ( p ) => mix( texture( midC, uvMid( p ) ), texture( nearC, uvNear( p ) ), nearW( p ) );
	const hAt = ( p ) => select( max( abs( p.x ), abs( p.y ) ).lessThan( HALF - cell ),
		select( nearW( p ).greaterThan( 0.5 ), texture( nearH, uvNear( p ) ).level( 0 ).r, texture( midH, uvMid( p ) ).level( 0 ).r ), texture( coarseH, uvCoarse( p ) ).level( 0 ).r );

	const rand = mulberry32( seed );
	const scene = new THREE.Scene();
	const time = windTime;

	// ---- terrain tiles
	const snowNode = ( c ) => {

		const wob = sin( positionWorld.x.mul( 0.013 ) ).mul( cos( positionWorld.z.mul( 0.011 ) ) ).mul( 28 ).add( sin( positionWorld.x.mul( 0.071 ).add( positionWorld.z.mul( 0.05 ) ) ).mul( 7 ) );
		const snow = smoothstep( SNOW - 8, SNOW + 8, positionWorld.y.add( wob ) ).mul( smoothstep( 0.45, 0.7, normalWorld.y ) );
		return mix( c, color( 0xf2f6fa ), snow );

	};

	// the field colour on the ground too (where it is green): from afar, where the pipeline thins the blades away, the
	// ground shows the same paint
	const groundC = groundAt( positionWorld.xz ).rgb;
	const green = smoothstep( 0.0, 0.12, groundC.g.sub( max( groundC.r, groundC.b ) ) );
	const tex = await texturesLoading;
	// the asset pack's models (pack.js): without them (or without the textures) the procedural trees
	const pack = tex ? await Promise.race( [ loadPack( here ), new Promise( ( _, no ) => setTimeout( () => no( new Error( 'timed out' ) ), 20000 ) ) ] )
		.catch( ( e ) => { console.warn( 'forest: asset pack not loaded —', e.message ); return null; } ) : null;
	// detail textures on the ground: sand ripples (beaches, dry flats), rock from three sides (cliffs, mountain
	// ground), weighted by the colour map's alpha (> ½ sand, < ½ rock: terrain-gen.js biome)
	const surface = ( a ) => {

		if ( ! tex ) return float( 1 );
		const sandW = max( a.mul( 2 ).sub( 1 ), 0 ), rockW = max( float( 1 ).sub( a.mul( 2 ) ), 0 );
		// the mix of the two scales: patches ~150–400 m across (the rock map itself, 2 km a repeat), more of the big
		// scale with distance — far off the 14 m repeat would show most
		const dist = length( cameraPosition.sub( positionWorld ) );
		const w = max( smoothstep( 0.3, 0.7, texture( tex.rock, positionWorld.xz.div( 2000 ).add( 0.31 ) ).r ), smoothstep( 120, 600, dist ) ).mul( 0.85 );
		const sandD = detailMulF( untiled( tex.sand, positionWorld.xz.div( 12 ), w ), sandW.mul( 0.55 ) );
		const rockD = detailMulF( triplanarUntiled( tex.rock, positionWorld, normalWorld, 1 / 14, w ), rockW.mul( 1.0 ) );
		return sandD.mul( rockD );

	};

	// covered ground, a window round the eye (coverGrass, below): x where nothing grows, y a village's streets
	const uCoverAt = uniform( new THREE.Vector2( 1e7, 1e7 ) ); // (the window's corner, world x z)
	const coverData = new Uint8Array( COVER_N * COVER_N * 2 );
	const coverTex = new THREE.DataTexture( coverData, COVER_N, COVER_N, THREE.RGFormat, THREE.UnsignedByteType );
	coverTex.magFilter = coverTex.minFilter = THREE.LinearFilter;
	coverTex.needsUpdate = true;
	const coverUV = ( p ) => p.sub( uCoverAt ).div( COVER_N * COVER_M );
	const coveredAt = ( p ) => texture( coverTex, coverUV( p ) ).level( 0 ).r;
	// the streets: painted on the ground (streets.js: the stones or the dirt), their edges ragged; what they're made of
	// is the nearest village's. They fade out before the window's edge
	const street = { which: uniform( new THREE.Vector3( 1, 0, 0 ) ), low: uniform( new THREE.Color() ), high: uniform( new THREE.Color() ) };
	const streetTex = streetTexture();
	const paved = ( c ) => {

		const p = positionWorld.xz, t = texture( streetTex, p.div( STREET_M ) ).rgb, ragged = texture( streetTex, p.div( STREET_M * 2.7 ) ).b.sub( 0.5 ).mul( 0.5 );
		const on = smoothstep( 0.4, 0.6, texture( coverTex, coverUV( p ) ).level( 0 ).g.add( ragged ) ).mul( float( 1 ).sub( smoothstep( 170, 230, distance( p, cameraPosition.xz ) ) ) );
		// (big slow patches of wear, so the pattern doesn't show its repeat)
		const worn = texture( streetTex, p.div( STREET_M * 7.3 ) ).b.mul( 0.3 ).add( 0.85 );
		return mix( c, mix( street.low, street.high, dot( t, street.which ) ).mul( worn ), on );

	};
	const innerMat = toon( { colorNode: snowNode( paved( mix( groundC, fieldColor( groundC ).mul( 0.92 ), green ).mul( surface( groundAt( positionWorld.xz ).a ) ) ) ), rimStrength: 0.1 } );
	const outerMat = toon( { colorNode: snowNode( texture( coarseC, uvCoarse( positionWorld.xz ) ).rgb.mul( surface( texture( coarseC, uvCoarse( positionWorld.xz ) ).a ) ) ), rimStrength: 0.1 } );
	// the ground, streamed (terrain-stream.js: tiles at the detail their distance needs, built as the camera moves; the
	// workers work out the walkable world's heights themselves). First the grid's tiles and the window round the spawn
	const SPAWN = { x: 1.5, z: 14, yaw: 0 };
	await prefetch( SPAWN.x, SPAWN.z, 700 );
	await moveNear( SPAWN.x, SPAWN.z, true );
	const terrain = createTerrainStream( { scene, pool, fine: { spacing: cell, x0: - HALF, z0: - HALF, cols: V, half: HALF }, coarse, tile: TILE, half: HALF, ohalf: OHALF, innerMat, outerMat, pipeline, heightAt } );
	await terrain.ready( SPAWN.x, SPAWN.z, null, ( f ) => say( 'building the ground', 0.55 + 0.45 * f ) );
	const tTiles = performance.now() - t0 - tGrid;

	// ---- water (after Breath of the Wild's): one plane at the sea level, over everything.
	// - ripples: two scrolling noise layers tilt the normal (fading out with distance, where they'd only shimmer)
	// - colour by depth (the heightfield under it): clear turquoise → blue → deep blue; through the shallows the
	//   lakebed — the ground's colour map, read where the ripples bend the view — darkening with depth (red first)
	//   and lit by soft caustics. No transparency: no sorting, no second pass
	// - the sky reflected by Fresnel (main.js's zenith and horizon colours), crisp cel glints of the sun (a hard
	//   core and a soft halo), shaded by the hills and the clouds
	// - foam: a line at the edge, and broken bands washing in toward the shore
	const waterGeo = new THREE.PlaneGeometry( OUTER, OUTER, 48, 48 );
	waterGeo.rotateX( - Math.PI / 2 );
	tidy( waterGeo );
	const wxz = positionWorld.xz, wt = windTime;
	const depth = max( float( SEA ).sub( hAt( wxz ) ), 0 );
	// - ice over the cold country's small lakes (ice.js): the same plane, but still, drawn below
	const iceT0 = performance.now();
	const ice = createIce( { T, half: HALF, wet: farHeightAt } );
	console.log( `[ice] ${ ice.lakes.length } frozen lakes ${ ice.lakes.map( ( l ) => `${ ( l.area / 1e4 ).toFixed( 1 ) } ha at ${ l.x.toFixed( 0 ) } ${ l.z.toFixed( 0 ) }` ).join( ', ' ) } — ${ ( performance.now() - iceT0 ).toFixed( 0 ) } ms` );
	const iceTex = dataTex( ice.mask, ice.N, THREE.RedFormat, THREE.UnsignedByteType, false );
	const iced = smoothstep( 0.46, 0.54, texture( iceTex, wxz.add( HALF ).div( 2 * HALF ) ).r );
	const wDist = length( cameraPosition.sub( positionWorld ) );
	const still = mx_noise_vec3( vec3( wxz.mul( 0.16 ).add( vec2( wt.mul( 0.05 ), wt.mul( 0.03 ) ) ), wt.mul( 0.1 ) ) ).xy.mul( 0.6 )
		.add( mx_noise_vec3( vec3( wxz.mul( 0.5 ).sub( vec2( wt.mul( 0.08 ), wt.mul( - 0.05 ) ) ), wt.mul( 0.22 ).add( 3 ) ) ).xy.mul( 0.35 ) );
	// rivers flow (rivers.js's flow maps): ripples and flecks of foam carried downstream, and in a channel streaks
	// drawn out along it — faster and white over the rapids (round the rocks and the caves' mouths). Out in the sea
	// round a river's mouth the water's drawn into it (the north coast's) or spreads out of it (the south's). Each
	// pattern slides along the flow and fades between two copies half a cycle apart (so it never stretches out)
	const FLOW_N = Math.min( 2048, Math.max( 512, HALF / 4 ) ), flows = T.flowMap( FLOW_N );
	const flowTex = dataTex( flows.dir, FLOW_N, THREE.RGBAFormat, THREE.UnsignedByteType, false );
	const alongTex = new THREE.DataTexture( flows.along, FLOW_N, FLOW_N, THREE.RGFormat, THREE.FloatType );
	alongTex.minFilter = alongTex.magFilter = THREE.LinearFilter; alongTex.needsUpdate = true;
	const flowUV = wxz.add( HALF ).div( 2 * HALF / FLOW_N ).div( FLOW_N );
	const fl = texture( flowTex, flowUV ), al = texture( alongTex, flowUV );
	const fV = fl.rg.mul( 2 ).sub( 1 ), fK = min( length( fV ), 1 ), fDir = fV.div( max( fK, 0.001 ) );
	const inCh = fl.b, rap = fl.a;
	const FLOW_T = 2.5; // s a cycle
	const fSpeed = mix( 1.5, 3.4, rap ).mul( mix( 0.55, 1, inCh ) ); // m/s
	const fP0 = fract( wt.div( FLOW_T ) ), fP1 = fract( wt.div( FLOW_T ).add( 0.5 ) ), fMix = abs( fP0.sub( 0.5 ) ).mul( 2 ); // (1: copy 1's turn)
	const flowing = ( ph, o ) => {

		const q = wxz.sub( fDir.mul( fSpeed.mul( ph ).mul( FLOW_T ) ) ).add( o );
		return mx_noise_vec3( vec3( q.mul( 0.45 ), wt.mul( 0.15 ) ) ).xy.mul( 0.7 ).add( mx_noise_vec3( vec3( q.mul( 1.3 ), 5.5 ) ).xy.mul( 0.3 ) );

	};
	// (worked out only where there's flow, and near: off in the distance — past ~450 m — it fades out, and most of the
	// water, the open sea, has none)
	const FLOW_FAR = 450, fNear = float( 1 ).sub( smoothstep( FLOW_FAR - 150, FLOW_FAR, wDist ) ).mul( fK.greaterThan( 0.004 ).select( 1, 0 ) );
	const flowDetail = Fn( () => {

		const out = vec4( 0 ).toVar();
		If( fNear.greaterThan( 0 ), () => {

			const fRip = mix( flowing( fP0, vec2( 0 ) ), flowing( fP1, vec2( 17.3, 9.1 ) ), fMix );
			const fleck = ( ph, o ) => smoothstep( mix( 0.5, 0.15, rap ), mix( 0.75, 0.45, rap ), mx_noise_float( vec3( wxz.sub( fDir.mul( fSpeed.mul( ph ).mul( FLOW_T ) ) ).add( o ).mul( 0.9 ), wt.mul( 0.2 ) ) ) );
			const flecks = mix( fleck( fP0, vec2( 3.1, 0 ) ), fleck( fP1, vec2( 0, 7.7 ) ), fMix ).mul( fK ).mul( mix( 0.4, 0.9, rap ) );
			// (the streaks: long along the river, thin across it, drifting down it)
			const streak = ( ph, o ) => mx_noise_float( vec3( al.r.sub( fSpeed.mul( ph ).mul( FLOW_T ) ).mul( 0.07 ), al.g.mul( 0.55 ), o ) );
			const streakN = mix( streak( fP0, 0.0 ), streak( fP1, 7.3 ), fMix );
			const streaks = smoothstep( mix( 0.3, 0.12, rap ), mix( 0.52, 0.36, rap ), streakN ).mul( inCh ).mul( mix( 0.7, 1, rap ) );
			const sheen = smoothstep( - 0.1, 0.3, streakN ).mul( inCh ).mul( 0.45 ); // (lighter bands between them)
			out.assign( vec4( fRip, max( flecks, streaks ), sheen ).mul( fNear ) );

		} );
		return out;

	} )();
	const fRip = flowDetail.xy, flecks = flowDetail.z, sheen = flowDetail.w;
	const rip = mix( still, fRip.mul( mix( 1.4, 2.6, rap ) ), fK.mul( fNear ) );
	const ripAmt = mix( 0.32, 0.012, iced ).mul( float( 1 ).sub( smoothstep( 40, 450, wDist ) ) );
	const wN = normalize( vec3( rip.x.mul( ripAmt ), 1, rip.y.mul( ripAmt ) ) );
	const wV = normalize( cameraPosition.sub( positionWorld ) );
	const wR = reflect( wV.negate(), wN );
	const fres = min( float( 0.03 ).add( pow( float( 1 ).sub( max( dot( wN, wV ), 0 ) ), 5 ).mul( 0.97 ) ), 0.85 );
	// (and the northern lights in it: aurora.js, a few layers of them)
	placeAurora( T.coldSite(), HALF );
	const skyRef = mix( skyHorizonUniform, skyZenithUniform, pow( max( wR.y, 0 ), 0.5 ) ), lightsRef = auroraLight( positionWorld, wR, 10 );
	// the lakebed through the water
	const bp = wxz.add( wN.xz.mul( min( depth, 3 ).mul( 1.2 ) ) );
	const bedC = select( max( abs( bp.x ), abs( bp.y ) ).lessThan( HALF - cell ), groundAt( bp ).rgb, texture( coarseC, uvCoarse( bp ) ).rgb );
	const lit = terrainSun().mul( cloudShade() );
	const caustic = smoothstep( 0.42, 0.75, mx_worley_noise_float( vec3( bp.mul( 0.5 ), wt.mul( 0.4 ) ) ) ).mul( 0.55 ).mul( lit ).mul( float( 1 ).sub( smoothstep( 0.5, 3, depth ) ) );
	const bed = bedC.mul( caustic.add( 0.85 ) ).mul( vec3( - 0.65, - 0.2, - 0.12 ).mul( depth ).exp() );
	const body = mix( mix( color( 0x5fd8c6 ), color( 0x2a86b4 ), smoothstep( 0.6, 6, depth ) ), color( 0x1b4f86 ), smoothstep( 6, 30, depth ) );
	const clear = depth.mul( - 0.75 ).exp().mul( 0.9 );
	// foam
	const fNoise = mx_noise_vec3( vec3( wxz.mul( 0.7 ), wt.mul( 0.15 ) ) ).x;
	const bands = smoothstep( 0.72, 0.9, sin( depth.mul( 8 ).sub( wt.mul( 1.7 ) ).add( fNoise.mul( 3 ) ) ) ).mul( float( 1 ).sub( smoothstep( 0.25, 1.2, depth ) ) ).mul( smoothstep( - 0.2, 0.25, fNoise ) );
	const foam = max( max( float( 1 ).sub( smoothstep( 0.04, 0.14, depth ) ), bands.mul( 0.85 ) ), flecks ).mul( float( 1 ).sub( smoothstep( 200, 800, wDist ) ) ).mul( float( 1 ).sub( iced ) );
	// the ice: pale over the shallows, deep blue-green in the middle; white cracks in it — wide plates, finer ones
	// between, and a blurred set further down that slides under them as the eye moves — frozen bubbles, and snow blown
	// over it, thicker by the shore. rgb, a: how bare it is (what reflects)
	const iceLook = Fn( () => {

		const out = vec4( 0, 0, 0, 1 ).toVar();
		If( iced.greaterThan( 0 ), () => {

			const near = float( 1 ).sub( smoothstep( 60, 260, wDist ) );
			const bend = mx_noise_vec3( vec3( wxz.mul( 0.22 ), 3.3 ) ).xy.mul( 1.1 );
			const crack = ( p, w ) => { const f = mx_worley_noise_vec2( p ); return float( 1 ).sub( smoothstep( 0, w, f.y.sub( f.x ) ) ); };
			const under = wxz.sub( wV.xz.div( max( wV.y, 0.25 ) ).mul( 0.35 ) ); // (~35 cm down)
			// (jagged, not a tile's straight edges; a crack runs, thins and gives out: `run`)
			const jag = mx_noise_vec3( vec3( wxz.mul( 1.7 ), 8.1 ) ).xy.mul( 0.16 ).add( mx_noise_vec3( vec3( wxz.mul( 6 ), 1.9 ) ).xy.mul( 0.035 ) );
			const run = mx_noise_float( vec3( wxz.mul( 0.19 ), 4.4 ) ), hair = mx_noise_float( vec3( wxz.mul( 0.47 ), 6.6 ) );
			const plates = crack( wxz.add( bend.mul( 1.6 ) ).add( jag ).mul( 0.085 ), run.mul( 0.008 ).add( 0.0085 ) ).mul( smoothstep( - 0.32, 0.05, run ) );
			const fine = crack( wxz.add( bend ).add( jag.mul( 1.5 ) ).mul( 0.33 ), 0.014 ).mul( smoothstep( 0.02, 0.4, hair ) );
			const halo = crack( wxz.add( bend.mul( 1.6 ) ).add( jag ).mul( 0.085 ), 0.07 ).mul( smoothstep( - 0.2, 0.25, run ) );
			const low = crack( under.add( bend.mul( 1.4 ) ).mul( 0.16 ).add( 9.7 ), 0.09 ).mul( smoothstep( - 0.1, 0.35, hair ) );
			const bubbles = float( 1 ).sub( smoothstep( 0.05, 0.13, mx_worley_noise_float( under.mul( 2.2 ) ) ) ).mul( smoothstep( 0.1, 0.45, mx_noise_float( vec3( wxz.mul( 0.13 ), 7.7 ) ) ) );
			const cloudy = mx_noise_float( vec3( wxz.mul( 0.09 ), 1.1 ) ).mul( 0.5 ).add( 0.5 );
			const c = mix( color( 0xbfe9ee ), color( 0x3f95b5 ), smoothstep( 0.1, 3.2, depth ) ).toVar();
			c.assign( mix( c, color( 0xa5dbe6 ), cloudy.mul( 0.4 ) ) );
			c.assign( mix( c, color( 0xd4f3f6 ), max( max( low.mul( 0.3 ), halo.mul( 0.28 ) ), bubbles.mul( 0.5 ) ).mul( near ) ) );
			c.assign( mix( c, vec3( 1.15, 1.22, 1.26 ), max( plates.mul( 0.9 ), fine.mul( 0.55 ) ).mul( near ) ) );
			const drift = mx_noise_float( vec3( wxz.x.mul( 0.05 ).add( wxz.y.mul( 0.03 ) ), wxz.y.mul( 0.13 ).sub( wxz.x.mul( 0.05 ) ), 5.1 ) ).add( mx_noise_float( vec3( wxz.mul( 0.6 ), 2.2 ) ).mul( 0.25 ) ).add( mx_noise_float( vec3( wxz.mul( 3.1 ), 6.2 ) ).mul( 0.1 ) );
			const snow = max( smoothstep( 0.2, 0.36, drift ).mul( 0.88 ), float( 1 ).sub( smoothstep( 0.05, 0.5, depth.add( drift.mul( 0.3 ) ) ) ) );
			out.assign( vec4( mix( c, vec3( 1.12, 1.18, 1.24 ), snow ), float( 1 ).sub( snow ) ) );

		} );
		return out;

	} )();
	const mirror = mix( float( 1 ), iceLook.a.mul( 0.7 ), iced ); // (snow doesn't)
	const openWater = mix( mix( mix( body, bed, clear ), color( 0x9fe6dc ), sheen ).mul( float( 1 ).sub( fres ) ), color( 0xf2fbff ), foam );
	const waterM = toon( { colorNode: mix( openWater, iceLook.rgb.mul( float( 1 ).sub( fres.mul( mirror ) ) ), iced ), rimStrength: 0.0 } );
	const sd = max( dot( wR, sunDirUniform ), 0 );
	const glint = smoothstep( 0.9965, 0.998, sd ).mul( 2.2 ).add( pow( sd, 90 ).mul( 0.3 ) );
	// (the northern lights in the ice: more than a mirror's share, for the look)
	waterM.emissiveNode = skyRef.mul( fres ).add( lightsRef.mul( max( fres, iced.mul( 0.3 ) ) ) ).add( sunColorUniform.mul( glint ).mul( lit ) ).mul( float( 1 ).sub( foam ) ).mul( mirror );
	const water = new THREE.Mesh( waterGeo, waterM );
	water.position.y = SEA;
	water.receiveShadow = true;
	scene.add( water );

	// lights: warm sun (shadow map), cool sky fill (the shadow band reads blue-green)
	const sun = new THREE.DirectionalLight( 0xfff0d8, 3.2 );
	sun.castShadow = true;
	sun.shadow.mapSize.set( 4096, 4096 );
	const sc = sun.shadow.camera;
	sc.left = - 70; sc.right = 70; sc.top = 70; sc.bottom = - 70; sc.near = 1; sc.far = 400;
	sun.shadow.bias = - 0.0008;
	sun.shadow.normalBias = 0.12;
	sc.layers.enable( 1 ); // layer 1: shadow casters only (the cameras see layer 0)
	scene.add( sun, sun.target );
	scene.add( new THREE.HemisphereLight( 0xa8cff5, 0x58704a, 1.35 ) );

	// ---- trees, cacti, rocks: jittered grids over the inner world, thinned by the biome weights (scanned below, after
	// the bridges: nothing grows on them). The colliders of what's placed once (lanterns; the camp's, game.js) kept
	// here until the scatter's index takes them
	const statics = [];

	// ---- the pack's props: stone lanterns now and then in the meadows near the forests (sometimes a pair), and
	// bridges across the rivers now and then (rivers.js: where the banks either side are ground): a row of the
	// pack's arch, each ~10–13 m (an arcade, as old stone bridges), set ~2 m into the banks
	const q = new THREE.Quaternion(), qx = new THREE.Quaternion(), v = new THREE.Vector3(), up = new THREE.Vector3( 0, 1, 0 ), xAxis = new THREE.Vector3( 1, 0, 0 );
	const lanterns = [], bridges = [];
	// what can be walked on above the ground: the bridges' decks and their ramps, each a strip — its middle, the
	// horizontal direction along it, half its length, the height at the middle and the rise per metre along it, the
	// half-width (and inside the kerbs, and the kerbs' height)
	const decks = [];
	const deckAt = ( x, z, margin = 0 ) => {

		let best = - Infinity;
		for ( const d of decks ) {

			const ox = x - d.x, oz = z - d.z;
			if ( Math.abs( ox ) > d.reach + margin || Math.abs( oz ) > d.reach + margin ) continue;
			const s = ox * d.dx + oz * d.dz, w = Math.abs( oz * d.dx - ox * d.dz );
			if ( Math.abs( s ) > d.hl + margin || w > d.hw + margin ) continue;
			best = Math.max( best, d.y + d.k * Math.max( - d.hl, Math.min( d.hl, s ) ) + ( w > d.hwIn ? d.rim : 0 ) );

		}
		return best;

	};
	if ( pack ) {

		// (the lanterns: found by the scan's workers, scan.js; the bridges: across the rivers, rivers.js)
		for ( const r of scan ) for ( let k = 0; k < r.lanterns.length; k += 5 ) lanterns.push( { x: r.lanterns[ k ], y: r.lanterns[ k + 1 ], z: r.lanterns[ k + 2 ], s: r.lanterns[ k + 3 ], rot: r.lanterns[ k + 4 ] } );
		for ( const [ x, z, a, span, md, y ] of T.bridges ) {

			const best = { span, a, mid: md, y };
			if ( bridges.some( ( b ) => Math.hypot( b.x - x, b.z - z ) < 400 ) ) continue;
			const bx = x + Math.cos( best.a ) * best.mid, bz = z + Math.sin( best.a ) * best.mid;
			const total = best.span + 4, n = Math.max( 1, Math.round( total / ( pack.bridgeSpan * 1.25 ) ) ), len = total / n / pack.bridgeSpan, hs = 1.3;
			const dx = Math.cos( best.a ), dz = Math.sin( best.a ), rot = Math.PI / 2 - best.a, bd = pack.bridgeDeck;
			const yb = best.y - 2.2 * hs, D = yb + bd.y * hs, L = pack.bridgeSpan * len;
			const strip = { dx, dz, hw: bd.hw * hs, hwIn: bd.hwIn * hs, rim: bd.rim * hs };
			for ( let k = 0; k < n; k ++ ) {

				const o = ( k + 0.5 ) * total / n - total / 2;
				bridges.push( { x: bx + dx * o, y: yb, z: bz + dz * o, len, hs, rot, pitch: 0 } );

			}
			decks.push( { ...strip, x: bx, z: bz, hl: total / 2, y: D, k: 0 } );
			// a ramp down to the ground at each end (the deck stands ~2 m above the banks, for the arches): one more
			// arch, tilted (≤ 30°) from the deck's end to the ground a span on, its far end in the ground
			for ( const sg of [ 1, - 1 ] ) {

				const ex = bx + dx * sg * total / 2, ez = bz + dz * sg * total / 2;
				let th = 0;
				for ( let it = 0; it < 4; it ++ ) {

					const lh = L * Math.cos( th ), g = heightAt( ex + dx * sg * lh, ez + dz * sg * lh );
					th = Math.asin( Math.min( 0.5, Math.max( 0, D - g - 0.1 ) / L ) );

				}
				if ( th < 0.02 ) continue;
				const lh = L * Math.cos( th ), cx = ex + dx * sg * lh / 2, cz = ez + dz * sg * lh / 2, cy = D - L * Math.sin( th ) / 2;
				q.setFromAxisAngle( up, rot ).multiply( qx.setFromAxisAngle( xAxis, sg * th ) );
				v.set( bd.x * hs, bd.y * hs, bd.z * len ).applyQuaternion( q );
				bridges.push( { x: cx - v.x, y: cy - v.y, z: cz - v.z, len, hs, rot, pitch: sg * th } );
				decks.push( { ...strip, x: cx, z: cz, hl: lh / 2, y: cy, k: - sg * Math.tan( th ) } );

			}

		}

	}

	// what grows: each 7 m grid cell's own random numbers (cellRandom: the seed, the cell — so a chunk is the same
	// whichever machine makes it, in whatever order), found by the scan's workers (scan.js), packed (scatter.js). type: 0 broadleaf, 1 conifer, 2 bush,
	// 3 cactus; v: the variant (a bush's kind); fk: its kind in forest.js (255: none)
	const nb = pack ? pack.trees.length : 4, nbush = pack ? pack.bushes.length : 0;
	const smoothT = ( a, b, x ) => { const t = Math.min( 1, Math.max( 0, ( x - a ) / ( b - a ) ) ); return t * t * ( 3 - 2 * t ); };
	const fkOf = ( type, v ) => type === 0 ? v % nb : type === 1 ? nb + nbush + v % 2 : type === 2 && v < nbush ? nb + v : 255;
	const PL = createPacked( { type: Uint8Array, v: Uint8Array, fk: Uint8Array, x: Float32Array, y: Float32Array, z: Float32Array, s: Float32Array, rot: Float32Array, hue: Float32Array } );
	// (toward the cold country, and up by the snow line, more and more of the trees are pines, then all, then under snow;
	// no bushes in the snow. Only their kinds: where they stand, and their keys, stay)
	const snowPine = ( v ) => nb + nbush + ( pack ? 2 : 0 ) + v % 2;
	// (the scan's, scan.js: nothing on a bridge or its ramps; without the pack, no bushes)
	const onDeck = ( x, z ) => decks.length && deckAt( x, z, 1.5 ) !== - Infinity;
	for ( const r of scan ) {

		const a = r.plants;
		for ( let k = 0; k < a.length; k += 9 ) {

			const type = a[ k ], v = a[ k + 1 ], x = a[ k + 3 ], z = a[ k + 5 ];
			if ( ( type === 2 && ! pack ) || onDeck( x, z ) ) continue;
			const y = a[ k + 4 ], c = Math.max( T.cold( x, z ), 0.5 * smoothT( SNOW - 110, SNOW - 45, y ) ), u = ( v * 0.618 ) % 1, icy = c > 0.34 + 0.12 * u;
			const kind = type < 2 && c > 0.03 + 0.2 * u ? 1 : type, bare = type > 1 && c > 0.3; // (bare: nothing there)
			PL.push( kind, bare ? 255 : v, bare ? 255 : icy ? snowPine( v ) : fkOf( kind, v ), x, y, z, a[ k + 6 ], a[ k + 7 ], a[ k + 8 ] );

		}
		r.plants = null;

	}
	if ( decks.length ) { let n = 0; for ( const l of lanterns ) if ( ! onDeck( l.x, l.z ) ) lanterns[ n ++ ] = l; lanterns.length = n; }
	for ( const l of lanterns ) statics.push( [ l.x, l.z, 0.5 ] );
	const CH = 48; // m: the chunks (forest.js's ring: the same)
	const C0 = Math.floor( - HALF / CH ), CN = Math.floor( HALF / CH ) - C0 + 1;
	const chunkOf = ( x, z ) => Math.min( CN - 1, Math.max( 0, Math.floor( z / CH ) - C0 ) ) * CN + Math.min( CN - 1, Math.max( 0, Math.floor( x / CH ) - C0 ) );
	PL.sortBy( CN * CN, chunkOf );
	const typeCount = [ 0, 0, 0, 0 ];
	for ( let r = 0; r < PL.n; r ++ ) typeCount[ PL.type[ r ] ] ++;
	// (the map's specks: each tree's x, z, s — one object, reused)
	const treesOf = ( type ) => ( { * [ Symbol.iterator ]() { const t = { x: 0, z: 0, s: 1 }; for ( let r = 0; r < PL.n; r ++ ) if ( PL.type[ r ] === type ) { t.x = PL.x[ r ]; t.z = PL.z[ r ]; t.s = PL.s[ r ]; yield t; } } } );

	// trees: 4 broadleaf and 2 conifer shapes (trees.js), each a wood and a crown mesh, instanced
	const broadKinds = pack ? [] : [ 0, 1, 2, 3 ].map( ( k ) => broadleafTree( mulberry32( 100 + k * 7 ) ) );
	const coniferKinds = [ 0, 1 ].map( ( k ) => coniferTree( mulberry32( 77 + k * 5 ) ) );
	const barkM = tex ? toon( { colorNode: texture( tex.sgBark, uv().mul( vec2( 1, 2 ) ) ).rgb.mul( 0.9 ), rimStrength: 0.2 } ) : toon( { col: 0x6b4a32, rimStrength: 0.2 } );
	// foliage: toon over the instance's green; darker low in the crown and lighter on top (the painted crown), a
	// little noise, the foliage tile faintly from three sides (leaves, or needles); light THROUGH the leaves —
	// looking toward the sun, a crown's edges (where its normal turns from the eye) glow yellow-green, less under the
	// hills' or a cloud's shadow; a slow sway, more up high
	const leafNoise = mx_noise_float( positionWorld.mul( 0.9 ) );
	const crownMaterial = ( { low, high, needles = false } ) => {

		const shade = mix( float( needles ? 0.78 : 0.7 ), float( 1.1 ), smoothstep( low, high, positionGeometry.y ) );
		let colorNode = color( 0xffffff ).mul( shade ).mul( leafNoise.mul( 0.1 ).add( 1 ) );
		if ( tex ) colorNode = colorNode.mul( detailMulF( triplanar( tex.foliage, positionWorld, normalWorld, 1 / 3 )[ needles ? 'g' : 'r' ], 0.35 ) );
		const m = toon( { colorNode, rimStrength: needles ? 0.2 : 0.35 } );
		const V = cameraPosition.sub( positionWorld ).normalize();
		const back = pow( max( dot( V.negate(), sunDirUniform ), 0 ), 2.5 );
		const thin = pow( float( 1 ).sub( abs( dot( normalWorld, V ) ) ), 1.6 ).mul( 0.92 ).add( 0.08 ).mul( smoothstep( - 0.3, 0.5, leafNoise ).mul( 0.6 ).add( 0.4 ) );
		const through = diffuseColor.rgb.pow( vec3( 0.75 ) ).mul( vec3( 1.25, 1.3, 0.55 ) ).mul( sunColorUniform ).mul( back.mul( thin ).mul( leafLight ).mul( needles ? 0.45 : 0.8 ) ).mul( terrainSun() ).mul( cloudShade() );
		m.emissiveNode = m.emissiveNode.add( through );
		const wp = positionLocal, hgt = smoothstep( low, high + 3, positionGeometry.y );
		const sway = sin( time.mul( 1.1 ).add( wp.x.mul( 0.21 ) ).add( wp.z.mul( 0.17 ) ) ).mul( hgt ).mul( 0.07 );
		const flutter = sin( time.mul( 2.3 ).add( wp.x.mul( 0.8 ) ).add( wp.y.mul( 1.7 ) ).add( wp.z.mul( 1.1 ) ) ).mul( 0.012 );
		m.positionNode = wp.add( vec3( sway.add( flutter ), flutter.mul( 0.5 ), sway.mul( 0.6 ).sub( flutter.mul( 0.7 ) ) ) );
		return m;

	};

	const leafM = crownMaterial( { low: 4.5, high: 10 } );

	const paintedM = paintedMaterial; // (the pack's leaf cards: cardMaterial, above)
	const needleM = crownMaterial( { low: 1.5, high: 11, needles: true } );

	const cactusM = toon( { col: 0xffffff, rimStrength: 0.3 } );
	const m4 = new THREE.Matrix4(), sv = new THREE.Vector3();
	const leafColors = [ new THREE.Color( 0x5f9e38 ), new THREE.Color( 0x7fb53e ), new THREE.Color( 0x4c8a3a ), new THREE.Color( 0x93b847 ) ];
	const needleColors = [ new THREE.Color( 0x3b7d4e ), new THREE.Color( 0x4a8a50 ), new THREE.Color( 0x33704a ) ];
	const cactusColors = [ new THREE.Color( 0x5d9a3e ), new THREE.Color( 0x4f8a45 ), new THREE.Color( 0x6aa548 ) ];
	const pick = ( arr, t ) => arr[ Math.floor( t * arr.length ) % arr.length ];

	const instanced = ( geo, mat, list, place, colors = null, { cast = true, capacity = list.length, shadowOnly = false } = {} ) => {

		const mesh = new THREE.InstancedMesh( geo, mat, Math.max( 1, capacity ) );
		list.forEach( ( t, i ) => {

			place( t );
			mesh.setMatrixAt( i, m4 );
			if ( colors ) mesh.setColorAt( i, pick( colors, t.hue ).clone().offsetHSL( ( t.hue - 0.5 ) * 0.03, 0, ( t.hue - 0.5 ) * 0.08 ) );

		} );
		mesh.castShadow = cast; mesh.receiveShadow = true;
		mesh.matrixAutoUpdate = false; // (the instances are placed in the world's frame: the mesh itself never moves)
		if ( shadowOnly ) mesh.layers.set( 1 );
		if ( capacity === 0 ) mesh.count = 0; // (an empty list: no stray instance at the origin)
		mesh.computeBoundingSphere();
		scene.add( mesh );
		return mesh;

	};

	const forestKinds = []; // (the trees and bushes, for forest.js)
	// (the cacti: drawn everywhere, one instanced mesh a kind — these lists only while it's made)
	// what's spread over the whole world and never cut — cacti, boulders — in FAR_TILE tiles, each drawn only within
	// its distance (where it's still ~2 px tall) and casting shadows within ROCK_CAST: every instance drawn costs each
	// view of the meshlet pipeline (the main one, each shadow cascade) its share, and at 16 km there are ~80 000
	// boulders. tiledSets: { m, x0, z0, size, show, rock } (rock: hidden with the rocks — game.js's benchmark)
	const FAR_TILE = 2048, CACTUS_SHOW = 2000, BOULDER_SHOW = 4000, ROCK_CAST = 400;
	const tiledSets = [];
	const tiled = ( name, show, list, make, { size = FAR_TILE, rock = false, out = null } = {} ) => {

		const by = new Map();
		for ( const t of list ) {

			const k = Math.floor( t.x / size ) + ',' + Math.floor( t.z / size );
			let l = by.get( k );
			if ( ! l ) { by.set( k, l = [] ); l.index = by.size - 1; }
			if ( out ) out( t, l.index, l.length );
			l.push( t );

		}
		const meshes = [];
		for ( const [ k, l ] of by ) {

			const m = make( l );
			m.name = name;
			const [ tx, tz ] = k.split( ',' ).map( Number );
			tiledSets.push( { m, x0: tx * size, z0: tz * size, size, show, rock } );
			meshes.push( m );

		}
		return meshes;

	};
	const cactiOf = ( pick ) => { const out = []; for ( let r = 0; r < PL.n; r ++ ) if ( PL.type[ r ] === 3 && pick( PL.v[ r ] ) ) out.push( { x: PL.x[ r ], y: PL.y[ r ], z: PL.z[ r ], s: PL.s[ r ], rot: PL.rot[ r ], hue: PL.hue[ r ] } ); return out; };
	const at = ( t, dy, scale ) => { q.setFromAxisAngle( up, t.rot ); m4.compose( v.set( t.x, t.y + dy * t.s, t.z ), q, sv.setScalar( scale * t.s ) ); };
	if ( pack ) {

		const shadowM = new THREE.MeshBasicNodeMaterial(); // (drawn only into the shadow map)
		const woodM = { bark: paintedM( tex.sgBark ), birch: paintedM( tex.sgBirch ) };
		const maskOf = { leaf: tex.sgLeaf, birchleaf: tex.sgBirchleaf, bushleaf: tex.sgBushleaf };
		const birchColors = [ new THREE.Color( 0x8fbf4a ), new THREE.Color( 0x7cb045 ), new THREE.Color( 0xa3c552 ) ];
		// the broadleaf and bush crowns: levels of whole cards (card-lod.js) instead of meshoptimizer's, which prune
		// cards (leaves popped in and out with the distance); cardLod=0 in the URL: the old levels, to compare
		const cards = !! pipeline?.isMeshletDrawingPipeline && new URLSearchParams( location.search ).get( 'cardLod' ) !== '0';
		if ( cards ) { await meshletsReady; pack.trees.forEach( ( kind, k ) => rankCards( kind.leaves, 11 + k ) ); pack.bushes.forEach( ( kind, k ) => rankCards( kind.leaves, 31 + k ) ); }
		pack.trees.forEach( ( kind, k ) => forestKinds.push( {
			name: 'broadleaf',
			parts: [
				{ geo: kind.wood, mat: woodM[ kind.bark ] },
				{ geo: kind.leaves, mat: cardMaterial( maskOf[ kind.leaf ], kind.height, { cards } ), colors: kind.leaf === 'birchleaf' ? birchColors : leafColors, leaf: true, cutout: true, cast: false, cardLevels: cards },
				{ geo: kind.shadow, mat: shadowM, shadowOnly: true }
			]
		} ) );
		pack.bushes.forEach( ( kind, k ) => forestKinds.push( {
			name: 'bush', dy: - 0.1, impostor: false,
			parts: [
				...( kind.wood ? [ { geo: kind.wood, mat: woodM.bark, cast: bushShadows } ] : [] ),
				{ geo: kind.leaves, mat: cardMaterial( maskOf.bushleaf, kind.height, { light: 0.7, flutterAmp: 0.02, cards } ), colors: leafColors, leaf: true, cutout: true, cast: bushShadows, cardLevels: cards }
			]
		} ) );
		// pines: the pack has none — built its way (pack.js: a bark trunk, branch whorls of needle-sprig cards)
		const needles = needleMask( seed );
		const pineColors = [ new THREE.Color( 0x2c6a3c ), new THREE.Color( 0x37763f ), new THREE.Color( 0x285c3a ) ]; // (deeper than the solid crowns': lit cards read paler)
		const pines = [ 0, 1 ].map( ( k ) => pineTree( mulberry32( 77 + k * 5 ), 12 + k * 1.2 ) );
		// (no simplification for the needle cards, as the flowers: every card is a separate island, and the
		// simplifier's coarser levels prune whole cards — its level 2 dropped the crown's upper half, 1272 → 318
		// triangles, at ~165 m at 1080p: the tops of the pines came and went with the distance. 1272 triangles a pine;
		// pineLod=1 in the URL: the old levels, to compare)
		if ( pipeline?.isMeshletDrawingPipeline && new URLSearchParams( location.search ).get( 'pineLod' ) !== '1' ) for ( const kind of pines ) { const c = createMeshlets( kind.leaves ); c.lodCount = 1; setClusters( pipeline, kind.leaves, c ); }
		pines.forEach( ( kind, k, all ) => forestKinds.push( {
			name: 'conifer',
			parts: [
				{ geo: kind.wood, mat: woodM.bark },
				{ geo: kind.leaves, mat: cardMaterial( needles, kind.height, { light: 0.6, flutterAmp: 0.015, rimStrength: 0.08 } ), colors: pineColors, leaf: true, cutout: true, cast: false },
				{ geo: kind.shadow, mat: shadowM, shadowOnly: true }
			]
		} ) );
		// (and the same two under snow: white where they face up, green below)
		pines.forEach( ( kind ) => forestKinds.push( {
			name: 'conifer',
			parts: [
				{ geo: kind.wood, mat: woodM.bark },
				{ geo: kind.leaves, mat: cardMaterial( needles, kind.height, { light: 0.3, flutterAmp: 0.01, rimStrength: 0.08, snow: true } ), colors: [ new THREE.Color( 0xffffff ) ], leaf: true, cutout: true, cast: false },
				{ geo: kind.shadow, mat: shadowM, shadowOnly: true }
			]
		} ) );
		instanced( pack.lantern, paintedM( tex.sgLantern, 0.3 ), lanterns, ( t ) => at( t, - 0.05, 1 ) ).name = 'lantern';
		instanced( pack.bridge, paintedM( tex.sgBridge, 0.3 ), bridges, ( t ) => { q.setFromAxisAngle( up, t.rot ).multiply( qx.setFromAxisAngle( xAxis, t.pitch ) ); m4.compose( v.set( t.x, t.y, t.z ), q, sv.set( t.hs, t.hs, t.len ) ); } ).name = 'bridge';

	} else broadKinds.forEach( ( kind, k ) => forestKinds.push( {
		name: 'broadleaf',
		parts: [ { geo: kind.wood, mat: barkM }, { geo: kind.crown, mat: leafM, colors: leafColors, leaf: true } ]
	} ) );
	if ( ! pack ) coniferKinds.forEach( ( kind, k ) => forestKinds.push( {
		name: 'conifer', scale: 1.05,
		parts: [ { geo: kind.wood, mat: barkM }, { geo: kind.crown, mat: needleM, colors: needleColors, leaf: true } ]
	} ) );
	// near: the real trees in a ring around the player; far: impostors (forest.js)
	// (their trees: packed, PL — the near ones as objects, from the scatter's chunks)
	const forest = createForest( { renderer, pipeline, scene, kinds: forestKinds, half: HALF, chunk: CH, ring: treeRing, tile: treeTile, impostors, gradientMap: GRADIENT, rim,
		source: { P: PL, inChunk: ( k, c ) => scatter.chunk( c ).byKind.get( k ) ?? [], all: ( k ) => { const out = []; for ( let c = 0; c < CN * CN; c ++ ) if ( PL.start[ c + 1 ] > PL.start[ c ] ) out.push( ...( scatter.chunk( c ).byKind.get( k ) ?? [] ) ); return out; } } } );
	// the trees and bushes (wood, leaves, shadow stand-ins, the impostors): the menu's "trees" switch (performance tests)
	const treeMeshes = [ ...forest.meshes, ...forest.cards ];
	if ( tex ) {

		// skin: the rib (or pad) shading over a green that wanders from plant to plant, pale spines on the areoles;
		// a strong rim — the spines catching the light along the edges
		const cactusMat = ( pad ) => {

			const t = texture( tex.cactus, uv() );
			const tint = mix( color( pad ? 0x5f9440 : 0x4a8443 ), color( pad ? 0x86ad4c : 0x6aa548 ), smoothstep( - 0.4, 0.4, mx_noise_float( positionWorld.mul( 0.07 ) ) ) );
			const body = tint.mul( detailMulF( pad ? t.b : t.r, pad ? 1 : 0.9 ) );
			return toon( { colorNode: mix( body, color( 0xeee4c4 ), ( pad ? t.a : t.g ).mul( 0.9 ) ), rimStrength: 0.75 } );

		};
		const ribM = cactusMat( false ), padM = cactusMat( true );
		cactusKinds().forEach( ( kind, k, all ) => { tiled( 'cactus', CACTUS_SHOW, cactiOf( ( v ) => v % all.length === k ), ( list ) => instanced( kind.g, kind.pad ? padM : ribM, list, ( t ) => at( t, - 0.2, 1 ) ) ); } );

	} else tiled( 'cactus', CACTUS_SHOW, cactiOf( () => true ), ( list ) => instanced( cactusGeometry(), cactusM, list, ( t ) => at( t, - 0.2, 1 ), cactusColors ) );

	// ---- rocks and boulders: more in the mountains and the dry country
	// (packed as the plants, from the scan: each 16 m cell its own random numbers; tile, idx: its mesh — a 1 km
	// tile's, −1: the boulders' — and its place in it)
	const RK = createPacked( { x: Float32Array, y: Float32Array, z: Float32Array, s: Float32Array, rot: Float32Array, hue: Float32Array, tile: Int16Array, idx: Int32Array } );
	for ( const r of scan ) { const a = r.rocks; for ( let k = 0; k < a.length; k += 6 ) RK.push( a[ k ], a[ k + 1 ], a[ k + 2 ], a[ k + 3 ], a[ k + 4 ], a[ k + 5 ], - 1, 0 ); r.rocks = null; }
	RK.sortBy( CN * CN, chunkOf );
	const rockAt = ( r ) => ( { x: RK.x[ r ], y: RK.y[ r ], z: RK.z[ r ], s: RK.s[ r ], rot: RK.rot[ r ], hue: RK.hue[ r ] } );

	const rockG = blob( 1, 2, createNoise3( seed + 17 ), 3.3, 0.32 );
	const moss = smoothstep( 0.35, 0.75, normalWorld.y );
	const rockDetail = tex ? detailMul( triplanar( tex.rock, positionWorld, normalWorld, 1 / 1.8 ), 0.8 ) : float( 1 );
	// (in the cold country the ground's own colour is snow — the only ground that pale: snow on the rocks there, no moss)
	// (and it comes on with the grass's frost; pale enough, too: bare rock is as grey, but darker)
	const underC = groundAt( positionWorld.xz ).rgb, icyGround = frostOf( underC ).mul( smoothstep( 0.27, 0.6, underC.b ) );
	const rockM = toon( { colorNode: snowNode( mix( mix( color( 0x9a978c ), color( 0x7aa344 ), moss.mul( 0.8 ).mul( float( 1 ).sub( smoothstep( SNOW - 120, SNOW - 30, positionWorld.y ) ) ).mul( float( 1 ).sub( icyGround ) ) ).mul( rockDetail ), color( 0xf2f6fa ), icyGround.mul( smoothstep( 0.35, 0.65, normalWorld.y ) ) ) ), rimStrength: 0.25 } ); // (no moss up high; snow above the snow line)
	const placeRock = ( t ) => { q.setFromEuler( new THREE.Euler( t.hue, t.rot, t.hue * 0.7 ) ); m4.compose( v.set( t.x, t.y - 0.25 * t.s, t.z ), q, sv.set( t.s * 1.3, t.s * 0.8, t.s ) ); };
	// the boulders and outcrops (scenery: never smashed) in one mesh; the smaller rocks, which players smash, in one a
	// 1 km tile — the meshlet pipeline copies a mesh's every instance again when one changes (a rock smashed or grown
	// back): a tile's few hundred, not every rock in the world (~40 ms)
	const ROCK_TILE = 1024, SMASHABLE = 2.2, ROCK_SHOW = 1200;
	const boulders = [], smashable = [];
	for ( let r = 0; r < RK.n; r ++ ) ( RK.s[ r ] > SMASHABLE ? boulders : smashable ).push( r );
	tiled( 'boulders', BOULDER_SHOW, boulders.map( rockAt ), ( list ) => instanced( rockG, rockM, list, placeRock ), { rock: true } );
	const rockMeshes = tiled( 'rocks', ROCK_SHOW, smashable.map( ( r ) => Object.assign( rockAt( r ), { r } ) ), ( list ) => instanced( rockG, rockM, list, placeRock ),
		{ size: ROCK_TILE, rock: true, out: ( t, tile, idx ) => { RK.tile[ t.r ] = tile; RK.idx[ t.r ] = idx; } } );
	// the smaller rocks drawn only within ROCK_SHOW of the camera (by tile: under ~2 px past it), the boulders within
	// BOULDER_SHOW, the cacti within CACTUS_SHOW; all casting shadows within ROCK_CAST (the sun's shadow map reaches
	// 300 m). The colliders don't depend on this. rocksOn: the benchmark's switch (game.js: parts.rocks)
	let rocksOn = true, shownAt = { x: 1.5, z: 14 };
	const showRocks = ( pos ) => {

		shownAt = { x: pos.x, z: pos.z };
		for ( const { m, x0, z0, size, show, rock } of tiledSets ) {

			const d = Math.hypot( Math.max( x0 - pos.x, 0, pos.x - x0 - size ), Math.max( z0 - pos.z, 0, pos.z - z0 - size ) );
			m.visible = ( rocksOn || ! rock ) && d < show;
			const cast = d < ROCK_CAST;
			if ( m.castShadow !== cast ) m.castShadow = cast;

		}

	};
	const rockSwitch = { get visible() { return rocksOn; }, set visible( v ) { rocksOn = v; showRocks( shownAt ); } };
	showRocks( shownAt );
	// ---- cave mouths, where rivers run into the mountains and out of them on the far side (rivers.js: the water goes
	// on ~10 m into the mountain's face, in a slot, under a wall): an arch of rocks over the water, a roof of slabs over the slot, boulders either side, and dark
	// inside — the river gone into the mountain. Solid across, a few metres in
	const caves = T.caves;
	if ( caves.length || T.rocks.length ) {

		const cr = mulberry32( seed + 911 ), parts = [];
		const darkM = new THREE.MeshBasicNodeMaterial( { color: 0x07090a, side: THREE.DoubleSide } );
		for ( const c of caves ) {

			const nx = - c.dz, nz = c.dx, R = c.w + 6;
			const put = ( t, u, y, s ) => {

				const x = c.x + c.dx * t + nx * u, z = c.z + c.dz * t + nz * u;
				parts.push( { x, y, z, s, rot: cr() * Math.PI * 2, hue: cr() } );
				if ( y - s < heightAt( x, z ) + 2 ) statics.push( [ x, z, s * 0.8 ] ); // (the ones down at the ground: solid)

			};
			for ( let i = 0; i <= 8; i ++ ) { const a = i / 8 * Math.PI; put( 2 + cr() * 2, Math.cos( a ) * R, SEA - 1 + Math.sin( a ) * R * 0.85, 3.2 + cr() * 1.6 ); }
			for ( const t of [ 7, 12, 17 ] ) for ( const u of [ - 0.55, 0, 0.55 ] ) put( t, u * R, SEA + R * 0.85 + 1 + t * 0.25, 4.5 + cr() * 1.5 );
			for ( const sd of [ - 1, 1 ] ) for ( const t of [ - 3, 2, 7 ] ) { const u = sd * ( R + 2 + cr() * 3 ); put( t, u, heightAt( c.x + c.dx * t + nx * u, c.z + c.dz * t + nz * u ) + 1, 3 + cr() * 2.5 ); }
			// the dark inside: across the slot, a few metres in
			const portal = new THREE.Mesh( new THREE.PlaneGeometry( 2 * R - 3, R * 0.85 + 2 ), darkM );
			portal.position.set( c.x + c.dx * 5.5, SEA - 2 + ( R * 0.85 + 2 ) / 2, c.z + c.dz * 5.5 );
			portal.rotation.y = Math.atan2( c.dx, c.dz );
			portal.matrixAutoUpdate = false; portal.updateMatrix();
			portal.name = 'cave';
			scene.add( portal );
			// solid across the whole cut a couple of metres short of the arch: no one goes in under it (in there the walls
			// are steep and close — the camera would be in the rock)
			for ( let u = - R - 12; u <= R + 12; u += 2 ) statics.push( [ c.x - c.dx * 2.5 + nx * u, c.z - c.dz * 2.5 + nz * u, 1.6 ] );

		}
		// the rocks in the rivers (rivers.js: each on a mound of the riverbed, just out of the water), solid
		for ( const k of T.rocks ) { parts.push( { x: k.x, y: SEA + 0.35 - 0.25 * k.r, z: k.z, s: k.r, rot: cr() * Math.PI * 2, hue: cr() } ); statics.push( [ k.x, k.z, k.r * 0.9 ] ); }
		instanced( rockG, rockM, parts, placeRock ).name = 'caves';

	}
	// every rock collides as its own shape: the convex hull of its points as drawn (mover.js, physics.js make it when
	// it's near), round its middle — not an upright cylinder (a wall up to 5 m, nothing to jump over, and small rocks
	// had none). The entry's circle (x, z, r) is only for the coarse checks
	const rockPoints = ( () => {

		const p = rockG.attributes.position, seen = new Set(), out = [];
		for ( let i = 0; i < p.count; i ++ ) { const k = `${ p.getX( i ).toFixed( 4 ) },${ p.getY( i ).toFixed( 4 ) },${ p.getZ( i ).toFixed( 4 ) }`; if ( ! seen.has( k ) ) { seen.add( k ); out.push( p.getX( i ), p.getY( i ), p.getZ( i ) ); } }
		return out;

	} )();
	const hullOf = ( t ) => () => {

		if ( t.hull ) return t.hull;
		const m = new THREE.Matrix4().compose( new THREE.Vector3(), new THREE.Quaternion().setFromEuler( new THREE.Euler( t.hue, t.rot, t.hue * 0.7 ) ), new THREE.Vector3( t.s * 1.3, t.s * 0.8, t.s ) );
		const a = new Float32Array( rockPoints.length ), w = new THREE.Vector3();
		for ( let i = 0; i < rockPoints.length; i += 3 ) { w.set( rockPoints[ i ], rockPoints[ i + 1 ], rockPoints[ i + 2 ] ).applyMatrix4( m ); a[ i ] = w.x; a[ i + 1 ] = w.y; a[ i + 2 ] = w.z; }
		return ( t.hull = a );

	};

	// ---- grass: the stylized-grass look (github.com/James-Smyth/three-grass-demo, MIT, WebGL) for WebGPU and the
	// meshlet pipeline. As there: thin five-vertex blades (wide base, narrow middle, a tip bent off to one side), ~95 per
	// m², swaying from the middle up, and every blade coloured by the FIELD under its root — here the world's ground
	// colour map, so the grass is the terrain's own paint and the ring of grass has no edge; cloud shadows drift over it
	// (cloudShade). Differences: the pipeline draws front faces only (each blade carries both windings) and has no
	// vertex colours (the blade's height comes from its position); blades come in instanced 2 m patches sheared onto
	// the slope, in 24 m chunks around the player; lit like the ground (normals up) rather than unlit, so shadows,
	// time of day and night apply; dark roots, bright tips.
	const GCH = 24, GR = 3, GN = 2 * GR + 1, PATCH = 2, PPC = ( GCH / PATCH ) ** 2, FCAP = 48, BLADES = 380;
	// levels of detail by THINNING, not simplification: the patch's blades come in three interleaved sets, each its own
	// instanced mesh over its own ring of chunks — set 0 (95 blades) to 3 chunks out, set 1 (95) to 2, set 2 (190) to 1
	// — and every blade of a set grows from nothing as its ring comes in (no blade ever appears or vanishes whole).
	// The meshlet pipeline's own levels of detail are off for the grass (one level): meshoptimizer simplifies a patch
	// of thin blades by deleting blades, from 4 m out at a 1 px error — grass popping in in front of the player.
	// grassLevel: 'full' as above (~1.3 M blades in reach); 'low' (phones: ~0.47 M, 37 %) the two sparser sets one ring
	// nearer each — the grass ends at ~44 m, not ~68, and the densest set near the player is left out; 'off' none
	const SETS = {
		full: [ { from: 0, to: 95, ring: 3, fade: [ 52, 68 ] }, { from: 95, to: 190, ring: 2, fade: [ 30, 44 ] }, { from: 190, to: BLADES, ring: 1, fade: [ 12, 21 ] } ],
		low: [ { from: 0, to: 95, ring: 2, fade: [ 30, 44 ] }, { from: 95, to: 190, ring: 1, fade: [ 12, 21 ] } ],
		off: []
	}[ grassLevel ] ?? [];
	if ( pipeline?.isMeshletDrawingPipeline ) await meshletsReady;
	const fy = positionGeometry.y.clamp( 0, 1 ); // height up the blade (blades are 0.55–1 m)
	const bend = fy.mul( fy );
	// wind from the middle up (the demo's tip / centre split as a curve), gusts travelling across the field
	// (grassWind false: none — still grass and flowers, a lighter vertex shader: phones)
	// colour from the field under the blade's ROOT: the pixel's place less the wind's push (else the colour slides
	// along the blade as it sways — the field's 2 m mottle washing over the grass)
	const root = grassWind ? positionWorld.xz.sub( SWAY.mul( grassSway( positionWorld.xz ) ).mul( bend ) ) : positionWorld.xz;
	const rootC = groundAt( root ).rgb, frosted = frostOf( rootC ), field = fieldColor( rootC, root );
	// (frosted blades: less dark at the root, near the snow's own white)
	const grassColor = mix( field.mul( mix( 0.62, 0.86, frosted ) ), field.mul( mix( 1.18, 1.06, frosted ) ), pow( fy, 1.3 ) );
	// (the eye as a plain uniform: the pipeline also evaluates positionNode in its culling pass, which has no camera)
	const uEye = uniform( new THREE.Vector3() );
	const wp = positionLocal; // (an instanced mesh's positionLocal includes the instance transform: ~world here)
	// thinning with distance, per blade: a target density falling with the square of the distance past THIN m (the
	// ground's screen area per m² falls about so), taken from the sets in reach (their fades); each blade has a stable
	// random rank and shrinks away to a point once the share of its set's blades kept falls below it — collapsed, its
	// triangles have no area and the GPU drops them before rasterizing (no ~1 px slivers on the horizon: the costliest
	// triangles there are, 2 × 2 pixel quads shaded for a sliver, and binned per triangle on phones). The blades left
	// widen up to 2× far away, so the field still reads as grass (the ground under it is painted the same)
	const uThin = uniform( grassThin ?? ( grassLevel === 'low' ? 7 : 10 ) );
	const rootG = normalGeometry.xz; // (the blade's root, bladePatch)
	const rootW = wp.xz.sub( positionGeometry.xz.sub( rootG ) ); // (the instance shear leaves x and z as they are)
	const bladeDist = distance( rootW, uEye.xz );
	const growOf = ( set ) => smoothstep( set.fade[ 1 ], set.fade[ 0 ], bladeDist );
	const inReach = SETS.reduce( ( a, set ) => a.add( growOf( set ).mul( set.to - set.from ) ), float( 0 ) );
	const wanted = float( BLADES ).mul( min( 1, uThin.div( max( bladeDist, 0.01 ) ).pow( 2 ) ) );
	const keep = min( 1, wanted.div( max( inReach, 1 ) ) );
	const rank = fract( sin( dot( mod( rootW, 97 ), vec2( 12.9898, 78.233 ) ) ).mul( 43758.5453 ) );
	const widen = clamp( pow( float( BLADES ).div( max( wanted, 1 ) ), 0.25 ), 1, 2 );
	// clearings (clearGrass: the camp's fire, tent, wall): up to four circles (x, z, radius; 0: none) the blades
	// shrink away in, from 60 % of the radius out
	const grassClears = [ 0, 1, 2, 3 ].map( () => uniform( new THREE.Vector3() ) );
	// (and for a while, along a line — partGrass: a skill's crack in the ground, skillfx.js): two segments (x0 z0 x1 z1)
	// and their half-widths (0: none)
	const grassLines = [ 0, 1 ].map( () => ( { ab: uniform( new THREE.Vector4() ), r: uniform( 0 ) } ) );
	// (gusts — gust: a slam's shockwave, skillfx / game.js): up to three rings racing out over the grass, blowing the
	// blades flat away from their middle and letting them spring back; x z, age (s), strength (0: none), and reach (m)
	const gusts = [ 0, 1, 2 ].map( () => ( { c: uniform( new THREE.Vector4( 0, 0, 99, 0 ) ), r: uniform( 6 ), t0: - 1e9 } ) );
	let gustNext = 0;
	const gustPush = ( p ) => gusts.reduce( ( acc, G ) => {

		const v = p.sub( G.c.xy ), r = max( length( v ), 0.05 ), age = G.c.z;
		const front = min( age.mul( 16 ), G.r );
		const amp = G.c.w.mul( smoothstep( front.add( 0.6 ), front.sub( 1.4 ), r ) ).mul( float( 1 ).sub( smoothstep( G.r.mul( 0.75 ), G.r, r ) ) )
			.mul( exp( age.mul( - 2.4 ) ) ).mul( cos( age.mul( 11 ).sub( r.mul( 0.7 ) ) ).mul( 0.22 ).add( 0.78 ) ).mul( smoothstep( 0.05, 0.6, r ) );
		return acc.add( v.div( r ).mul( amp ) );

	}, vec2( 0 ) );
	const segDist = ( p, L ) => { const a = L.ab.xy, ba = L.ab.zw.sub( a ), pa = p.sub( a ); return length( pa.sub( ba.mul( clamp( dot( pa, ba ).div( max( dot( ba, ba ), 1e-4 ) ), 0, 1 ) ) ) ); };
	// covered ground (coverGrass: what's built — foundations — and the villages' streets): a mask, COVER_M a texel, over a
	// window kept around the eye (redrawn as it moves 32 m, or the cover changes); a blade rooted under it shrinks away
	const COVER_STEP = 32;
	let cover = [], coverAt = null;
	const drawCover = () => {

		coverData.fill( 0 );
		const ox = uCoverAt.value.x, oz = uCoverAt.value.y;
		for ( const c of cover ) {

			const cs = Math.cos( c.rot ), sn = Math.sin( c.rot ), hx = c.hx + 0.1, hz = c.hz + 0.1, R = Math.hypot( hx, hz ) + ( c.street ? 0.8 : 0 );
			// (texels inside the window's edge only: the edge stays clear, and the clamped lookup beyond it too)
			const i0 = Math.max( 1, Math.floor( ( c.x - R - ox ) / COVER_M ) ), i1 = Math.min( COVER_N - 2, Math.ceil( ( c.x + R - ox ) / COVER_M ) );
			const j0 = Math.max( 1, Math.floor( ( c.z - R - oz ) / COVER_M ) ), j1 = Math.min( COVER_N - 2, Math.ceil( ( c.z + R - oz ) / COVER_M ) );
			for ( let j = j0; j <= j1; j ++ ) for ( let i = i0; i <= i1; i ++ ) {

				const dx = ox + ( i + 0.5 ) * COVER_M - c.x, dz = oz + ( j + 0.5 ) * COVER_M - c.z;
				// (into the piece's frame: three's rotation.y)
				const lx = Math.abs( dx * cs - dz * sn ), lz = Math.abs( dx * sn + dz * cs ), o = ( j * COVER_N + i ) * 2;
				if ( lx <= hx && lz <= hz ) coverData[ o ] = 255;
				// (a street's edge soft: how far in or out of it, over 1.6 m)
				if ( c.street ) coverData[ o + 1 ] = Math.max( coverData[ o + 1 ], 255 * Math.min( 1, Math.max( 0, 0.5 + Math.min( hx - lx, hz - lz ) / 1.6 ) ) );

			}

		}
		coverTex.needsUpdate = true;

	};
	const moveCover = ( pos, force = false ) => {

		const cx = Math.round( pos.x / COVER_STEP ) * COVER_STEP, cz = Math.round( pos.z / COVER_STEP ) * COVER_STEP;
		if ( ! force && coverAt && coverAt[ 0 ] === cx && coverAt[ 1 ] === cz ) return;
		coverAt = [ cx, cz ];
		uCoverAt.value.set( cx - COVER_N * COVER_M / 2, cz - COVER_N * COVER_M / 2 );
		// (the streets' looks: the nearest village's — no two are in one window)
		let near = null, nd = Infinity;
		for ( const c of cover ) if ( c.street ) { const d = Math.hypot( c.x - cx, c.z - cz ); if ( d < nd ) { nd = d; near = c.street; } }
		const S = STREETS[ near ];
		if ( S ) { street.which.value.set( ...S.which ); street.low.value.set( S.low ); street.high.value.set( S.high ); }
		drawCover();

	};
	const cleared = grassClears.reduce( ( a, c ) => a.mul( smoothstep( c.z.mul( 0.6 ), c.z.add( 0.001 ), distance( rootW, c.xy ) ) ), float( 1 ) )
		.mul( float( 1 ).sub( smoothstep( 0.3, 0.7, coveredAt( rootW ) ) ) )
		.mul( grassLines.reduce( ( a, L ) => a.mul( smoothstep( L.r.mul( 0.5 ), L.r.add( 0.001 ), segDist( rootW, L ) ) ), float( 1 ) ) );
	const grassSets = SETS.map( ( set ) => {

		const geo = bladePatch( mulberry32( 5 ), PATCH, BLADES, set.from, set.to );
		if ( pipeline?.isMeshletDrawingPipeline ) {

			const c = createMeshlets( geo );
			c.lodCount = 1;
			setClusters( pipeline, geo, c ); // (PRIVATE API, meshlet-adopt.js)

		}

		const m = toon( { colorNode: grassColor, rimStrength: 0.15 } );
		m.normalNode = cameraViewMatrix.mul( vec4( 0, 1, 0, 0 ) ).xyz; // (up, in view space: see bladePatch)
		// k: the blade's size, 0 (gone: a point) … 1 — the set's fade at the ring's edge times the thinning
		const k = growOf( set ).mul( smoothstep( rank.mul( 0.8 ), rank.add( 0.001 ), keep ) ).mul( cleared );
		const d = ( grassWind ? SWAY.mul( grassSway( wp.xz ) ) : vec2( 0 ) ).add( gustPush( rootW ).mul( 1.25 ) ).mul( bend );
		const xz = rootW.add( positionGeometry.xz.sub( rootG ).mul( k.mul( widen ) ) ).add( d.mul( k ) );
		// (a blade pushed far over bows: its tip drops, so a gale doesn't stretch it)
		m.positionNode = vec3( xz.x, wp.y.sub( positionGeometry.y.mul( float( 1 ).sub( k ) ) ).sub( dot( d, d ).mul( 0.4 ).mul( k ) ), xz.y );
		const mesh = instanced( geo, m, [], null, null, { cast: false, capacity: GN * GN * PPC } );
		mesh.frustumCulled = false;
		return Object.assign( set, { mesh } );

	} );
	const patchCache = new Map(); // slot → the patch matrices of its chunk
	// flowers: the pack's 5 painted kinds (cut-out cards, normals up: lit like the ground), else small balls
	let flowerM = toon( { col: 0xffffff, rimStrength: 0.2 } );
	if ( pack ) {

		const t = texture( tex.sgFlowers, uv() );
		const lod = max( log2( max( length( dFdx( uv().mul( 512 ) ) ), length( dFdy( uv().mul( 512 ) ) ) ) ), 0 );
		flowerM = toon( { colorNode: vec4( t.rgb.mul( 1.1 ), t.a.mul( lod.mul( 0.3 ).add( 1 ) ) ), rimStrength: 0.15 } );
		flowerM.alphaTest = 0.5;
		flowerM.mrtNode = mrt( { normal: vec4( normalView, 1 ) } );
		// (under what's built: sunk out of sight, into the ground)
		const sink = vec3( 0, smoothstep( 0.3, 0.7, coveredAt( positionLocal.xz ) ).mul( - 1.5 ), 0 );
		if ( grassWind ) {

			const d = SWAY.mul( grassSway( positionLocal.xz ) ).mul( positionGeometry.y.mul( 0.9 ) );
			flowerM.positionNode = positionLocal.add( vec3( d.x, 0, d.y ) ).add( sink );

		} else flowerM.positionNode = positionLocal.add( sink );

	}

	// (no simplification for the flowers' few-dozen-triangle cards: the cluster levels broke the petals up, by the
	// distance — as the grass blades)
	const flowerSets = ( pack ? pack.flowers : [ mergeGeometries( [ tidy( new THREE.IcosahedronGeometry( 0.09, 1 ) ) ] ) ] )
		.map( ( g ) => {

			if ( pipeline?.isMeshletDrawingPipeline ) { const c = createMeshlets( g ); c.lodCount = 1; setClusters( pipeline, g, c ); }
			return g;

		} )
		.map( ( g ) => instanced( g, flowerM, [], null, null, { cast: false, capacity: GN * GN * FCAP } ) );
	const flowers = flowerSets[ 0 ], WHITE = 2; // (WHITE: the pack's white kind, pack.js)
	const flowerColors = [ new THREE.Color( 0xfff7e0 ), new THREE.Color( 0xffd84a ), new THREE.Color( 0xb48cff ), new THREE.Color( 0xff8fb0 ) ];
	const zero = new THREE.Matrix4().makeScale( 0, 0, 0 );
	for ( const fl of flowerSets ) for ( let i = 0; i < fl.count; i ++ ) { fl.setMatrixAt( i, zero ); if ( ! pack ) fl.setColorAt( i, flowerColors[ 0 ] ); }
	for ( const { mesh } of grassSets ) for ( let i = 0; i < mesh.count; i ++ ) mesh.setMatrixAt( i, zero );
	for ( const fl of flowerSets ) { fl.frustumCulled = false; fl.count = GN * GN * FCAP; }
	const slots = new Map(), free = [ ...Array( GN * GN ).keys() ];
	let lastChunk = null, tuftsShown = 0;
	const fillChunk = ( slot, cx, cz ) => {

		const r = mulberry32( ( cx * 73856093 ) ^ ( cz * 19349663 ) ^ seed );
		let k = 0, f = 0;
		const fk = flowerSets.map( () => 0 );
		const cache = new Float32Array( PPC * 16 );
		for ( let gz = 0; gz < GCH; gz += PATCH ) for ( let gx = 0; gx < GCH; gx += PATCH ) {

			const x = cx * GCH + gx + PATCH / 2, z = cz * GCH + gz + PATCH / 2;
			// (sparser under the trees: canopyGrass 0.45; phones 0.65 — little grass on the forest floor, where it's
			// mostly hidden behind trunks and leaves but still shaded)
			const g = bioAt( x, z, 2 ) * ( 1 - bioAt( x, z, 1 ) * canopyGrass );
			const y = heightAt( x, z );
			if ( g < 0.25 + r() * 0.2 || y < SEA + 0.3 || ! kept( x, z, 1 ) || Math.abs( x ) > HALF - 2 || Math.abs( z ) > HALF - 2 ) continue;
			// (the grass, frosted white by then — its colour's the ground's — sinks into the snow as it deepens: shorter and
			// shorter, till there's none)
			const chill = Math.max( T.cold( x, z ), 0.6 * smoothT( SNOW - 70, SNOW - 20, y ) ), deep = smoothT( 0.32, 0.74, chill ), bare = chill > 0.72;
			// shear onto the slope: blades stay upright, roots follow the ground; shorter where the grass is sparse
			const dx = ( heightAt( x + 0.5, z ) - heightAt( x - 0.5, z ) ), dz = ( heightAt( x, z + 0.5 ) - heightAt( x, z - 0.5 ) );
			const sy = ( 0.7 + 0.35 * Math.min( 1, g ) ) * ( 1 - 0.85 * deep );
			m4.set( 1, 0, 0, x, dx, sy, dz, y - 0.03, 0, 0, 1, z, 0, 0, 0, 1 );
			if ( ! bare ) m4.toArray( cache, 16 * k ++ );
			if ( f < FCAP && r() < ( 0.18 - 0.13 * deep ) * ( 1 - bioAt( x, z, 1 ) ) ) {

				// (white ones only in the snow, and more of them toward it)
				const white = chill > 0 && r() < chill / 0.28;

				const fx = x + ( r() - 0.5 ) * PATCH, fz = z + ( r() - 0.5 ) * PATCH;
				if ( pack ) {

					// a little clump of one kind, standing a bit over the grass
					const any = Math.floor( r() * flowerSets.length ), kind = white ? WHITE : any, s = 1.7 - 0.9 * deep + r() * 0.7;
					q.setFromAxisAngle( up, r() * Math.PI * 2 ); m4.compose( v.set( fx, heightAt( fx, fz ) - 0.03, fz ), q, sv.setScalar( s ) );
					flowerSets[ kind ].setMatrixAt( slot * FCAP + fk[ kind ] ++, m4 ); f ++;

				} else {

					const s = 0.45 + r() * 0.35;
					q.identity(); m4.compose( v.set( fx, heightAt( fx, fz ) + 0.55 + r() * 0.25, fz ), q, sv.setScalar( s ) );
					flowers.setMatrixAt( slot * FCAP + f, m4 );
					flowers.setColorAt( slot * FCAP + f ++, white ? flowerColors[ 0 ] : pick( flowerColors, r() ) );

				}

			}

		}

		for ( let i = k; i < PPC; i ++ ) zero.toArray( cache, 16 * i );
		patchCache.set( slot, cache );
		if ( pack ) flowerSets.forEach( ( fl, kind ) => { for ( let i = fk[ kind ]; i < FCAP; i ++ ) fl.setMatrixAt( slot * FCAP + i, zero ); } );
		else for ( let i = f; i < FCAP; i ++ ) flowers.setMatrixAt( slot * FCAP + i, zero );
		return k * BLADES;

	};

	const counts = new Map();
	const update = ( pos ) => {

		// (the gusts' ages; spent ones off)
		const now = performance.now();
		for ( const G of gusts ) { const age = ( now - G.t0 ) / 1000; G.c.value.z = Math.min( age, 99 ); if ( age > 2.5 ) G.c.value.w = 0; }

		uEye.value.copy( pos );
		let t = performance.now();
		const lap = ( name ) => { const n = performance.now(); updateMs[ name ] = ( updateMs[ name ] ?? 0 ) + n - t; t = n; };
		moveCover( pos ); lap( 'cover' );
		forest.update( pos, 68, viewHeight ); lap( 'trees' ); // (the trees' ring and impostors: every frame, it returns early)
		// (the ground's tiles and the rocks shown: when the camera has moved 4 m, or a quarter of a second on)
		if ( Math.abs( pos.x - terrainAt.x ) + Math.abs( pos.y - terrainAt.y ) + Math.abs( pos.z - terrainAt.z ) > 4 || now - terrainAt.t > 250 ) { terrain?.update( pos ); showRocks( pos ); scatter.sweep( pos.x, pos.z, treeRing + 3 ); prefetch( pos.x, pos.z, 700 ); moveNear( pos.x, pos.z ); terrainAt.x = pos.x; terrainAt.y = pos.y; terrainAt.z = pos.z; terrainAt.t = now; }
		lap( 'terrain' );
		const cx = Math.floor( pos.x / GCH ), cz = Math.floor( pos.z / GCH ), key = cx + ',' + cz;
		if ( key === lastChunk ) return;
		lastChunk = key;
		const want = new Set();
		for ( let dz = - GR; dz <= GR; dz ++ ) for ( let dx = - GR; dx <= GR; dx ++ ) want.add( ( cx + dx ) + ',' + ( cz + dz ) );
		for ( const [ k, s ] of slots ) if ( ! want.has( k ) ) { slots.delete( k ); free.push( s ); tuftsShown -= counts.get( k ); counts.delete( k ); }
		const filled = new Set();
		for ( const k of want ) if ( ! slots.has( k ) ) {

			const s = free.pop(), [ x, z ] = k.split( ',' ).map( Number );
			slots.set( k, s ); filled.add( s );
			const c = fillChunk( s, x, z );
			counts.set( k, c ); tuftsShown += c;

		}
		lap( 'grass chunks' );

		// each set's chunks: those within its ring of the player's chunk. Only the slots that changed (filled with a new
		// chunk, or in or out of the set's ring) are written and uploaded: a step across a chunk changes a row or two
		for ( const set of grassSets ) {

			const attr = set.mesh.instanceMatrix, arr = attr.array, shown = set.shown ??= new Map();
			let any = false;
			for ( const [ k, s ] of slots ) {

				const [ x, z ] = k.split( ',' ).map( Number );
				const on = Math.max( Math.abs( x - cx ), Math.abs( z - cz ) ) <= set.ring;
				if ( shown.get( s ) === on && ! filled.has( s ) ) continue;
				shown.set( s, on );
				if ( on ) arr.set( patchCache.get( s ), s * PPC * 16 );
				else arr.set( zeroPatch ??= ( () => { const z = new Float32Array( PPC * 16 ); for ( let i = 0; i < PPC; i ++ ) zero.toArray( z, 16 * i ); return z; } )(), s * PPC * 16 );
				attr.addUpdateRange( s * PPC * 16, PPC * 16 );
				any = true;

			}

			if ( any ) attr.needsUpdate = true;

		}

		lap( 'grass rings' );
		for ( const fl of flowerSets ) fl.instanceMatrix.needsUpdate = true;
		if ( ! pack ) flowers.instanceColor.needsUpdate = true;

	};
	const updateMs = {}; // (ms in each part of update(), summed: world.updateMs)
	const terrainAt = { x: 1e9, y: 0, z: 0, t: 0 };
	let zeroPatch = null; // (a chunk's patches hidden: zero-scale matrices)

	// ---- terrain shadow (see terrainShadowRT), recomputed when the light has moved
	const shadowQuad = new THREE.QuadMesh( new THREE.MeshBasicNodeMaterial( { colorNode: Fn( () => {

		const p = screenUV.mul( WORLD ).sub( HALF );
		const y0 = hAt( p ).add( 1.0 );
		const l = max( length( sunDirUniform.xz ), 1e-3 );
		const d = sunDirUniform.xz.div( l ), tanEl = sunDirUniform.y.div( l );
		const occ = float( - 1 ).toVar();
		for ( let i = 0; i < 48; i ++ ) { // 6 m … ~7 km, geometric steps (over the outer ring too)

			const t = 6 * Math.pow( 1.16, i );
			occ.assign( max( occ, hAt( p.add( d.mul( t ) ) ).sub( y0.add( tanEl.mul( t ) ) ).div( t ) ) );

		}

		return vec3( float( 1 ).sub( smoothstep( - 0.015, 0.025, occ ) ) ); // soft over the sun's disc

	} )() } ) );
	const lastDir = new THREE.Vector3( 0, 0, 0 );
	let newest = 0, shadowAt = 0, shadowEvery = 1;
	const updateTerrainShadow = ( renderer ) => {

		const now = performance.now() / 1000;
		// the fade from the map before to the newest, over the time the last one took to come (0.15–3 s)
		const fade = Math.min( 1, ( now - shadowAt ) / shadowEvery );
		uTerrainMix.value = newest === 1 ? fade : 1 - fade;
		const d = lastDir.dot( sunDirUniform.value );
		if ( d > 0.99999 ) return; // (~0.25°)
		const jump = d < 0.9998 || lastDir.lengthSq() === 0; // (~1.1°: the time set, not passing — no fade)
		lastDir.copy( sunDirUniform.value );
		shadowEvery = THREE.MathUtils.clamp( now - shadowAt, 0.15, 3 ); shadowAt = now;
		newest = 1 - newest;
		const prev = renderer.getRenderTarget();
		for ( const i of jump ? [ 0, 1 ] : [ newest ] ) {

			renderer.setRenderTarget( terrainShadowRTs[ i ] );
			shadowQuad.render( renderer );

		}

		renderer.setRenderTarget( prev );
		uTerrainMix.value = newest === 1 ? 0 : 1; // (the map before, fully, at first)

	};

	scene.traverse( ( o ) => { if ( o.isMesh && o.receiveShadow && o.material !== outerMat ) o.material.receivedShadowNode = cardShadow.has( o.material ) ? ( ( sh ) => ( s ) => s.mul( sh ) )( cardShadow.get( o.material ) ) : terrainShadowNode; } );

	// ---- a chunk's objects (scatter.js: made when asked for, dropped when long unused and far): each plant and rock,
	// the colliders, and what can be cut down or smashed (worldstate.js, game.js) — every tree, and the rocks up to a
	// boulder's size — keyed by kind, chunk and place in it (the same on every machine). What's cut (gone): kept by
	// key, so a chunk made again comes back as it was left. setNodeGone hides one (its collider off: the movers,
	// physics and paths are told by the game) or brings it back
	const gone = new Set();
	const rockMatrix = new THREE.Matrix4(), zeroMatrix = new THREE.Matrix4().makeScale( 0, 0, 0 );
	const make = ( c ) => {

		const plants = [], rocks = [], colliders = [], nodes = [], byKind = new Map();
		for ( let r = PL.start[ c ], n = 0; r < PL.start[ c + 1 ]; r ++, n ++ ) {

			const type = PL.type[ r ], x = PL.x[ r ], z = PL.z[ r ], s = PL.s[ r ];
			const t = { x, y: PL.y[ r ], z, s, rot: PL.rot[ r ], hue: PL.hue[ r ], ck: c };
			plants.push( t );
			if ( PL.fk[ r ] !== 255 ) {

				t.fk = forestKinds[ PL.fk[ r ] ];
				t.card = forest.cardRef( r );
				if ( ! byKind.has( PL.fk[ r ] ) ) byKind.set( PL.fk[ r ], [] );
				byKind.get( PL.fk[ r ] ).push( t );

			}
			if ( type <= 1 ) {

				const key = scatter.keyOf( 't', c, n );
				colliders.push( t.col = [ x, z, 0.45 * s ] ); // (t.col: switched off while the tree is cut down)
				if ( gone.has( key ) ) t.gone = t.col.off = true;
				nodes.push( { key, kind: 'tree', x, y: t.y, z, s, r: 0.45 * s, hp: Math.round( 20 + 50 * s ), yield: Math.round( 3 + 4 * s ), t } );

			} else if ( type === 2 ) { if ( PL.v[ r ] === 0 ) colliders.push( [ x, z, 0.9 * s ] ); } else colliders.push( [ x, z, 0.4 * s ] );

		}
		for ( let r = RK.start[ c ], n = 0; r < RK.start[ c + 1 ]; r ++, n ++ ) {

			const t = rockAt( r );
			t.tile = RK.tile[ r ]; t.index = RK.idx[ r ];
			rocks.push( t );
			// every rock collides as its own shape (the hull, made when it's near: mover.js, physics.js)
			colliders.push( t.col = [ t.x, t.z, t.s, { at: [ t.x, t.y - 0.25 * t.s, t.z ], hull: hullOf( t ) } ] );
			if ( t.s > SMASHABLE ) continue; // (boulders and outcrops stay: scenery)
			const key = scatter.keyOf( 'r', c, n );
			if ( gone.has( key ) ) t.gone = t.col.off = true;
			nodes.push( { key, kind: 'rock', x: t.x, y: t.y, z: t.z, s: t.s, r: t.s, hp: Math.round( 30 + 40 * t.s ), yield: Math.max( 2, Math.round( 1 + 4 * t.s ) ), t } );

		}
		return { plants, rocks, colliders, nodes, byKind };

	};
	const scatter = createScatter( { chunk: CH, half: HALF, make, keepAll: ! impostors } );
	if ( scatter.CN !== CN || scatter.C0 !== C0 ) throw new Error( 'scatter: chunks differ' );
	for ( const c of statics ) scatter.obstacles.add( c );
	const setNodeGone = ( key, g ) => {

		const n = scatter.node( key );
		if ( ! n || !! n.t.gone === !! g ) return false;
		if ( g ) gone.add( key ); else gone.delete( key );
		n.t.gone = !! g;
		if ( n.t.col ) n.t.col.off = !! g;
		if ( n.kind === 'tree' ) forest.setGone( n.t, !! g );
		else {

			const mesh = rockMeshes[ n.t.tile ];
			if ( ! g ) placeRock( n.t );
			mesh.setMatrixAt( n.t.index, g ? zeroMatrix : rockMatrix.copy( m4 ) );
			mesh.instanceMatrix.needsUpdate = true;

		}
		return true;

	};

	return {
		// what can be cut (nodes.get( key ); nodesIn( x0, z0, x1, z1 ): those in a rectangle), and what's in the way
		// (obstacles: scatter.js — inRect, near, add); scatter: its chunks' stats
		nodes: { get: scatter.node }, nodesIn: scatter.nodesIn, obstacles: scatter.obstacles, scatter, setNodeGone, rockTiles: rockMeshes, tex, // (tex: the textures, loadTextures's, or null)
		treeKinds: forestKinds.filter( ( k ) => k.name !== 'bush' ), // (the trees' kinds: their parts, harvest.js's felled trees)
		scene, sun, time, treeMeshes, forest,
		// (for the menu's benchmark)
		wind: { strength: windStrength, phase: windPhase },
		parts: { rocks: [ rockSwitch ], grass: grassSets.map( ( s ) => s.mesh ), flowers: flowerSets }, heightAt, height: heightAt, farHeightAt, deckAt, bioAt, coldAt: T.cold, coldSite: T.coldSite(), ice, iceAt: ice.at, half: HALF, size: WORLD, outer: OUTER, cell, update,
		updateTerrainShadow, terrainShadowNode, 
		spawn: SPAWN, terrain, updateMs,
		/** the grid's tiles round ( x, z ) made ahead of time (another player: what the world's run there needs) */
		prefetchAround: ( x, z, r = 300 ) => { if ( Math.abs( x ) < HALF && Math.abs( z ) < HALF ) prefetch( x, z, r ); },
		grid: G.stats, // (the grid's tiles: made here, put from the workers, cached, dropped)
		get tufts() { return tuftsShown; },
		/** a clearing in the grass (i: 0–3), r m round (x, z); r 0: none */
		clearGrass: ( i, x, z, r ) => grassClears[ i ]?.value.set( x, z, r ),
		gust: ( x, z, strength = 1, reach = 6.5 ) => { const G = gusts[ gustNext ]; gustNext = ( gustNext + 1 ) % gusts.length; G.t0 = performance.now(); G.c.value.set( x, z, 0, strength ); G.r.value = reach; },
		partGrass: ( i, x0, z0, x1, z1, r ) => { const L = grassLines[ i ]; if ( L ) { L.ab.value.set( x0, z0, x1, z1 ); L.r.value = r; } },
		/** ground covered (what's built): no grass or flowers there. rects: [ { x, z, rot, hx, hz, street } ] (rot: as three's rotation.y; street: what a street there is made of, streets.js) */
		coverGrass: ( rects ) => { cover = rects; if ( coverAt ) moveCover( { x: coverAt[ 0 ], z: coverAt[ 1 ] }, true ); },
		maps: { fine: mid, coarse }, // (the grids: the map, map.js — the walkable world's every MID m)
		trees: { broadleaf: treesOf( 0 ), conifer: treesOf( 1 ) }, // (where each tree stands, x, z, s: the map draws them)
		counts: { broadleaf: typeCount[ 0 ], conifer: typeCount[ 1 ], cacti: typeCount[ 3 ], bushes: typeCount[ 2 ], rocks: RK.n, tiles: terrain.stats.built, get terrainTris() { return terrain.stats.tris; }, gridMs: tGrid, tilesMs: tTiles, ms: performance.now() - t0 }
	};

}
