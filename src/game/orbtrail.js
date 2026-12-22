// The rolling orb's afterimages: going fast (a boost, a homing dash, a long downhill) it leaves copies of itself
// behind, a few metres apart — its cage of lines and its rim, in light brighter than white — each dissolving and
// shrinking in a third of a second. In the game's look: solid, cut out (nothing here is see-through: a dithered
// dissolve, not a fade), no ink. Drawn for any player's orb, from how fast it moves (another player's too: their
// speed seen here, nothing sent).
//
//   const trail = createOrbTrail( scene )
//   trail.at( key, x, y, z, r, dt, q )   each frame, for each orb in play: where it is, its turn (q, optional)
//   trail.update( dt )                   each frame: the ghosts dissolve
//   trail.count                          afterimages showing now

import * as THREE from 'three/webgpu';
import { uv, vec3, float, abs, fract, step, smoothstep, mix, max, uniform, hash, screenCoordinate, normalView, positionView, positionViewDirection } from 'three/tsl';
import { WHITE, CYAN, noLines } from './magic.js';

// ghosts from this speed (m/s), at their brightest by the second; one each SPACING m while fast; each lasts LIFE s
const FROM = 24, FULL = 40, SPACING = 2.2, LIFE = 0.3, POOL = 16;

export function createOrbTrail( scene ) {

	const geo = new THREE.SphereGeometry( 1, 28, 14 );
	const ghost = () => {

		// (the orb's cage, skillfx.js: meridians, rings and its rim; kept where a per-pixel hash is under how much of it is left)
		const uLeft = uniform( 1 ), uGlow = uniform( 1 );
		const mat = new THREE.MeshBasicNodeMaterial( { side: THREE.DoubleSide, alphaTest: 0.5 } );
		const u = uv(), lon = abs( fract( u.x.mul( 12 ) ).sub( 0.5 ) ).mul( 2 ), lat = abs( fract( u.y.mul( 7 ) ).sub( 0.5 ) ).mul( 2 );
		const grid = max( step( 0.9, lon ), step( 0.86, lat ) );
		const rim = smoothstep( 0.66, 0.78, float( 1 ).sub( abs( normalView.dot( positionViewDirection ) ) ) );
		const dither = hash( screenCoordinate.x.add( screenCoordinate.y.mul( 1789.0 ) ) );
		mat.colorNode = mix( CYAN, WHITE, rim.mul( 0.5 ).add( 0.25 ) ).mul( uGlow.mul( 0.8 ).add( 0.6 ) ).add( vec3( 0.25, 0.45, 0.7 ).mul( uGlow ) );
		// (and gone near the camera: the ones just left behind the orb pass it, between it and her)
		const near = smoothstep( 1.2, 3, positionView.z.negate() );
		mat.opacityNode = max( grid, rim ).mul( step( dither, uLeft.mul( near ) ) );
		mat.mrtNode = noLines();
		const m = new THREE.Mesh( geo, mat );
		m.visible = false; m.frustumCulled = false; m.castShadow = false; m.receiveShadow = false;
		scene.add( m );
		return { m, t: LIFE, k: 0, r: 1, uLeft, uGlow };

	};
	const ghosts = Array.from( { length: POOL }, ghost );
	const seen = new Map(); // key → { x, y, z, speed, gone (m since the last ghost), mark }
	let next = 0;

	return {

		get count() { return ghosts.filter( ( g ) => g.m.visible ).length; },

		at( key, x, y, z, r, dt, q = null ) {

			let s = seen.get( key );
			if ( ! s ) { seen.set( key, { x, y, z, speed: 0, gone: 0, mark: 0 } ); return; }
			const d = Math.hypot( x - s.x, y - s.y, z - s.z );
			// (a jump of more than 6 m between frames: a teleport, not speed)
			const v = d > 6 || dt <= 0 ? 0 : d / dt;
			s.speed += ( v - s.speed ) * ( 1 - Math.exp( - 20 * Math.max( dt, 1e-4 ) ) );
			s.mark = 0;
			const k = THREE.MathUtils.smoothstep( s.speed, FROM, FULL );
			s.gone = k > 0 && d <= 6 ? s.gone + d : 0;
			if ( k > 0 && s.gone >= SPACING ) {

				s.gone = 0;
				const g = ghosts[ next ]; next = ( next + 1 ) % POOL;
				g.t = 0; g.k = k; g.r = r;
				g.m.position.set( x, y, z ); if ( q ) g.m.quaternion.copy( q );
				g.m.visible = true;

			}
			s.x = x; s.y = y; s.z = z;

		},

		update( dt ) {

			for ( const g of ghosts ) {

				if ( ! g.m.visible ) continue;
				g.t += dt;
				if ( g.t >= LIFE ) { g.m.visible = false; continue; }
				const f = 1 - g.t / LIFE;
				g.uLeft.value = g.k * f * 0.9;
				g.uGlow.value = g.k * f;
				g.m.scale.setScalar( g.r * ( 0.55 + 0.35 * f ) ); // (smaller as it goes: under the camera's view of her, not across it)

			}
			// (orbs not seen this frame: forgotten, so a new one doesn't count the jump from the old place as speed)
			for ( const [ key, s ] of seen ) if ( ++ s.mark > 2 ) seen.delete( key );

		}

	};

}
