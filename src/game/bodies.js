// The shared simulation's bodies drawn: a toon crate, ball or barrel (barrels.js) per body, placed each frame where sim.pose says
// (as stepped if I run the world, else smoothed between snapshots). A smashed rock's pieces (kind 'chunk': they come
// and go while playing) from a pool made now — a mesh joining the scene mid-game costs a frame of a quarter second —
// shrinking away as their time runs out; a felled tree (kind 'tree') is harvest.js's to draw.

import * as THREE from 'three/webgpu';
import { toon } from '../engine/world.js';
import { makeBarrel } from './barrels.js';

export function createBodiesView( scene, sim ) {

	const meshes = new Map(); // id → mesh
	const pose = new Array( 7 );
	const crateMat = toon( { col: 0xb07a3a, rimStrength: 0.25 } ), ballMat = toon( { col: 0xd8503f, rimStrength: 0.3 } );
	const boxGeo = new THREE.BoxGeometry( 1, 1, 1 ), ballGeo = new THREE.IcosahedronGeometry( 1, 3 );

	// (the pieces: one instanced mesh, a slot each)
	const CHUNKS = 40;
	const chunkMesh = new THREE.InstancedMesh( new THREE.IcosahedronGeometry( 0.6, 0 ), toon( { col: 0x9a978c, rimStrength: 0.2 } ), CHUNKS );
	const zero = new THREE.Matrix4().makeScale( 0, 0, 0 ), m4 = new THREE.Matrix4(), cp = new THREE.Vector3(), cq = new THREE.Quaternion(), cs = new THREE.Vector3();
	for ( let i = 0; i < CHUNKS; i ++ ) chunkMesh.setMatrixAt( i, zero );
	chunkMesh.castShadow = chunkMesh.receiveShadow = true; chunkMesh.frustumCulled = false;
	scene.add( chunkMesh );
	const chunkSlot = new Map(), chunkFree = [ ...Array( CHUNKS ).keys() ];
	/** how much of a lasting body's size is left to draw: shrinking over its last 1.5 s */
	const fade = ( b, now ) => ( b.desc.die ? Math.min( 1, Math.max( 0.001, ( b.desc.die - sim.drawTick( now ) ) / 90 ) ) : 1 );

	function make( b ) {

		if ( b.desc.kind === 'barrel' ) { const g = makeBarrel(); g.name = 'body-' + b.id; scene.add( g ); return g; }
		const ball = b.desc.shape === 'ball';
		const m = new THREE.Mesh( ball ? ballGeo : boxGeo, ball ? ballMat : crateMat );
		if ( ball ) m.scale.setScalar( b.desc.size[ 0 ] ); else m.scale.set( ...b.desc.size );
		m.castShadow = m.receiveShadow = true;
		m.name = 'body-' + b.id;
		scene.add( m );
		return m;

	}

	function update( now ) {

		let chunks = false;
		for ( const b of sim.bodies.values() ) {

			if ( b.desc.kind === 'tree' ) continue;
			if ( b.desc.kind === 'chunk' ) {

				let i = chunkSlot.get( b.id );
				if ( i === undefined ) { if ( ! chunkFree.length ) continue; i = chunkFree.shift(); chunkSlot.set( b.id, i ); }
				sim.pose( b.id, pose, now );
				const k = fade( b, now ), sz = b.desc.size;
				chunkMesh.setMatrixAt( i, m4.compose( cp.set( pose[ 0 ], pose[ 1 ], pose[ 2 ] ), cq.set( pose[ 3 ], pose[ 4 ], pose[ 5 ], pose[ 6 ] ), cs.set( sz[ 0 ] * k, sz[ 1 ] * k, sz[ 2 ] * k ) ) );
				chunks = true;
				continue;

			}
			let m = meshes.get( b.id );
			if ( ! m ) { m = make( b ); meshes.set( b.id, m ); }
			sim.pose( b.id, pose, now );
			m.position.set( pose[ 0 ], pose[ 1 ], pose[ 2 ] );
			m.quaternion.set( pose[ 3 ], pose[ 4 ], pose[ 5 ], pose[ 6 ] );

		}

		for ( const [ id, m ] of meshes ) if ( ! sim.bodies.has( id ) ) { m.removeFromParent(); meshes.delete( id ); }
		for ( const [ id, i ] of chunkSlot ) if ( ! sim.bodies.has( id ) ) { chunkMesh.setMatrixAt( i, zero ); chunkSlot.delete( id ); chunkFree.push( i ); chunks = true; }
		if ( chunks ) chunkMesh.instanceMatrix.needsUpdate = true;

	}

	return { update, meshes, fade };

}
