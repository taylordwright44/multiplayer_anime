// The slimes as drawn (their simulation: sim/npcs.js): one shape, coloured by the biome each came from; a jelly that
// stretches as it rises and squashes as it lands (a spring), crouches before it leaps, flashes when hit, shows its
// hit points a while after a hit, and bursts into droplets when it dies.
//
//   const slimes = createSlimes( scene, heightAt )
//   slimes.update( dt, view, camera )   view: npcs.view() (this frame's)
//   slimes.flash( id )                  (my own blow, at once: the authority's word on its hit points follows)
//   slimes.near( x, z, r )              [ { id, x, y, z, size } ] drawn within r (blows: game.js)
//   slimes.aimPoint( id, out )          its middle (lock-on)

import * as THREE from 'three/webgpu';
import { vec4, normalView, mrt } from 'three/tsl';
import { toon } from '../engine/world.js';
import { ST, SLIME_R } from '../sim/npcs.js';

// meadow, forest, desert, rock, snow (npcs.js SLIME_KINDS)
const COLORS = [ 0x6cd64a, 0x2fa58a, 0xe8a040, 0x8a7fa8, 0x9fd8f0 ];
const R = SLIME_R;
const BAR_SHOW = 5; // (s after a hit)
const DROPS = 8, GRAVITY = 16;
const POOL = 24; // (slimes drawn at once, at most: npcs.js caps them at 20)

export function createSlimes( scene, heightAt ) {

	const bodyGeo = new THREE.SphereGeometry( R, 28, 18 );
	{ // (a flatter underside: it sits on the ground)
		const p = bodyGeo.attributes.position;
		for ( let i = 0; i < p.count; i ++ ) { const y = p.getY( i ); p.setY( i, ( y < 0 ? y * 0.55 : y * 0.92 ) + R * 0.55 ); }
		bodyGeo.computeVertexNormals();
	}
	const eyeGeo = new THREE.SphereGeometry( 0.075, 12, 8 ).scale( 0.8, 1.25, 0.5 ), shineGeo = new THREE.SphereGeometry( 0.024, 8, 6 );
	const dropGeo = new THREE.IcosahedronGeometry( 0.09, 1 );
	const mats = COLORS.map( ( col ) => toon( { col, rimStrength: 0.55 } ) );
	const flashMat = toon( { col: 0xffffff, rimStrength: 0.2 } );
	const eyeMat = toon( { col: 0x16161c, rimStrength: 0 } ), shineMat = new THREE.MeshBasicNodeMaterial( { color: 0xffffff } );
	// the hit points: a bar over it, facing the camera (no outline: normal.w = 1, game.js)
	const flat = ( col ) => { const m = new THREE.MeshBasicNodeMaterial( { color: col } ); m.mrtNode = mrt( { normal: vec4( normalView, 1 ) } ); return m; };
	const barBack = flat( 0x1a1a20 ), barFront = flat( 0xe0403a );
	const backGeo = new THREE.PlaneGeometry( 0.74, 0.11 ), frontGeo = new THREE.PlaneGeometry( 0.7, 0.07 ).translate( 0.35, 0, 0.002 );

	const make = () => {

		const root = new THREE.Group(), jelly = new THREE.Group();
		const body = new THREE.Mesh( bodyGeo, mats[ 0 ] );
		body.castShadow = body.receiveShadow = true;
		jelly.add( body );
		for ( const sx of [ - 1, 1 ] ) {

			const e = new THREE.Mesh( eyeGeo, eyeMat );
			e.position.set( sx * 0.17, R * 0.95, R * 0.86 );
			const sh = new THREE.Mesh( shineGeo, shineMat );
			sh.position.set( sx * 0.17 + 0.025, R * 0.95 + 0.04, R * 0.86 + 0.03 );
			jelly.add( e, sh );

		}
		const bar = new THREE.Group(), back = new THREE.Mesh( backGeo, barBack ), front = new THREE.Mesh( frontGeo, barFront );
		front.position.x = - 0.35;
		bar.add( back, front );
		root.add( jelly );
		scene.add( root, bar );
		return { root, jelly, body, bar, front, sy: 1, vy: 0, lastY: 0, lastVy: 0, hp: - 1, flashT: 0, barT: 0, kind: - 1, id: 0 };

	};

	const shown = new Map(); // id → a drawn slime
	const pool = [];
	const take = () => pool.pop() ?? make();
	// (put away shrunk to nothing, never hidden or removed: the meshlet pipeline rebuilds all its culling buffers when
	// what it draws changes — objects, or the materials they're drawn with — a frame of up to half a second. So every
	// slime, drop and bar there'll be is made at the start, each material kept in use by one, and they're only moved)
	const hide = ( o ) => o.scale.setScalar( 1e-4 );
	const give = ( d ) => { hide( d.root ); hide( d.bar ); pool.push( d ); };
	for ( let i = 0; i < POOL; i ++ ) give( make() );

	// (each material drawn once at the start, tiny, out of the way: its shader built then, not when the first comes)
	// (and one of each material, kept for good: its batch never goes away)
	const warm = [ ...mats, flashMat ].map( ( mat ) => { const d = make(); d.body.material = mat; hide( d.root ); hide( d.bar ); return d; } );

	// a death: the drops flying (pooled meshes)
	// (no shadows: tiny and in the air a moment; a pooled mesh casts in every shadow pass, every frame, even parked)
	const drops = Array.from( { length: DROPS * 3 }, ( _, i ) => { const m = new THREE.Mesh( dropGeo, mats[ i % mats.length ] ); hide( m ); scene.add( m ); return { m, life: 0, v: new THREE.Vector3() }; } );
	const burst = ( v ) => {

		for ( let i = 0; i < DROPS; i ++ ) {

			let d = drops.find( ( q ) => q.life <= 0 );
			if ( ! d ) return; // (all in the air already)
			const a = Math.random() * Math.PI * 2, s = 1.5 + Math.random() * 2.5;
			d.m.material = mats[ v.kind ];
			d.m.position.set( v.x, v.y + R * v.size * 0.6, v.z );
			d.m.scale.setScalar( v.size * ( 0.7 + Math.random() * 0.6 ) );
			d.v.set( Math.sin( a ) * s, 3 + Math.random() * 3, Math.cos( a ) * s );
			d.life = 0.9 + Math.random() * 0.4;

		}

	};

	const flash = ( id ) => { const d = shown.get( id ); if ( d ) { d.flashT = 0.12; d.barT = BAR_SHOW; } };

	const update = ( dt, view, camera ) => {

		dt = Math.min( dt, 0.05 );
		for ( const d of warm ) { d.root.position.copy( camera.position ).y -= 3; d.bar.position.copy( d.root.position ); } // (near: drawn, so built)

		const seen = new Set();
		for ( const v of view ) {

			seen.add( v.id );
			let d = shown.get( v.id );
			if ( ! d ) { d = take(); d.id = v.id; d.hp = v.hp; d.sy = 1; d.vy = 0; d.lastY = v.y; d.lastVy = 0; d.flashT = 0; d.barT = 0; d.dead = 0; shown.set( v.id, d ); }
			if ( d.kind !== v.kind ) { d.kind = v.kind; d.body.material = mats[ v.kind ]; }
			if ( v.hp < d.hp ) { d.flashT = 0.12; d.barT = BAR_SHOW; }
			d.hp = v.hp;

			// dead: it bursts (once), then squashes into a puddle and shrinks away
			if ( v.st === ST.DEAD ) {

				if ( ! d.dead ) { d.dead = 1e-6; burst( v ); }
				d.dead += dt;
				const k = Math.min( 1, d.dead / 0.18 ), g = Math.max( 0, 1 - Math.max( 0, d.dead - 0.18 ) / 0.4 );
				d.root.position.set( v.x, heightAt( v.x, v.z ), v.z );
				d.root.scale.set( v.size * ( 1 + 0.7 * k ) * g, v.size * ( 1 - 0.85 * k ) * g + 1e-3, v.size * ( 1 + 0.7 * k ) * g );
				d.jelly.scale.set( 1, 1, 1 );
				hide( d.bar );
				continue;

			}

			// the jelly: a spring toward stretched (rising fast) / squashed (crouching, landing)
			const vy = ( v.y - d.lastY ) / Math.max( dt, 1e-3 );
			d.lastY = v.y;
			const ground = heightAt( v.x, v.z ), up = v.y - ground;
			if ( up < 0.06 && d.lastVy < - 1.5 ) d.vy -= Math.min( 6, - d.lastVy * 0.9 ); // (a landing: a squash)
			d.lastVy = up < 0.06 ? 0 : vy;
			const want = v.st === ST.WINDUP ? 0.62 : 1 + THREE.MathUtils.clamp( vy * 0.05, - 0.15, 0.3 );
			d.vy += ( ( want - d.sy ) * 260 - d.vy * 11 ) * dt;
			d.sy += d.vy * dt;
			d.sy = THREE.MathUtils.clamp( d.sy, 0.45, 1.6 );
			const sxz = 1 / Math.sqrt( d.sy ); // (its volume kept)
			// (idle: a slow wobble, breathing)
			const breathe = v.st === ST.IDLE && up < 0.06 ? 1 + 0.03 * Math.sin( performance.now() / 260 + v.id ) : 1;
			d.root.position.set( v.x, v.y, v.z );
			d.root.rotation.y = v.yaw;
			d.root.scale.setScalar( v.size );
			d.jelly.scale.set( sxz / breathe, d.sy * breathe, sxz / breathe );

			d.flashT -= dt;
			const mat = d.flashT > 0 ? flashMat : mats[ v.kind ];
			if ( d.body.material !== mat ) d.body.material = mat;

			// the bar: over it, facing the camera, a while after a hit
			d.barT -= dt;
			if ( ! ( d.barT > 0 && v.hp < v.max ) ) hide( d.bar );
			else {

				d.bar.scale.setScalar( 1 );

				d.bar.position.set( v.x, v.y + R * v.size * 1.6 * d.sy + 0.35, v.z );
				d.bar.quaternion.copy( camera.quaternion );
				d.front.scale.x = Math.max( 1e-3, v.hp / v.max );

			}

		}
		for ( const [ id, d ] of shown ) if ( ! seen.has( id ) ) { shown.delete( id ); give( d ); }

		for ( const d of drops ) {

			if ( d.life <= 0 ) continue;
			d.life -= dt;
			d.v.y -= GRAVITY * dt;
			d.m.position.addScaledVector( d.v, dt );
			const g = heightAt( d.m.position.x, d.m.position.z );
			if ( d.m.position.y < g ) { d.m.position.y = g; d.v.multiplyScalar( 0.3 ); d.v.y = 0; }
			if ( d.life < 0.3 ) d.m.scale.multiplyScalar( Math.max( 0, 1 - dt * 8 ) );
			if ( d.life <= 0 ) hide( d.m );

		}

	};

	const near = ( view, x, z, r ) => view.filter( ( v ) => v.st !== ST.DEAD && Math.hypot( v.x - x, v.z - z ) < r + R * v.size );
	const aimPoint = ( v, out = new THREE.Vector3() ) => out.set( v.x, v.y + R * v.size * 0.9, v.z );

	return { update, flash, near, aimPoint, radius: R };

}
