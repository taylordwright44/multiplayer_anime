// Barrels: the shared world's 'barrel' bodies drawn (bodies.js), and broken — Dan Greenheck's three-pinata
// (@dgreenheck/three-pinata, MIT) cuts the barrel's mesh: a sword's blow slices it in two along the blade's plane, a
// greatsword's smashes it (a Voronoi fracture, from the break's seed: the same pieces on every screen). The pieces are
// only for show, each screen its own: they tumble (a little physics of their own: gravity, the ground, a bounce) and
// shrink away after a few seconds.
//
// No hitch when one breaks: the smashes' Voronoi cuts (~15 ms each) are worked out ahead, a few patterns in the
// barrel's own frame made in idle moments after loading (the break's seed picks one: the same on every screen), and
// the cut wood's shader is built while loading (a slice drawn, shrunk to nothing, for a few frames).

import * as THREE from 'three/webgpu';
import { DestructibleMesh, FractureOptions } from '@dgreenheck/three-pinata';
import { toon } from '../engine/world.js';

const R = 0.36, H = 0.95; // (as sim.js's barrels: radius, height)

let geo = null, mats = null, hoopGeo = null;
/** the barrel's shape (radius R, height H, its middle at the origin): staves bulging out at the middle, closed */
export function barrelGeometry() {

	if ( geo ) return geo;
	const pts = [];
	const N = 10;
	pts.push( new THREE.Vector2( 0, - H / 2 ) );
	for ( let i = 0; i <= N; i ++ ) {

		const y = - H / 2 + H * i / N, k = y / ( H / 2 );
		pts.push( new THREE.Vector2( R * ( 0.86 + 0.14 * ( 1 - k * k ) ), y ) );

	}
	pts.push( new THREE.Vector2( 0, H / 2 ) );
	const g = new THREE.LatheGeometry( pts, 18 );
	// (one closed surface, its seams welded: what the cutting wants)
	g.deleteAttribute( 'uv' ); g.deleteAttribute( 'normal' );
	geo = mergeByPosition( g );
	geo.computeVertexNormals();
	return geo;

}

function mergeByPosition( g ) {

	const p = g.attributes.position, idx = g.index ? g.index.array : [ ...Array( p.count ).keys() ];
	const map = new Map(), pos = [], remap = new Int32Array( p.count );
	for ( let i = 0; i < p.count; i ++ ) {

		const key = `${ Math.round( p.getX( i ) * 1e4 ) },${ Math.round( p.getY( i ) * 1e4 ) },${ Math.round( p.getZ( i ) * 1e4 ) }`;
		let j = map.get( key );
		if ( j === undefined ) { j = pos.length / 3; map.set( key, j ); pos.push( p.getX( i ), p.getY( i ), p.getZ( i ) ); }
		remap[ i ] = j;

	}
	const index = [];
	for ( let t = 0; t < idx.length; t += 3 ) {

		const a = remap[ idx[ t ] ], b = remap[ idx[ t + 1 ] ], c = remap[ idx[ t + 2 ] ];
		if ( a !== b && b !== c && a !== c ) index.push( a, b, c ); // (the poles' slivers gone)

	}
	const out = new THREE.BufferGeometry();
	out.setAttribute( 'position', new THREE.Float32BufferAttribute( pos, 3 ) );
	out.setIndex( index );
	return out;

}

/** the barrel's materials: its staves outside, raw wood where it's cut */
export function barrelMaterials() {

	if ( mats ) return mats;
	mats = { outer: toon( { col: 0x8a5a2e, rimStrength: 0.25 } ), inner: toon( { col: 0xd9b07a, rimStrength: 0.15 } ), hoop: toon( { col: 0x4b4b52, rimStrength: 0.4 } ) };
	// the pieces': two-sided — drawn as they are, not packed into the meshlet pipeline's shared buffers (game.js: it
	// takes one-sided opaque meshes), which a new geometry outgrowing them rebuilds whole (a hitch of half a second);
	// pieces come and go. (Two-sided also hides any gap a cut leaves)
	mats.pieceOuter = toon( { col: 0x8a5a2e, rimStrength: 0.25 } ); mats.pieceInner = toon( { col: 0xd9b07a, rimStrength: 0.15 } );
	mats.pieceOuter.side = mats.pieceInner.side = THREE.DoubleSide;
	return mats;

}

/** a barrel to draw: the staves and two iron hoops */
export function makeBarrel() {

	const M = barrelMaterials(), g = new THREE.Group();
	hoopGeo ??= [ - 0.3, 0.3 ].map( ( y ) => { const r = R * ( 0.86 + 0.14 * ( 1 - ( y / ( H / 2 ) ) ** 2 ) ) + 0.004; return new THREE.CylinderGeometry( r, r, 0.05, 24, 1, true ); } );
	const body = new THREE.Mesh( barrelGeometry(), M.outer );
	g.add( body );
	for ( const [ i, y ] of [ - 0.3, 0.3 ].entries() ) {

		// (the shapes shared by every barrel: one that comes back adds nothing new to the meshlet pipeline's buffers)
		const hoop = new THREE.Mesh( hoopGeo[ i ], M.hoop );
		hoop.position.y = y;
		g.add( hoop );

	}
	g.traverse( ( o ) => { if ( o.isMesh ) o.castShadow = o.receiveShadow = true; } );
	return g;

}

const LIFE = 7, FADE = 1.2; // s: how long the pieces lie about, and shrink away at the end
const GRAVITY = 16; // (as game.js)

/** the broken barrels' pieces (`heightAt( x, z )`: the ground) */
export function createDebris( scene, heightAt ) {

	const pieces = []; // { mesh, v, w (spin axis × rate), r, age }
	const M = barrelMaterials();
	const q = new THREE.Quaternion(), v3 = new THREE.Vector3(), up = new THREE.Vector3();

	// the smashes, ahead: each a list of { geo (about its own middle), at (its middle in the barrel's frame) }
	const PATTERNS = 4, patterns = [];
	const makePattern = ( k ) => {

		const whole = new DestructibleMesh( barrelGeometry(), M.pieceOuter, M.pieceInner );
		const parts = whole.fracture( new FractureOptions( { fractureMethod: 'voronoi', fragmentCount: 9, seed: 1000 + k, voronoiOptions: { mode: '3D' } } ) );
		// (fracture() moved each piece's geometry about its middle and put the mesh there: the whole at the origin)
		patterns[ k ] = parts.map( ( p ) => { p.geometry.computeBoundingSphere(); return { geo: p.geometry, at: p.position.clone() }; } );
		// (drawn once, to nothing: its buffers up on the GPU — and the first, its shaders built — now, not at the break)
		for ( const f of patterns[ k ] ) { const m = new THREE.Mesh( f.geo, [ M.pieceOuter, M.pieceInner ] ); m.scale.setScalar( 1e-4 ); m.frustumCulled = false; m.castShadow = true; scene.add( m ); warm.push( m ); }
		warmFrames = Math.max( warmFrames, 4 );

	};
	const idle = globalThis.requestIdleCallback ?? ( ( f ) => setTimeout( f, 50 ) );
	const ahead = ( k ) => idle( () => { try { makePattern( k ); } catch ( err ) { console.warn( 'barrel: a smash pattern failed', err ); } if ( k + 1 < PATTERNS ) ahead( k + 1 ); } );
	ahead( 0 );
	// (the cut wood drawn once, to nothing, while loading)
	const warm = new DestructibleMesh( barrelGeometry(), M.pieceOuter, M.pieceInner ).slice( new THREE.Vector3( 0, 1, 0 ), new THREE.Vector3() );
	for ( const p of warm ) { p.scale.setScalar( 1e-4 ); p.frustumCulled = false; p.castShadow = true; scene.add( p ); }
	let warmFrames = 4;

	/**
	 * a barrel broken (sim.onBreak): e { s (where it was: x y z, quaternion), cut { n, o } (the blow's plane in the
	 * barrel's frame), seed, mode ('slice' | 'smash') }; `dir` [ x, z ] the way the blow went (the pieces fly that way)
	 */
	function breakBarrel( e, dir = null ) {

		const whole = new DestructibleMesh( barrelGeometry(), M.pieceOuter, M.pieceInner );
		whole.position.set( e.s[ 0 ], e.s[ 1 ], e.s[ 2 ] );
		whole.quaternion.set( e.s[ 3 ], e.s[ 4 ], e.s[ 5 ], e.s[ 6 ] );
		whole.updateMatrixWorld( true );
		const n = new THREE.Vector3().fromArray( e.cut.n ).normalize(), o = new THREE.Vector3().fromArray( e.cut.o );
		let parts;
		try {

			if ( e.mode === 'smash' ) {

				// (a pattern worked out ahead — the seed picks it, turned about the barrel's axis by the seed too; if
				// none is ready yet, one now)
				const ready = patterns.filter( Boolean ), pat = ready.length ? ready[ ( e.seed >>> 0 ) % ready.length ] : ( makePattern( 0 ), patterns[ 0 ] );
				const turn = new THREE.Quaternion().setFromAxisAngle( up.set( 0, 1, 0 ), rand( e.seed, 999 ) * Math.PI * 2 );
				parts = pat.map( ( f ) => {

					const m = new THREE.Mesh( f.geo, [ M.pieceOuter, M.pieceInner ] );
					m.userData.shared = true;
					m.quaternion.copy( whole.quaternion ).multiply( turn );
					m.position.copy( f.at ).applyQuaternion( m.quaternion ).add( whole.position );
					return m;

				} );

			} else parts = whole.slice( n, o );

		} catch ( err ) { console.warn( 'barrel: the cut failed', err ); return; }
		const nW = n.clone().applyQuaternion( whole.quaternion );
		const push = dir ? v3.set( dir[ 0 ], 0, dir[ 1 ] ).normalize().clone() : new THREE.Vector3();
		const centre = whole.position.clone();
		for ( const p of parts ) {

			// (each piece about its own middle: so it spins about it)
			const g = p.geometry;
			if ( ! p.userData.shared ) {

				g.computeBoundingBox();
				const c = g.boundingBox.getCenter( new THREE.Vector3() );
				if ( c.lengthSq() > 1e-8 ) { g.translate( - c.x, - c.y, - c.z ); p.position.add( c.applyQuaternion( p.quaternion ) ); }
				g.computeBoundingSphere();

			}
			p.castShadow = p.receiveShadow = true;
			scene.add( p );
			const out = p.position.clone().sub( centre ), side = out.dot( nW ) >= 0 ? 1 : - 1;
			const v = e.mode === 'smash'
				? out.normalize().multiplyScalar( 2.2 + rand( e.seed, pieces.length ) * 1.5 ).addScaledVector( push, 2.5 ).add( up.set( 0, 2.2, 0 ) )
				: nW.clone().multiplyScalar( side * 1.2 ).addScaledVector( push, 1.4 ).add( up.set( 0, 1.2, 0 ) );
			const w = new THREE.Vector3( rand( e.seed, 3 * pieces.length + 1 ) - 0.5, rand( e.seed, 3 * pieces.length + 2 ) - 0.5, rand( e.seed, 3 * pieces.length + 3 ) - 0.5 ).multiplyScalar( e.mode === 'smash' ? 14 : 5 );
			pieces.push( { mesh: p, v, w, r: g.boundingSphere.radius, age: 0 } );

		}
		whole.geometry = new THREE.BufferGeometry(); // (the shared shape: not the whole's to dispose)

	}

	function update( dt ) {

		if ( warmFrames > 0 && -- warmFrames === 0 ) { for ( const p of warm ) { p.removeFromParent(); if ( ! patterns.some( ( P ) => P?.some( ( f ) => f.geo === p.geometry ) ) ) p.geometry.dispose(); } warm.length = 0; }

		for ( let i = pieces.length - 1; i >= 0; i -- ) {

			const P = pieces[ i ], m = P.mesh;
			P.age += dt;
			if ( P.age > LIFE ) { m.removeFromParent(); if ( ! m.userData.shared ) m.geometry.dispose(); pieces.splice( i, 1 ); continue; }
			if ( P.age > LIFE - FADE ) m.scale.setScalar( Math.max( 0.01, ( LIFE - P.age ) / FADE ) );
			P.v.y -= GRAVITY * dt;
			m.position.addScaledVector( P.v, dt );
			const wl = P.w.length();
			if ( wl > 1e-4 ) { q.setFromAxisAngle( v3.copy( P.w ).divideScalar( wl ), wl * dt ); m.quaternion.premultiply( q ); }
			// the ground: a bounce, and friction rolling to a stop (its lowest point: about half its bounding sphere,
			// pieces being long and thin)
			const floor = heightAt( m.position.x, m.position.z ) + P.r * 0.45 * m.scale.x;
			if ( m.position.y < floor ) {

				m.position.y = floor;
				if ( P.v.y < 0 ) P.v.y = P.v.y < - 2 ? - P.v.y * 0.25 : 0;
				const f = Math.exp( - 6 * dt );
				P.v.x *= f; P.v.z *= f; P.w.multiplyScalar( Math.exp( - 5 * dt ) );

			}

		}

	}

	return { breakBarrel, update, get count() { return pieces.length; } };

}

// (a number 0–1 from a seed and an index: the same on every screen)
function rand( seed, i ) {

	let x = ( seed ^ Math.imul( i + 1, 0x9e3779b1 ) ) >>> 0;
	x = Math.imul( x ^ ( x >>> 16 ), 0x85ebca6b ) >>> 0; x = Math.imul( x ^ ( x >>> 13 ), 0xc2b2ae35 ) >>> 0;
	return ( ( x ^ ( x >>> 16 ) ) >>> 0 ) / 4294967296;

}
