// Training dummies: freestanding punching bags (a weighted base, a spring neck, a leather bag) that sway when punched
// and spring back. Each machine sways its own copy from the punches it sees (mine at once, the others' as their
// moves arrive: avatars.js onPunch), so everyone sees much the same. They're lock-on targets (lockon.js) and solid
// to walk into (game.js collide).

import * as THREE from 'three/webgpu';
import { toon } from '../engine/world.js';

const BASE_R = 0.34, BASE_H = 0.2, NECK_H = 0.22, BAG_R = 0.21, BAG_LEN = 0.78;
const PIVOT = BASE_H; // (it sways about the top of its base)
const STIFF = 55, DAMP = 3.2, MAX_TILT = 0.55; // (rad/s² per rad, 1/s, rad)
const STRIKE_DELAY = 0.12; // (s: from a punch's start to its fist landing: character.js)

/** `places`: [ { x, z } ]; `heightAt`: the ground's height */
export function createDummies( scene, heightAt, places ) {

	const baseMat = toon( { col: 0x2b2b30, rimStrength: 0.2 } ), metalMat = toon( { col: 0x8c9096, rimStrength: 0.35 } );
	const bagMat = toon( { col: 0xa8322a, rimStrength: 0.3 } ), tapeMat = toon( { col: 0x1e1e22, rimStrength: 0.2 } );
	const baseGeo = new THREE.CylinderGeometry( BASE_R * 0.85, BASE_R, BASE_H, 28 );
	const neckGeo = new THREE.CylinderGeometry( 0.055, 0.07, NECK_H, 12 );
	const bagGeo = new THREE.CapsuleGeometry( BAG_R, BAG_LEN, 6, 24 );
	const tapeGeo = new THREE.CylinderGeometry( BAG_R + 0.006, BAG_R + 0.006, 0.05, 24 );

	const list = places.map( ( p, i ) => {

		const y = heightAt( p.x, p.z );
		const root = new THREE.Group();
		root.name = 'dummy-' + i;
		root.position.set( p.x, y, p.z );
		const base = new THREE.Mesh( baseGeo, baseMat );
		base.position.y = BASE_H / 2;
		const swing = new THREE.Group(); // (tilts about the base's top)
		swing.position.y = PIVOT;
		const neck = new THREE.Mesh( neckGeo, metalMat );
		neck.position.y = NECK_H / 2;
		const bag = new THREE.Mesh( bagGeo, bagMat );
		const bagY = NECK_H + BAG_LEN / 2 + BAG_R;
		bag.position.y = bagY;
		swing.add( neck, bag );
		for ( const t of [ - 0.26, 0.26 ] ) { const m = new THREE.Mesh( tapeGeo, tapeMat ); m.position.y = bagY + t; swing.add( m ); }
		root.add( base, swing );
		root.traverse( ( o ) => { if ( o.isMesh ) o.castShadow = o.receiveShadow = true; } );
		scene.add( root );
		return { key: 'dummy-' + i, x: p.x, z: p.z, y, root, swing, tilt: new THREE.Vector2(), vel: new THREE.Vector2(), pending: [],
			radius: BASE_R, height: PIVOT + NECK_H + BAG_LEN + 2 * BAG_R, chestY: y + PIVOT + bagY };

	} );

	/**
	 * a punch thrown by someone at (x, z), facing yaw (their body's: 0 = +Z): a dummy in front of them within reach
	 * gets it as the fist lands. Returns whether one did
	 */
	function punch( x, z, yaw, reach = 1.3, delay = STRIKE_DELAY, force = 1 ) {

		const fx = Math.sin( yaw ), fz = Math.cos( yaw );
		let best = null, bd = reach + BAG_R;
		for ( const d of list ) {

			const dx = d.x - x, dz = d.z - z, dist = Math.hypot( dx, dz );
			if ( dist < bd && ( dx * fx + dz * fz ) / ( dist || 1 ) > 0.5 ) { bd = dist; best = d; }

		}
		if ( best ) best.pending.push( { t: delay, fx: fx * force, fz: fz * force } );
		return best !== null;

	}

	function update( dt ) {

		dt = Math.min( dt, 0.05 );
		for ( const d of list ) {

			for ( const h of d.pending ) if ( ( h.t -= dt ) <= 0 ) d.vel.x += h.fx * 3.4, d.vel.y += h.fz * 3.4; // (knocked away from the punch)
			d.pending = d.pending.filter( ( h ) => h.t > 0 );
			// a damped spring back upright (x: tilt toward +X, y: toward +Z)
			d.vel.x += ( - STIFF * d.tilt.x - DAMP * d.vel.x ) * dt; d.vel.y += ( - STIFF * d.tilt.y - DAMP * d.vel.y ) * dt;
			d.tilt.x += d.vel.x * dt; d.tilt.y += d.vel.y * dt;
			const m = d.tilt.length();
			if ( m > MAX_TILT ) { d.tilt.multiplyScalar( MAX_TILT / m ); d.vel.multiplyScalar( 0.5 ); }
			d.swing.rotation.set( d.tilt.y, 0, - d.tilt.x ); // (about x: its top toward +Z; about z: toward −X, so −)

		}

	}

	/** where a dummy's bag is, for the lock-on (its middle, as it sways) */
	const aimPoint = ( d, out = new THREE.Vector3() ) => {

		const h = d.chestY - d.y - PIVOT;
		return out.set( d.x + Math.sin( d.tilt.x ) * h, d.y + PIVOT + Math.cos( d.tilt.length() ) * h, d.z + Math.sin( d.tilt.y ) * h );

	};

	return { list, punch, update, aimPoint };

}
