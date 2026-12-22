// The greatsword slam's release of force (game.js: anyone's, as seen here): a white shockwave band racing out over
// the ground and sinking as it goes, cel-shaded puffs of dust swelling and shrinking away, chips of earth flung up —
// and the camera shaken, harder the nearer it is.
//
// No hitch the first time: a few effects made once (POOL) and reused, each drawn for its first frames while the
// game loads (shrunk to nothing), so their shaders are built then. All solid (see-through blends badly in this
// renderer: dark and muddy) and two-sided: drawn as they are, outside the meshlet pipeline's shared buffers (game.js).

import * as THREE from 'three/webgpu';
import { toon } from '../engine/world.js';
import { vec3 } from 'three/tsl';

const POOL = 3;
const LIFE = 1.6; // s: the longest part (the dust)
const RING_R = 4.2, RING_T = 0.42; // m, s: the ring's reach and its time to get there
const CHIPS = 10, PUFFS = 12, PUFF_LIFE = 0.9;
const GRAVITY = 16;

export function createSlamFx( scene, heightAt ) {

	const bandGeo = new THREE.CylinderGeometry( 1, 1, 1, 56, 1, true ).translate( 0, 0.5, 0 );
	const puffGeo = new THREE.IcosahedronGeometry( 1, 1 );
	const chipGeo = new THREE.TetrahedronGeometry( 0.09 );
	const solid = ( m ) => { m.side = THREE.DoubleSide; return m; };

	const fxs = [];
	for ( let i = 0; i < POOL; i ++ ) {

		const g = new THREE.Group();
		// (the band brighter than white: it reads as light)
		const bandMat = solid( new THREE.MeshBasicNodeMaterial( { colorNode: vec3( 1.9, 1.85, 1.7 ) } ) ), puffMat = solid( toon( { col: 0xe6d6b8, rimStrength: 0.35 } ) );
		const chipMat = solid( toon( { col: 0x6b5236, rimStrength: 0.2 } ) );
		const band = new THREE.Mesh( bandGeo, bandMat ), band2 = new THREE.Mesh( bandGeo, bandMat );
		const puffs = Array.from( { length: PUFFS }, () => new THREE.Mesh( puffGeo, puffMat ) );
		const chips = Array.from( { length: CHIPS }, () => new THREE.Mesh( chipGeo, chipMat ) );
		g.add( band, band2, ...puffs, ...chips );
		g.traverse( ( o ) => { o.frustumCulled = false; } );
		// (no shadows for the chips: small and in the air for a moment, and each pooled mesh cast in all 4 shadow passes
		// every frame, even parked at nothing between slams)
		scene.add( g );
		fxs.push( { g, band, band2, puffs, chips, age: LIFE, warm: 4, v: chips.map( () => new THREE.Vector3() ), w: chips.map( () => new THREE.Vector3() ), pv: puffs.map( () => new THREE.Vector3() ), ps: puffs.map( () => 1 ) } );
		g.scale.setScalar( 1e-4 ); // (warming: drawn to nothing a few frames)

	}
	let next = 0;
	const shake = { t: 0, amp: 0 };
	const q = new THREE.Quaternion(), ax = new THREE.Vector3();

	/** a slam at (x, z) (on the ground there); `from` [ x, y, z ]: the camera, for its shake */
	function burst( x, z, from = null ) {

		const f = fxs[ next ]; next = ( next + 1 ) % POOL;
		const y = heightAt( x, z );
		f.g.position.set( x, y, z ); f.g.scale.setScalar( 1 ); f.g.visible = true; f.warm = 0; f.age = 0;
		for ( let i = 0; i < CHIPS; i ++ ) {

			const a = Math.PI * 2 * ( i + Math.random() * 0.6 ) / CHIPS, s = 2.5 + Math.random() * 2.5;
			f.chips[ i ].position.set( Math.cos( a ) * 0.3, 0.1, Math.sin( a ) * 0.3 );
			f.chips[ i ].scale.setScalar( 0.6 + Math.random() * 0.9 );
			f.v[ i ].set( Math.cos( a ) * s, 3.5 + Math.random() * 3, Math.sin( a ) * s );
			f.w[ i ].set( Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5 ).multiplyScalar( 20 );

		}
		for ( let i = 0; i < PUFFS; i ++ ) {

			const a = Math.PI * 2 * ( i + Math.random() * 0.7 ) / PUFFS, sp = 6 + Math.random() * 4;
			f.puffs[ i ].position.set( Math.cos( a ) * 0.3, 0.15 + Math.random() * 0.2, Math.sin( a ) * 0.3 );
			f.pv[ i ].set( Math.cos( a ) * sp, 0.8 + Math.random() * 1.2, Math.sin( a ) * sp );
			f.ps[ i ] = 0.07 + Math.random() * 0.1;

		}
		update( 0 );
		// the camera's shake: by how near (full within 3 m, none past 22)
		if ( from ) {

			const d = Math.hypot( from[ 0 ] - x, from[ 1 ] - y, from[ 2 ] - z ), k = 1 - THREE.MathUtils.smoothstep( d, 3, 22 );
			if ( k * 0.35 > shake.amp * Math.max( 0, 1 - shake.t / 0.6 ) ) { shake.amp = 0.35 * k; shake.t = 0; }

		}

	}

	function update( dt ) {

		for ( const f of fxs ) {

			if ( f.warm > 0 ) { if ( -- f.warm === 0 ) { f.g.visible = false; f.g.scale.setScalar( 1 ); } continue; }
			if ( f.age >= LIFE ) continue;
			f.age += dt;
			const t = f.age;
			if ( t >= LIFE ) { f.g.visible = false; continue; }
			// the shockwave: a band of white out fast and easing, standing over the grass, sinking to nothing as it goes;
			// a second, quicker and lower, inside it
			const k = Math.min( 1, t / RING_T ), e = 1 - ( 1 - k ) ** 3, r = 0.3 + ( RING_R - 0.3 ) * e;
			f.band.scale.set( r, Math.max( 1e-3, 1.0 * ( 1 - k ) ** 1.4 ), r ); f.band.position.y = 0.2 * k;
			f.band.visible = k < 1;
			const k2 = Math.min( 1, t / ( RING_T * 0.7 ) ), r2 = 0.2 + ( RING_R * 0.6 - 0.2 ) * ( 1 - ( 1 - k2 ) ** 2 );
			f.band2.scale.set( r2, Math.max( 1e-3, 1.1 * ( 1 - k2 ) ** 2 ), r2 );
			f.band2.visible = k2 < 1;
			// dust: billowing out, slowing, swelling, fading
			const kd = Math.min( 1, t / PUFF_LIFE );
			for ( let i = 0; i < PUFFS; i ++ ) {

				const P = f.puffs[ i ];
				P.position.addScaledVector( f.pv[ i ], dt );
				f.pv[ i ].multiplyScalar( Math.exp( - 3 * dt ) );
				P.scale.setScalar( Math.max( 1e-3, f.ps[ i ] * ( 1 + 1.2 * Math.sqrt( kd ) ) * ( 1 - THREE.MathUtils.smoothstep( kd, 0.35, 1 ) ) ) );

			}
			// chips: up and out, tumbling, down again; gone at the ground
			for ( let i = 0; i < CHIPS; i ++ ) {

				const c = f.chips[ i ];
				if ( ! c.visible && t > 0 ) continue;
				f.v[ i ].y -= GRAVITY * dt;
				c.position.addScaledVector( f.v[ i ], dt );
				const wl = f.w[ i ].length();
				if ( wl > 0 ) { q.setFromAxisAngle( ax.copy( f.w[ i ] ).divideScalar( wl ), wl * dt ); c.quaternion.premultiply( q ); }
				const gy = heightAt( f.g.position.x + c.position.x, f.g.position.z + c.position.z ) - f.g.position.y;
				c.visible = ! ( c.position.y < gy && f.v[ i ].y < 0 ) || t === 0;

			}

		}
		shake.t += dt;

	}

	/** the camera shaken (after it's placed): a few hard jolts easing off over ~0.6 s */
	function shakeCamera( camera ) {

		if ( shake.amp <= 0 || shake.t > 0.6 ) return;
		const k = shake.amp * ( 1 - shake.t / 0.6 ) ** 2, t = shake.t * 38;
		camera.position.x += Math.sin( t * 1.3 ) * k * 0.25; camera.position.y += Math.sin( t * 1.9 + 1 ) * k * 0.35;
		camera.rotation.x += Math.sin( t * 1.7 + 2 ) * k * 0.06; camera.rotation.z += Math.sin( t * 1.1 ) * k * 0.05;

	}

	return { burst, update, shakeCamera, get shaking() { return shake.amp > 0 && shake.t < 0.6; } };

}
