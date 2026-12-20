// How the skills look (skills.js; game.js decides what they do): Thunderstrike's lightning, the greatsword's Fissure
// and its Crescent Wave. In the cel look of magic.js — solid, banded shapes, light brighter than white, no ink round
// the light (normal.w = 1) — and all made once, pooled, drawn shrunk to nothing for the first frames (no hitch).
//
// After Ultra Elements' spellbook (github.com/IanCadle/ultra-elements, MIT): its Fissure (earth) — a crack racing out
// along a line, the ground splitting with molten rock in it, slabs heaving up at its lips, embers, cooling and
// closing — and the shape of its lightning; made again here, small, in TSL for WebGPU, in this game's look.
//
//   const fx = createSkillFx( scene, { heightAt, chips, partGrass } )   (partGrass: world.js — the grass parted along a crack)
//   fx.thunder( x, y, z, from )        a bolt from the sky onto (x, y, z); from: the camera ([ x, y, z ]: its shake)
//   fx.fissure( x, z, dx, dz, len, from )   the ground split from (x, z) along (dx, dz) (unit) for len m
//   fx.crescent( { from, dir, speed, range, onMove } )   a blade of light flying; onMove( pos, crescent ) each step
//                                      (0.25 m): true stops it there; crescent.n: its plane's normal (what it cuts)
//   fx.blink( x, y, z ) / fx.blinkTrail( x, y, z, dx, dz )   magic's dodge (game.js): a burst where she goes and
//                                      comes back, and her mist along the way (each frame while she's gone)
//   fx.beam( key, hand, dir, to )       telekinesis (game.js): this frame, key's beam from their hand, leaving it
//                                      along dir (their aim) and bending into what they hold (to); not called: none
//   fx.orb( key, x, y, z, q, r )       the rolling orb (game.js): this frame, key's glass ball (middle, turn, radius); not
//                                      called: none
//   fx.update( dt, camera ), fx.shakeCamera( camera )

import * as THREE from 'three/webgpu';
import { uv, vec3, float, abs, sin, fract, step, smoothstep, mix, select, uniform, max, min, normalView, positionViewDirection } from 'three/tsl';
import { WHITE, LILAC, VIOLET, CYAN, uTime, noLines, sparkPool, ringMaterial } from './magic.js';
import { toon } from '../engine/world.js';

export const FISSURE = { speed: 32, hold: 2.2, sink: 0.7, width: 1.1, reach: 1.25 }; // m/s (the crack's front), s, s, m (the strip), m (each side: what it hits)
export const CRESCENT = { speed: 21, range: 15, step: 0.25, w: 3.4, d: 1.6 };
const THUNDER_T = 0.34, LEADER = 0.06, SKY = 24;
const WARM = 4, TAU = Math.PI * 2;

// the colours (linear; over 1: light)
const SKY_W = vec3( 2.6, 2.7, 3.0 ), BLUE = vec3( 0.45, 0.85, 2.6 );
const MOLTEN = vec3( 3.2, 1.7, 0.35 ), HOT = vec3( 2.2, 0.55, 0.08 ), EMBER = vec3( 0.9, 0.12, 0.02 ), CHAR = vec3( 0.06, 0.045, 0.04 ), CRUST = vec3( 0.16, 0.1, 0.08 );

export function createSkillFx( scene, { heightAt, chips = null, partGrass = null } ) {

	const add = ( o ) => { o.frustumCulled = false; o.castShadow = false; o.receiveShadow = false; scene.add( o ); return o; };
	const glow = ( c ) => { const m = new THREE.MeshBasicNodeMaterial( { side: THREE.DoubleSide } ); m.colorNode = c; m.mrtNode = noLines(); return m; };
	const plane = new THREE.PlaneGeometry( 1, 1 );
	const shake = { t: 9, amp: 0 };
	const shakeFrom = ( from, x, y, z, amp, far = 22 ) => {

		if ( ! from ) return;
		const d = Math.hypot( from[ 0 ] - x, from[ 1 ] - y, from[ 2 ] - z ), k = 1 - THREE.MathUtils.smoothstep( d, 3, far );
		if ( k > 0.05 ) { shake.amp = Math.max( shake.amp * Math.max( 0, 1 - shake.t / 0.6 ), amp * k ); shake.t = 0; }

	};
	const zapP = sparkPool( add, 128, BLUE, SKY_W, 5 ), emberP = sparkPool( add, 192, EMBER, MOLTEN, 7 ), moonP = sparkPool( add, 96, VIOLET, WHITE, 2 );

	// ---- a strip through points, facing the camera (lightning)
	const stripGeo = ( n ) => {

		const g = new THREE.BufferGeometry();
		g.setAttribute( 'position', new THREE.BufferAttribute( new Float32Array( n * 2 * 3 ), 3 ).setUsage( THREE.DynamicDrawUsage ) );
		const uvs = new Float32Array( n * 4 ), idx = [];
		for ( let i = 0; i < n; i ++ ) { uvs.set( [ i / ( n - 1 ), 0, i / ( n - 1 ), 1 ], i * 4 ); if ( i < n - 1 ) idx.push( i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2 ); }
		g.setAttribute( 'uv', new THREE.BufferAttribute( uvs, 2 ) ); g.setIndex( idx );
		return g;

	};
	const side = new THREE.Vector3(), tan = new THREE.Vector3(), toCam = new THREE.Vector3();
	const faceStrip = ( mesh, pts, n, w, camPos ) => {

		const pos = mesh.geometry.attributes.position, A = pos.array;
		for ( let i = 0; i < n; i ++ ) {

			const P = pts[ i ];
			tan.subVectors( pts[ Math.max( 0, i - 1 ) ], pts[ Math.min( n - 1, i + 1 ) ] );
			toCam.subVectors( camPos, P );
			side.crossVectors( tan, toCam ).normalize();
			const ww = w( i / ( n - 1 ) );
			A[ i * 6 ] = P.x + side.x * ww; A[ i * 6 + 1 ] = P.y + side.y * ww; A[ i * 6 + 2 ] = P.z + side.z * ww;
			A[ i * 6 + 3 ] = P.x - side.x * ww; A[ i * 6 + 4 ] = P.y - side.y * ww; A[ i * 6 + 5 ] = P.z - side.z * ww;

		}
		pos.needsUpdate = true;

	};

	// ---------------------------------------------------------------- thunder
	// a jagged channel from the sky (white in a blue sheath, flickering, re-forking), two branches off it, a dome of
	// light and a ring racing out over the ground where it lands, sparks thrown up
	const boltMat = new THREE.MeshBasicNodeMaterial( { side: THREE.DoubleSide, alphaTest: 0.5 } );
	{

		const c = abs( uv().y.sub( 0.5 ) ).mul( 2 );
		boltMat.colorNode = select( c.lessThan( 0.45 ), SKY_W, select( c.lessThan( 0.75 ), CYAN, BLUE ) );
		boltMat.opacityNode = step( c, 0.98 );
		boltMat.mrtNode = noLines();

	}
	const MAIN = 18, BR = 7;
	const domeMat = glow( SKY_W ), zapRingMat = ringMaterial( SKY_W, CYAN );
	const strikes = Array.from( { length: 3 }, () => ( {
		t: 9, p: new THREE.Vector3(), seed: 0, jagAt: - 1,
		main: add( new THREE.Mesh( stripGeo( MAIN ), boltMat ) ), b1: add( new THREE.Mesh( stripGeo( BR ), boltMat ) ), b2: add( new THREE.Mesh( stripGeo( BR ), boltMat ) ),
		dome: add( new THREE.Mesh( new THREE.SphereGeometry( 1, 20, 10, 0, TAU, 0, Math.PI / 2 ), domeMat ) ), ring: add( new THREE.Mesh( plane, zapRingMat ) ),
		pm: Array.from( { length: MAIN }, () => new THREE.Vector3() ), p1: Array.from( { length: BR }, () => new THREE.Vector3() ), p2: Array.from( { length: BR }, () => new THREE.Vector3() )
	} ) );
	let strikeNext = 0;
	// (its path: from SKY m up, a little off to one side, down to the ground point, jagged; the branches off it)
	const jag = ( S ) => {

		const { p, pm } = S, ox = ( Math.random() - 0.5 ) * 6, oz = ( Math.random() - 0.5 ) * 6;
		for ( let i = 0; i < MAIN; i ++ ) {

			const k = i / ( MAIN - 1 ), r = i === MAIN - 1 ? 0 : 0.9 * Math.sin( k * Math.PI ) + 0.25;
			pm[ i ].set( p.x + ox * ( 1 - k ) + ( Math.random() - 0.5 ) * r, p.y + SKY * ( 1 - k ), p.z + oz * ( 1 - k ) + ( Math.random() - 0.5 ) * r );

		}
		for ( const [ B, at ] of [ [ S.p1, 5 + ( Math.random() * 4 | 0 ) ], [ S.p2, 9 + ( Math.random() * 4 | 0 ) ] ] ) {

			const a = Math.random() * TAU, len = 2.5 + Math.random() * 3;
			for ( let i = 0; i < BR; i ++ ) {

				const k = i / ( BR - 1 );
				B[ i ].copy( pm[ at ] ).add( side.set( Math.cos( a ) * len * k + ( Math.random() - 0.5 ) * 0.5 * k, - len * 0.9 * k, Math.sin( a ) * len * k + ( Math.random() - 0.5 ) * 0.5 * k ) );

			}

		}

	};

	// ---------------------------------------------------------------- fissure
	// a strip over the ground along the line (its own material: how far the crack's run, how hot it still is): a
	// molten seam, meandering and jagged, in a charred rim; rock slabs heaving up beside it as the front passes; embers
	// and chips of stone thrown up; then it cools to a crust and narrows, and the slabs sink back
	const SEG = 44, SLABS = 30, FISSURES = 2;
	const crackMat = () => {

		const reveal = uniform( 0 ), heat = uniform( 1 ), len = uniform( 10 );
		const m = new THREE.MeshBasicNodeMaterial( { side: THREE.DoubleSide, alphaTest: 0.5, depthWrite: true } );
		const x = uv().x.mul( len ), y = uv().y.sub( 0.5 ).mul( 2 );
		// (the seam's line, wandering; its half-width, jagged on each side, narrowing to its tip and as it cools)
		const mid = sin( x.mul( 1.7 ) ).mul( 0.16 ).add( sin( x.mul( 4.3 ).add( 1.3 ) ).mul( 0.08 ) );
		const d = y.sub( mid );
		const jagL = sin( x.mul( 11.0 ) ).mul( 0.05 ).add( sin( x.mul( 27.0 ).add( 2.0 ) ).mul( 0.035 ) ), jagR = sin( x.mul( 13.0 ).add( 0.7 ) ).mul( 0.05 ).add( sin( x.mul( 31.0 ) ).mul( 0.035 ) );
		const tip = smoothstep( 0, 0.9, uv().x.mul( len ) ).mul( smoothstep( 0, 1.6, len.mul( reveal ).sub( x ) ) );
		const half = select( d.greaterThan( 0 ), jagR, jagL ).add( 0.2 ).mul( tip ).mul( heat.mul( 0.6 ).add( 0.4 ) );
		const ad = abs( d );
		const core = step( ad, half.mul( 0.45 ) ), seam = step( ad, half ), rim = step( ad, half.add( 0.22 ).mul( step( 0.02, tip ) ) );
		const pulse = sin( x.mul( 3.0 ).sub( uTime.mul( 4.0 ) ) ).mul( 0.15 ).add( 0.85 );
		const molten = mix( CRUST, select( core.greaterThan( 0.5 ), MOLTEN.mul( pulse ), HOT ), smoothstep( 0.05, 0.6, heat ) );
		m.colorNode = select( seam.greaterThan( 0.5 ), molten, mix( CHAR, EMBER.mul( 0.6 ), smoothstep( 0.5, 1, heat ).mul( 0.4 ) ) );
		m.opacityNode = max( seam, rim ).mul( step( x, len.mul( reveal ) ) );
		m.mrtNode = noLines();
		m.polygonOffset = true; m.polygonOffsetFactor = - 2; m.polygonOffsetUnits = - 2;
		return { m, reveal, heat, len };

	};
	const crackGeo = () => {

		const g = new THREE.BufferGeometry();
		g.setAttribute( 'position', new THREE.BufferAttribute( new Float32Array( ( SEG + 1 ) * 2 * 3 ), 3 ).setUsage( THREE.DynamicDrawUsage ) );
		const uvs = new Float32Array( ( SEG + 1 ) * 4 ), idx = [];
		for ( let i = 0; i <= SEG; i ++ ) { uvs.set( [ i / SEG, 0, i / SEG, 1 ], i * 4 ); if ( i < SEG ) idx.push( i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3 ); }
		g.setAttribute( 'uv', new THREE.BufferAttribute( uvs, 2 ) ); g.setIndex( idx );
		return g;

	};
	// (a slab: a five-sided spike, its foot at 0, leaning out)
	const slabGeo = new THREE.ConeGeometry( 0.5, 1, 5, 1 ).translate( 0, 0.5, 0 );
	slabGeo.scale( 1, 1, 0.55 );
	const slabMesh = new THREE.InstancedMesh( slabGeo, toon( { col: 0x9a8a78, rimStrength: 0.3 } ), FISSURES * SLABS );
	slabMesh.castShadow = true; slabMesh.receiveShadow = true; slabMesh.frustumCulled = false;
	scene.add( slabMesh );
	const ZERO = new THREE.Matrix4().makeScale( 0, 0, 0 );
	for ( let i = 0; i < FISSURES * SLABS; i ++ ) slabMesh.setMatrixAt( i, ZERO );
	const fissures = Array.from( { length: FISSURES }, ( _, fi ) => {

		const C = crackMat();
		return { fi, on: false, t: 0, x: 0, z: 0, dx: 0, dz: 1, len: 10, mesh: add( new THREE.Mesh( crackGeo(), C.m ) ), C, slabs: Array.from( { length: SLABS }, () => ( { s: 0, off: 0, h: 1, w: 0.5, lean: 0, yaw: 0, y: 0, born: false } ) ), emberT: 0, front: 0 };

	} );
	let fissureNext = 0;
	const m4 = new THREE.Matrix4(), qq = new THREE.Quaternion(), e3 = new THREE.Euler(), sc = new THREE.Vector3(), ps = new THREE.Vector3();

	// ---------------------------------------------------------------- crescent
	// a crescent of light lying flat, its bright edge ahead: white on the edge, lilac, violet toward its horns
	const moonMat = new THREE.MeshBasicNodeMaterial( { side: THREE.DoubleSide, alphaTest: 0.5 } );
	{

		const p = uv().sub( 0.5 ).mul( 2 ); // (x across, y ahead)
		const outer = p.x.mul( p.x ).add( p.y.add( 0.35 ).mul( p.y.add( 0.35 ) ).mul( 1.9 ) ), inner = p.x.mul( p.x ).mul( 1.15 ).add( p.y.add( 0.78 ).mul( p.y.add( 0.78 ) ).mul( 1.9 ) );
		const shape = step( outer, 1 ).mul( step( 1, inner ) );
		const edge = float( 1 ).sub( outer ); // (0 at the bright edge)
		const flick = sin( p.x.mul( 9 ).add( uTime.mul( 25 ) ) ).mul( 0.04 );
		moonMat.colorNode = select( edge.lessThan( float( 0.22 ).add( flick ) ), WHITE, select( edge.lessThan( 0.45 ), LILAC, VIOLET ) );
		moonMat.opacityNode = shape.mul( step( abs( p.x ), min( float( 0.98 ), p.y.add( 1.1 ) ) ) );
		moonMat.mrtNode = noLines();

	}
	const moons = Array.from( { length: 3 }, () => ( { on: false, m: add( new THREE.Mesh( plane, moonMat ) ), p: new THREE.Vector3(), dir: new THREE.Vector3(), n: new THREE.Vector3(), q: new THREE.Quaternion(), dist: 0, speed: 0, range: 0, onMove: null, age: 0, out: - 1, roll: 0, sparkT: 0 } ) );
	let moonNext = 0;

	// ---------------------------------------------------------------- blink (magic's dodge)
	// she bursts into light and motes and is gone, a mist of them streams along where she goes, and she bursts out of
	// it: a flash swelling and gone at each end, motes flung out
	const blinkFlashMat = glow( mix( WHITE, LILAC, uv().y ) );
	const flashes = Array.from( { length: 4 }, () => ( { m: add( new THREE.Mesh( new THREE.IcosahedronGeometry( 1, 2 ), blinkFlashMat ) ), t: 9 } ) );
	let flashNext = 0;
	const FLASH_T = 0.22;

	// ---------------------------------------------------------------- telekinesis's beam
	// as a physics gun's: a curve out of the hand the way they aim, bent into what they hold (it trails behind as it
	// moves), white in a violet sheath, pulses running down it to the thing; a glow in the hand and round the thing
	const BEAM = 26;
	const beamMat = new THREE.MeshBasicNodeMaterial( { side: THREE.DoubleSide, alphaTest: 0.5 } );
	{

		const c = abs( uv().y.sub( 0.5 ) ).mul( 2 ), pulse = smoothstep( 0.55, 1, fract( uv().x.mul( 5 ).sub( uTime.mul( 2.6 ) ) ) );
		beamMat.colorNode = select( c.lessThan( float( 0.3 ).add( pulse.mul( 0.25 ) ) ), WHITE, mix( VIOLET, LILAC, pulse ) );
		beamMat.opacityNode = step( c, float( 0.7 ).add( pulse.mul( 0.3 ) ) );
		beamMat.mrtNode = noLines();

	}
	const beamGlowMat = glow( mix( LILAC, WHITE, uv().y ) );
	const beams = Array.from( { length: 4 }, () => ( {
		key: null, seen: false, strip: add( new THREE.Mesh( stripGeo( BEAM ), beamMat ) ),
		hand: add( new THREE.Mesh( new THREE.IcosahedronGeometry( 1, 1 ), beamGlowMat ) ), end: add( new THREE.Mesh( new THREE.IcosahedronGeometry( 1, 1 ), beamGlowMat ) ),
		pts: Array.from( { length: BEAM }, () => new THREE.Vector3() ), from: new THREE.Vector3(), dir: new THREE.Vector3(), to: new THREE.Vector3()
	} ) );
	const bz = new THREE.Vector3();

	// ---------------------------------------------------------------- the rolling orb
	// a ball of glass round her: cut out (nothing here is see-through), so its lines — meridians and rings, turning as
	// it rolls — and its rim, where it's edge-on, glowing; the rest of it isn't there. Both faces: the far side's lines
	// seen through it too
	const orbMat = new THREE.MeshBasicNodeMaterial( { side: THREE.DoubleSide, alphaTest: 0.5 } );
	{

		const u = uv(), lon = abs( fract( u.x.mul( 12 ) ).sub( 0.5 ) ).mul( 2 ), lat = abs( fract( u.y.mul( 7 ) ).sub( 0.5 ) ).mul( 2 );
		const grid = max( step( 0.93, lon ), step( 0.9, lat ) );
		const rim = smoothstep( 0.72, 0.8, float( 1 ).sub( abs( normalView.dot( positionViewDirection ) ) ) );
		orbMat.colorNode = mix( mix( CYAN, LILAC, u.y ), WHITE, rim.mul( 0.6 ) );
		orbMat.opacityNode = max( grid, rim );
		orbMat.mrtNode = noLines();

	}
	const orbGeo = new THREE.SphereGeometry( 1, 36, 18 );
	const orbs = Array.from( { length: 4 }, () => ( { key: null, seen: false, m: add( new THREE.Mesh( orbGeo, orbMat ) ) } ) );

	// (warming)
	let warm = WARM;
	const everything = [ ...orbs.map( ( o ) => o.m ), ...beams.flatMap( ( b ) => [ b.strip, b.hand, b.end ] ), ...flashes.map( ( f ) => f.m ), ...strikes.flatMap( ( S ) => [ S.main, S.b1, S.b2, S.dome, S.ring ] ), ...fissures.map( ( f ) => f.mesh ), ...moons.map( ( c ) => c.m ) ];
	for ( const o of everything ) o.scale.setScalar( 1e-4 );

	const api = {

		thunder( x, y, z, from = null ) {

			const S = strikes[ strikeNext ]; strikeNext = ( strikeNext + 1 ) % strikes.length;
			S.t = 0; S.p.set( x, heightAt( x, z ) > y - 1 ? Math.max( y, heightAt( x, z ) ) : y, z ); S.jagAt = 0;
			jag( S );
			for ( const o of [ S.main, S.b1, S.b2, S.dome, S.ring ] ) o.visible = true;
			S.dome.position.copy( S.p ); S.ring.position.copy( S.p ).y += 0.15;
			S.ring.quaternion.setFromAxisAngle( new THREE.Vector3( 1, 0, 0 ), - Math.PI / 2 );
			S.hit = false; S.from = from;

		},

		fissure( x, z, dx, dz, len = 10, from = null ) {

			const f = fissures[ fissureNext ]; fissureNext = ( fissureNext + 1 ) % FISSURES;
			Object.assign( f, { on: true, t: 0, x, z, dx, dz, len, front: 0, emberT: 0 } );
			f.C.len.value = len; f.C.reveal.value = 0; f.C.heat.value = 1;
			// (the strip over the ground: its points following the ground, a little above it)
			const A = f.mesh.geometry.attributes.position.array, nx = - dz, nz = dx, W = FISSURE.width / 2;
			for ( let i = 0; i <= SEG; i ++ ) {

				const s = len * i / SEG;
				for ( let j = 0; j < 2; j ++ ) {

					const o = j ? W : - W, px = x + dx * s + nx * o, pz = z + dz * s + nz * o;
					A.set( [ px, heightAt( px, pz ) + 0.05, pz ], ( i * 2 + j ) * 3 );

				}

			}
			f.mesh.geometry.attributes.position.needsUpdate = true;
			f.mesh.visible = true; f.mesh.scale.setScalar( 1 );
			// (the slabs: in pairs along it, either side, leaning out, sized at random, bigger toward its middle)
			for ( let i = 0; i < SLABS; i ++ ) {

				const L = f.slabs[ i ], k = ( ( i >> 1 ) + 0.5 + ( Math.random() - 0.5 ) * 0.6 ) / ( SLABS / 2 ), sd = i & 1 ? 1 : - 1;
				L.s = Math.min( len - 0.3, k * len ); L.off = sd * ( 0.42 + Math.random() * 0.35 );
				const mid = Math.sin( Math.PI * Math.min( 1, L.s / len ) ) * 0.5 + 0.5;
				L.h = ( 0.85 + Math.random() * 0.9 ) * mid; L.w = 0.55 + Math.random() * 0.45; L.lean = sd * ( 0.3 + Math.random() * 0.45 ); L.yaw = ( Math.random() - 0.5 ) * 0.8;
				const px = x + dx * L.s + nx * L.off, pz = z + dz * L.s + nz * L.off;
				L.x = px; L.z = pz; L.y = heightAt( px, pz ); L.born = false;

			}
			shakeFrom( from, x + dx * len * 0.3, heightAt( x, z ), z + dz * len * 0.3, 0.3, 26 );

		},

		crescent( { from, dir, speed = CRESCENT.speed, range = CRESCENT.range, onMove = null, roll = 0.2 } ) {

			const c = moons.find( ( x ) => ! x.on ) ?? moons[ moonNext ]; moonNext = ( moonNext + 1 ) % moons.length;
			Object.assign( c, { on: true, dist: 0, speed, range, onMove, age: 0, out: - 1, roll, sparkT: 0 } );
			c.p.copy( from ); c.dir.copy( dir ); c.dir.y = 0; c.dir.normalize();
			// (its plane: x across the way it flies, its bright edge ahead and up — leaning back, so it's seen from
			// behind her, not edge-on; rolled a little, as the swing went)
			qq.setFromEuler( e3.set( - 0.62, Math.atan2( c.dir.x, c.dir.z ) + Math.PI, 0, 'YXZ' ) );
			c.q.setFromAxisAngle( c.dir, c.roll ).multiply( qq );
			c.n.set( 0, 0, 1 ).applyQuaternion( c.q );
			c.m.visible = true;
			moonP.burst( from.x, from.y, from.z, 12, 3, 0.5, 0.1 );
			return c;

		},

		blink( x, y, z ) {

			const f = flashes[ flashNext ]; flashNext = ( flashNext + 1 ) % flashes.length;
			f.t = 0; f.m.position.set( x, y + 0.95, z ); f.m.visible = true;
			moonP.burst( x, y + 0.9, z, 26, 5, 1, 0.12 );
			for ( let i = 0; i < 14; i ++ ) moonP.emit( x + ( Math.random() - 0.5 ) * 0.5, y + Math.random() * 1.7, z + ( Math.random() - 0.5 ) * 0.5, ( Math.random() - 0.5 ) * 1.5, Math.random() * 1.5, ( Math.random() - 0.5 ) * 1.5, 0.1, 0.6 );

		},
		orb( key, x, y, z, q, r ) {

			const o = orbs.find( ( b ) => b.key === key ) ?? orbs.find( ( b ) => b.key === null );
			if ( ! o ) return;
			o.key = key; o.seen = true;
			o.m.position.set( x, y, z ); o.m.quaternion.copy( q ); o.m.scale.setScalar( r );

		},
		beam( key, hand, dir, to ) {

			const b = beams.find( ( q ) => q.key === key ) ?? beams.find( ( q ) => q.key === null );
			if ( ! b ) return;
			b.key = key; b.seen = true;
			b.from.copy( hand ); b.dir.copy( dir ).normalize(); b.to.copy( to );

		},
		blinkTrail( x, y, z, dx = 0, dz = 0 ) {

			for ( let i = 0; i < 5; i ++ ) moonP.emit( x + ( Math.random() - 0.5 ) * 0.45, y + 0.15 + Math.random() * 1.55, z + ( Math.random() - 0.5 ) * 0.45, - dx * 2 + ( Math.random() - 0.5 ), Math.random() * 0.8, - dz * 2 + ( Math.random() - 0.5 ), 0.11, 0.45 );

		},

		update( dt, camera ) {

			if ( warm > 0 && -- warm === 0 ) for ( const o of everything ) { o.scale.setScalar( 1 ); o.visible = false; }
			if ( warm > 0 ) return;
			const camPos = camera.position;
			for ( const o of orbs ) { o.m.visible = o.seen; if ( ! o.seen ) o.key = null; o.seen = false; }
			for ( const b of beams ) {

				const on = b.seen && warm === 0;
				b.strip.visible = b.hand.visible = b.end.visible = on;
				if ( ! on ) { b.key = null; continue; }
				b.seen = false;
				// (a quadratic curve: out of the hand along the aim, half the way, then round into the thing)
				const L = b.from.distanceTo( b.to );
				bz.copy( b.from ).addScaledVector( b.dir, L * 0.55 );
				for ( let i = 0; i < BEAM; i ++ ) {

					const t = i / ( BEAM - 1 ), u = 1 - t, wob = Math.sin( t * 9 - performance.now() / 70 ) * 0.04 * Math.sin( t * Math.PI );
					b.pts[ i ].set( u * u * b.from.x + 2 * u * t * bz.x + t * t * b.to.x, u * u * b.from.y + 2 * u * t * bz.y + t * t * b.to.y + wob, u * u * b.from.z + 2 * u * t * bz.z + t * t * b.to.z );

				}
				faceStrip( b.strip, b.pts, BEAM, ( k ) => 0.035 + 0.045 * Math.sin( k * Math.PI ) + 0.02 * k, camPos );
				const pulse = 1 + 0.15 * Math.sin( performance.now() / 60 );
				b.hand.position.copy( b.from ); b.hand.scale.setScalar( 0.09 * pulse );
				b.end.position.copy( b.to ); b.end.scale.setScalar( 0.16 * pulse );
				if ( Math.random() < dt * 30 ) {

					const p = b.pts[ ( Math.random() * BEAM ) | 0 ];
					moonP.emit( p.x, p.y, p.z, ( Math.random() - 0.5 ) * 0.6, Math.random() * 0.5, ( Math.random() - 0.5 ) * 0.6, 0.06, 0.35 );

				}
				if ( Math.random() < dt * 14 ) moonP.emit( b.to.x + ( Math.random() - 0.5 ) * 0.6, b.to.y + ( Math.random() - 0.5 ) * 0.6, b.to.z + ( Math.random() - 0.5 ) * 0.6, 0, 0.4, 0, 0.08, 0.5 );

			}
			for ( const f of flashes ) {

				if ( f.t > FLASH_T ) continue;
				f.t += dt;
				const k = f.t / FLASH_T;
				f.m.visible = k < 1;
				f.m.scale.set( 0.55, 1.1, 0.55 ).multiplyScalar( Math.max( 1e-4, k < 0.25 ? k / 0.25 : 1 - THREE.MathUtils.smoothstep( k, 0.25, 1 ) ) );

			}

			// thunder: the leader down from the sky, then the channel flickering (re-forked twice), the dome and ring
			for ( const S of strikes ) {

				if ( S.t > THUNDER_T + 0.3 ) continue;
				S.t += dt;
				const t = S.t;
				if ( t > THUNDER_T + 0.3 ) { for ( const o of [ S.main, S.b1, S.b2, S.dome, S.ring ] ) o.visible = false; continue; }
				if ( ( S.jagAt === 0 && t > 0.13 ) || ( S.jagAt === 1 && t > 0.22 ) ) { S.jagAt ++; jag( S ); }
				const on = t < THUNDER_T;
				S.main.visible = S.b1.visible = S.b2.visible = on;
				if ( on ) {

					const lead = Math.min( 1, t / LEADER ), flick = 0.75 + 0.25 * Math.sin( t * 90 ), fade = 1 - THREE.MathUtils.smoothstep( t, THUNDER_T * 0.6, THUNDER_T );
					const wMain = 0.32 * flick * Math.max( 0.15, fade );
					faceStrip( S.main, S.pm, MAIN, ( k ) => ( k <= lead ? wMain * ( 0.6 + 0.4 * k ) : 0 ), camPos );
					const bOn = lead >= 1 && t > LEADER + 0.02;
					faceStrip( S.b1, S.p1, BR, ( k ) => ( bOn ? 0.12 * flick * fade * ( 1 - k ) : 0 ), camPos );
					faceStrip( S.b2, S.p2, BR, ( k ) => ( bOn ? 0.1 * flick * fade * ( 1 - k ) : 0 ), camPos );

				}
				if ( t >= LEADER && ! S.hit ) {

					S.hit = true;
					zapP.burst( S.p.x, S.p.y + 0.2, S.p.z, 34, 9, 3, 0.14, 0.6 );
					chips?.( S.p.x, S.p.y + 0.15, S.p.z, 'stone', 6, 0.12, 4 );
					shakeFrom( S.from, S.p.x, S.p.y, S.p.z, 0.35 );

				}
				const k = Math.max( 0, t - LEADER ) / 0.5;
				const dk = k < 0.12 ? k / 0.12 : 1 - THREE.MathUtils.smoothstep( k, 0.12, 0.6 );
				S.dome.visible = t >= LEADER && dk > 0.01; S.dome.scale.set( 1.6 * dk, 2.2 * dk, 1.6 * dk ).addScalar( 1e-4 );
				S.ring.visible = t >= LEADER && k < 1; S.ring.scale.setScalar( Math.max( 1e-4, 0.6 + 6 * ( 1 - ( 1 - Math.min( 1, k ) ) ** 3 ) ) );

			}

			// fissures: the front racing out, the slabs it passes heaving up (an overshoot), embers along it; holding,
			// cooling; the slabs sinking back and the crack closing
			for ( const f of fissures ) {

				if ( ! f.on ) continue;
				f.t += dt;
				const run = f.len / FISSURE.speed, end = run + FISSURE.hold + FISSURE.sink;
				if ( f.t > end ) { f.on = false; f.mesh.visible = false; partGrass?.( f.fi, 0, 0, 0, 0, 0 ); for ( let i = 0; i < SLABS; i ++ ) slabMesh.setMatrixAt( f.fi * SLABS + i, ZERO ); continue; }
				const front = Math.min( f.len, f.t * FISSURE.speed );
				// (the grass parted along it as it opens, back as it closes)
				partGrass?.( f.fi, f.x, f.z, f.x + f.dx * front, f.z + f.dz * front, 1.9 * ( 1 - THREE.MathUtils.smoothstep( f.t, end - FISSURE.sink - 0.3, end ) ) );
				f.C.reveal.value = Math.min( 1, front / f.len + 0.02 );
				const cool = THREE.MathUtils.smoothstep( f.t, run + 0.4, end );
				f.C.heat.value = 1 - cool;
				// (embers: thick at the front as it runs, then spat here and there while it's hot)
				f.emberT += dt;
				const rate = f.t < run ? 0.006 : 0.05 / Math.max( 0.05, 1 - cool );
				while ( f.emberT > rate ) {

					f.emberT -= rate;
					const s = f.t < run ? front - Math.random() * 1.2 : Math.random() * f.len, px = f.x + f.dx * s, pz = f.z + f.dz * s;
					emberP.emit( px + ( Math.random() - 0.5 ) * 0.4, heightAt( px, pz ) + 0.1, pz + ( Math.random() - 0.5 ) * 0.4, ( Math.random() - 0.5 ) * 2.5, 3 + Math.random() * 5, ( Math.random() - 0.5 ) * 2.5, 0.12, 0.8 );

				}
				for ( let i = 0; i < SLABS; i ++ ) {

					const L = f.slabs[ i ];
					const born = ( front - L.s ) / FISSURE.speed; // (s since the front passed it)
					let k = 0;
					if ( born > 0 ) {

						if ( ! L.born ) { L.born = true; chips?.( L.x, L.y + 0.2, L.z, 'stone', 2, 0.14, 3.5 ); }
						const r = Math.min( 1, born / 0.14 );
						k = r < 1 ? r * ( 1.25 - 0.25 * r ) : 1 + 0.08 * Math.exp( - ( born - 0.14 ) * 12 ) * Math.sin( ( born - 0.14 ) * 40 );
						k *= 1 - THREE.MathUtils.smoothstep( f.t, end - FISSURE.sink, end );

					}
					if ( k <= 0.001 ) { slabMesh.setMatrixAt( f.fi * SLABS + i, ZERO ); continue; }
					const yaw = Math.atan2( f.dx, f.dz ) + L.yaw;
					qq.setFromEuler( e3.set( 0, yaw, L.lean * Math.min( 1, k ), 'YXZ' ) );
					ps.set( L.x, L.y - 0.25 - L.h * 0.35 * ( 1 - Math.min( 1, k ) ), L.z );
					sc.set( L.w, L.h * 1.3 * Math.max( 0.01, k ), L.w );
					slabMesh.setMatrixAt( f.fi * SLABS + i, m4.compose( ps, qq, sc ) );

				}

			}
			slabMesh.instanceMatrix.needsUpdate = true;

			// crescents: flying flat over the ground (kept about chest high over it), each step told to game.js (what
			// it cuts; a wall stops it); at its end, or stopped, swelling a moment and gone
			for ( const c of moons ) {

				if ( ! c.on ) continue;
				c.age += dt;
				if ( c.out < 0 ) {

					let travel = c.speed * dt;
					while ( travel > 1e-6 && c.out < 0 ) {

						const st = Math.min( CRESCENT.step, travel );
						c.p.addScaledVector( c.dir, st ); c.dist += st; travel -= st;
						const g = heightAt( c.p.x, c.p.z ) + 0.9;
						c.p.y += ( Math.max( g, Math.min( c.p.y, g + 0.6 ) ) - c.p.y ) * 0.35;
						if ( c.onMove?.( c.p, c ) === true || c.dist >= c.range ) { c.out = 0; moonP.burst( c.p.x, c.p.y, c.p.z, 16, 4, 1, 0.12 ); }

					}
					c.sparkT += dt;
					while ( c.sparkT > 0.02 ) {

						c.sparkT -= 0.02;
						const a = ( Math.random() - 0.5 ) * CRESCENT.w * 0.9;
						moonP.emit( c.p.x - c.dir.z * a, c.p.y + ( Math.random() - 0.5 ) * 0.2, c.p.z + c.dir.x * a, ( Math.random() - 0.5 ), Math.random(), ( Math.random() - 0.5 ), 0.08, 0.35 );

					}

				} else c.out += dt;
				const grow = Math.min( 1, c.age / 0.08 ), gone = c.out < 0 ? 1 : 1 - Math.min( 1, c.out / 0.12 );
				if ( gone <= 0 ) { c.on = false; c.m.visible = false; continue; }
				c.m.position.copy( c.p );
				c.m.quaternion.copy( c.q );
				c.m.scale.set( CRESCENT.w * grow * ( 1 + ( 1 - gone ) * 0.4 ), CRESCENT.d * grow * gone, 1 );

			}

			zapP.update( dt ); emberP.update( dt ); moonP.update( dt );
			shake.t += dt;

		},

		shakeCamera( camera ) {

			if ( shake.amp <= 0 || shake.t > 0.6 ) return;
			const k = shake.amp * ( 1 - shake.t / 0.6 ) ** 2, t = shake.t * 40;
			camera.position.x += Math.sin( t * 1.3 ) * k * 0.2; camera.position.y += Math.sin( t * 1.9 + 1 ) * k * 0.3;
			camera.rotation.z += Math.sin( t * 1.1 ) * k * 0.04;

		}

	};
	return api;

}
