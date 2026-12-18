// The shared simulation's bodies drawn: a toon crate, ball or barrel (barrels.js) per body, placed each frame where sim.pose says
// (as stepped if I run the world, else smoothed between snapshots).

import * as THREE from 'three/webgpu';
import { toon } from '../engine/world.js';
import { makeBarrel } from './barrels.js';

export function createBodiesView( scene, sim ) {

	const meshes = new Map(); // id → mesh
	const pose = new Array( 7 );
	const crateMat = toon( { col: 0xb07a3a, rimStrength: 0.25 } ), ballMat = toon( { col: 0xd8503f, rimStrength: 0.3 } );
	const boxGeo = new THREE.BoxGeometry( 1, 1, 1 ), ballGeo = new THREE.IcosahedronGeometry( 1, 3 );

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

		for ( const b of sim.bodies.values() ) {

			let m = meshes.get( b.id );
			if ( ! m ) { m = make( b ); meshes.set( b.id, m ); }
			sim.pose( b.id, pose, now );
			m.position.set( pose[ 0 ], pose[ 1 ], pose[ 2 ] );
			m.quaternion.set( pose[ 3 ], pose[ 4 ], pose[ 5 ], pose[ 6 ] );

		}

		for ( const [ id, m ] of meshes ) if ( ! sim.bodies.has( id ) ) { m.removeFromParent(); meshes.delete( id ); }

	}

	return { update, meshes };

}
