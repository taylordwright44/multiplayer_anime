// Magic (the weapon wheel's fourth: game.js casts, this draws and flies them): arcane bolts thrown from the hand and a
// nova around the caster, in the cel look — solid, banded shapes brighter than white (see-through blends badly in this
// renderer: slamfx.js), no ink outlines round them (normal.w = 1, like the grass).
//
// Every spell has a wind-up, a release, an impact and an aftermath: a rune circle draws itself at her hand (a bolt) or
// on the ground under her (the nova) while she winds up; the bolt flies with a ribbon trail shedding sparks and
// bursts where it lands; the nova's circle flashes, a shockwave races out over the ground, a pillar of light stands
// and shrinks. (The idea of the timeline, the launch circle and the sparks comes from Ultra Elements' spellbook —
// github.com/IanCadle/ultra-elements, MIT — whose WebGL2 spells are realistic and heavy; these are made again here,
// small, in TSL for WebGPU, in this game's look.)
//
//   const magic = createMagic( scene, { heightAt } )
//   magic.windup( key, kind, T, where )   a circle for T s: kind 'bolt' (at the hand: where( pos, dir ) each frame)
//                                          or 'nova' (on the ground: where( pos ) once); key: whose (a new one replaces)
//   magic.bolt( { from, dir, probe, onHit, seek, kind, speed, range } )   a bolt from `from` along `dir` (unit); probe( p )
//                                          each step → a hit ({ point?, … }) or null; onHit( hit, bolt ) where it lands;
//                                          kind: 'arcane' (the bolt) or 'ice' (a lance: skills.js)
//   magic.nova( x, y, z, from )            the nova's release at (x, y, z); from: the camera ([ x, y, z ]), for its shake
//   magic.update( dt, camera ), magic.shakeCamera( camera )
//
// No hitch the first time: everything made once (pools) and drawn shrunk to nothing for the first few frames, while
// the game loads, so the shaders are built then. Double-sided, so outside the meshlet pipeline's shared buffers.

import * as THREE from 'three/webgpu';
import { Fn, uniform, uv, vec2, vec3, vec4, float, length, atan, abs, max, min, floor, fract, sin, cos, dot, step, smoothstep, mix, mrt, select, instancedDynamicBufferAttribute } from 'three/tsl';

export const BOLT = { speed: 26, range: 40, step: 0.2, turn: 4 }; // m/s, m, m (each step probed: nothing thin is passed through), rad/s (homing)
const seekV = new THREE.Vector3();
const MAX_BOLTS = 16, TRAIL = 12, SIGILS = 8, BURSTS = 8, NOVAS = 3, SPARKS = 192;
const NOVA_R = 5, NOVA_T = 0.38; // m, s: the shockwave's reach and its time to get there
const WARM = 4; // frames drawn shrunk to nothing, at the start

// the colours (linear; over 1: light)
export const WHITE = vec3( 2.3, 2.15, 2.6 ), LILAC = vec3( 1.35, 1.05, 2.4 ), VIOLET = vec3( 0.7, 0.32, 1.85 ), CYAN = vec3( 0.75, 1.7, 2.3 );
export const ICE_W = vec3( 2.1, 2.45, 2.7 ), ICE = vec3( 0.85, 1.75, 2.6 ), ICE_D = vec3( 0.28, 0.75, 1.9 ); // (ice: white, pale, deep)
const TAU = Math.PI * 2;

export const uTime = uniform( 0 );
export const noLines = () => mrt( { normal: vec4( 0, 0, 1, 1 ) } ); // (no ink outlines: game.js grade)
export const hash = ( x ) => fract( sin( x.mul( 12.9898 ) ).mul( 43758.5453 ) );
export const line = ( d, w ) => smoothstep( w, w * 0.5, abs( d ) ); // (1 on the line, 0 a width w off it)

/** a pool of n instanced sprites (as the fireflies): positions and sizes written each frame (a: xyz, size); shape( p,
 * size ) → { color, opacity } (p: −1 … 1 across the sprite) */
export function spritePool( add, n, shape ) {

	const buf = new THREE.InstancedBufferAttribute( new Float32Array( n * 4 ), 4 ); // xyz, size
	buf.setUsage( THREE.DynamicDrawUsage );
	const inst = instancedDynamicBufferAttribute( buf );
	const mat = new THREE.SpriteNodeMaterial( { alphaTest: 0.5 } );
	mat.positionNode = inst.xyz;
	mat.scaleNode = inst.w;
	const p = uv().sub( 0.5 ).mul( 2 );
	const { color, opacity } = shape( p, inst.w );
	mat.colorNode = color; mat.opacityNode = opacity;
	mat.mrtNode = noLines();
	const s = new THREE.Sprite( mat );
	s.count = n;
	add( s );
	return { s, buf, a: buf.array };

}
/** sparks: a pool of little four-pointed stars flying, slowing, falling and shrinking away, their colour from
 * `dim` (old, small) to `bright` (fresh) */
export function sparkPool( add, n, dim, bright, fall = 4 ) {

	const P = spritePool( add, n, ( p, w ) => {

		const ax = abs( p.x ), ay = abs( p.y );
		const star = min( ax.mul( 3.2 ).add( ay.mul( 0.7 ) ), ay.mul( 3.2 ).add( ax.mul( 0.7 ) ) );
		return { color: mix( dim, bright, smoothstep( 0.03, 0.16, w ) ).mul( select( length( p ).lessThan( 0.3 ), 1.3, 1 ) ), opacity: step( star, 1 ) };

	} );
	const list = Array.from( { length: n }, () => ( { p: new THREE.Vector3(), v: new THREE.Vector3(), age: 1, life: 0, size: 0 } ) );
	let next = 0;
	const pool = {
		emit( x, y, z, vx, vy, vz, size = 0.09, life = 0.45 ) {

			const s = list[ next ]; next = ( next + 1 ) % n;
			s.p.set( x, y, z ); s.v.set( vx, vy, vz ); s.age = 0; s.life = life * ( 0.7 + Math.random() * 0.6 ); s.size = size * ( 0.6 + Math.random() * 0.8 );

		},
		burst( x, y, z, k, speed, up = 1.5, size = 0.1, life = 0.45 ) {

			for ( let i = 0; i < k; i ++ ) {

				const a = Math.random() * TAU, e = ( Math.random() - 0.3 ) * 1.2, sp = speed * ( 0.5 + Math.random() * 0.7 );
				pool.emit( x, y, z, Math.cos( a ) * Math.cos( e ) * sp, Math.sin( e ) * sp + up, Math.sin( a ) * Math.cos( e ) * sp, size, life );

			}

		},
		update( dt ) {

			const a = P.a;
			for ( let i = 0; i < n; i ++ ) {

				const s = list[ i ];
				if ( s.age >= s.life ) { a[ i * 4 + 3 ] = 0; continue; }
				s.age += dt;
				s.v.multiplyScalar( Math.exp( - 4 * dt ) ); s.v.y -= fall * dt;
				s.p.addScaledVector( s.v, dt );
				a[ i * 4 ] = s.p.x; a[ i * 4 + 1 ] = s.p.y; a[ i * 4 + 2 ] = s.p.z;
				a[ i * 4 + 3 ] = s.age >= s.life ? 0 : s.size * ( 1 - ( s.age / s.life ) ** 2 );

			}
			P.buf.needsUpdate = true;

		}
	};
	return pool;

}

/** a rune circle (on a unit plane, facing +Z): an outer ring, a band of glyphs turning, an inner ring with a
 * hexagram turning the other way, a small ring in the middle — cut out (only the lines drawn) */
export function sigilMaterial() {

	const m = new THREE.MeshBasicNodeMaterial( { side: THREE.DoubleSide, alphaTest: 0.5 } );
	const p = uv().sub( 0.5 ).mul( 2 ), r = length( p ), a = atan( p.y, p.x );
	const rings = max( max( line( r.sub( 0.95 ), 0.035 ), line( r.sub( 0.69 ), 0.02 ) ), max( line( r.sub( 0.88 ), 0.012 ), line( r.sub( 0.15 ), 0.022 ) ) );
	// glyphs: 26 cells round the band, each a few strokes chosen by its hash
	const CELLS = 26, fa = a.add( uTime.mul( 0.7 ) ).div( TAU ).mul( CELLS ), cell = floor( fa ), f = fract( fa ), h = hash( cell.add( 3.1 ) );
	const rr = r.sub( 0.725 ).div( 0.13 ), inBand = step( 0, rr ).mul( step( rr, 1 ) );
	const s1 = line( f.sub( 0.3 ), 0.09 ).mul( step( 0.25, h ) );
	const s2 = line( rr.sub( 0.5 ), 0.14 ).mul( step( 0.2, f ) ).mul( step( f, 0.8 ) ).mul( step( 0.45, fract( h.mul( 7.3 ) ) ) );
	const s3 = line( f.sub( 0.68 ), 0.09 ).mul( step( rr, 0.62 ) ).mul( step( 0.4, fract( h.mul( 13.7 ) ) ) );
	const s4 = line( rr.sub( 0.15 ), 0.14 ).mul( step( 0.55, f ) ).mul( step( 0.6, fract( h.mul( 5.9 ) ) ) );
	const glyphs = max( max( s1, s2 ), max( s3, s4 ) ).mul( inBand );
	// a hexagram: two triangles in the inner ring (their edges 0.33 from the middle), turning
	const tri = ( rot ) => {

		let on = float( 0 ), inside = float( 1 );
		for ( let k = 0; k < 3; k ++ ) {

			const t = rot.add( k * TAU / 3 ), d = dot( p, vec2( cos( t ), sin( t ) ) ).sub( 0.33 );
			inside = inside.mul( step( d, 0.02 ) );
			on = max( on, line( d, 0.024 ) );

		}
		return on.mul( inside );

	};
	const spin = uTime.mul( - 0.9 );
	const star = max( tri( spin ), tri( spin.add( Math.PI / 3 ) ) ).mul( step( r, 0.68 ) );
	const shape = max( max( rings, glyphs ), star );
	m.opacityNode = shape;
	m.colorNode = select( glyphs.greaterThan( 0.5 ), CYAN, mix( LILAC, WHITE, step( r, 0.68 ).mul( 0.5 ) ) );
	m.mrtNode = noLines();
	return m;

}

/** a ring (on a unit plane facing +Z): a band from 0.8 to 1 of its radius, its edges ragged and moving */
export function ringMaterial( inner = WHITE, outer = LILAC ) {

	const m = new THREE.MeshBasicNodeMaterial( { side: THREE.DoubleSide, alphaTest: 0.5 } );
	const p = uv().sub( 0.5 ).mul( 2 ), r = length( p ), a = atan( p.y, p.x );
	const rag = sin( a.mul( 9 ).add( uTime.mul( 18 ) ) ).mul( 0.03 ).add( sin( a.mul( 23 ).sub( uTime.mul( 11 ) ) ).mul( 0.02 ) );
	m.opacityNode = step( 0.8, r.add( rag ) ).mul( step( r, 1 ) );
	m.colorNode = mix( inner, outer, smoothstep( 0.85, 0.98, r ) );
	m.mrtNode = noLines();
	return m;

}

export function createMagic( scene, { heightAt } ) {

	const add = ( o ) => { o.frustumCulled = false; o.castShadow = false; o.receiveShadow = false; scene.add( o ); return o; };
	const plane = new THREE.PlaneGeometry( 1, 1 );
	const sigilMat = sigilMaterial(), ringMat = ringMaterial();
	const glow = ( c ) => { const m = new THREE.MeshBasicNodeMaterial( { side: THREE.DoubleSide } ); m.colorNode = c; m.mrtNode = noLines(); return m; };
	const flashMat = glow( WHITE ), bandMat = glow( LILAC ), sheathMat = glow( mix( LILAC, VIOLET, uv().y ) );

	// ---- sparks and bolt heads: instanced sprites (as the fireflies), positions written each frame. A spark: a little
	// four-pointed star, white when fresh, violet as it fades (shrinking to nothing); a head: a disc in three bands
	// (white, lilac, violet) with a ragged, flickering edge; an ice lance's: a crystal (a diamond, white in pale blue)
	const sprites = ( n, shape ) => spritePool( add, n, shape );
	const sparkP = sparkPool( add, SPARKS, VIOLET, WHITE ), frostP = sparkPool( add, 96, ICE_D, ICE_W, 6 );
	const heads = sprites( MAX_BOLTS, ( p ) => {

		const d = length( p ), a = atan( p.y, p.x );
		const edge = sin( a.mul( 7 ).add( uTime.mul( 30 ) ) ).mul( 0.07 ).add( sin( a.mul( 3 ).sub( uTime.mul( 17 ) ) ).mul( 0.05 ) ).add( 0.86 );
		return { color: select( d.lessThan( 0.36 ), WHITE, select( d.lessThan( 0.62 ), LILAC, VIOLET ) ), opacity: step( d, edge ) };

	} );
	const iceHeads = sprites( MAX_BOLTS, ( p ) => {

		const d = abs( p.x ).mul( 1.7 ).add( abs( p.y ) ); // (a tall diamond)
		return { color: select( d.lessThan( 0.4 ), ICE_W, select( d.lessThan( 0.7 ), ICE, ICE_D ) ), opacity: step( d, 0.95 ) };

	} );
	const spark = ( x, y, z, vx, vy, vz, size, life ) => sparkP.emit( x, y, z, vx, vy, vz, size, life );
	const burstSparks = ( x, y, z, n, speed, up = 1.5, size = 0.1 ) => sparkP.burst( x, y, z, n, speed, up, size );
	const sparksOf = ( kind ) => ( kind === 'ice' ? frostP : sparkP );

	// ---- rune circles
	const sigils = Array.from( { length: SIGILS }, () => ( { m: add( new THREE.Mesh( plane, sigilMat ) ), key: null, kind: '', t: 0, T: 0, out: - 1, where: null, r: 1, pos: new THREE.Vector3(), dir: new THREE.Vector3() } ) );
	let sigilNext = 0;
	const up = new THREE.Vector3( 0, 1, 0 ), zAxis = new THREE.Vector3( 0, 0, 1 ), q = new THREE.Quaternion(), qs = new THREE.Quaternion();

	// ---- bolts: a head (sprite), a ribbon trail (its own strip, rebuilt each frame from where the head has been)
	const trailGeo = () => {

		const g = new THREE.BufferGeometry();
		const pos = new THREE.BufferAttribute( new Float32Array( TRAIL * 2 * 3 ), 3 ).setUsage( THREE.DynamicDrawUsage );
		const uvs = new Float32Array( TRAIL * 2 * 2 ), idx = [];
		for ( let i = 0; i < TRAIL; i ++ ) { uvs.set( [ i / ( TRAIL - 1 ), 0, i / ( TRAIL - 1 ), 1 ], i * 4 ); if ( i < TRAIL - 1 ) idx.push( i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2 ); }
		g.setAttribute( 'position', pos ); g.setAttribute( 'uv', new THREE.BufferAttribute( uvs, 2 ) ); g.setIndex( idx );
		return g;

	};
	// (the trail: white down its middle, violet at its edges, more violet toward its tail; a wavering cut along it)
	const trailMat = new THREE.MeshBasicNodeMaterial( { side: THREE.DoubleSide, alphaTest: 0.5 } );
	{

		const u = uv().x, c = abs( uv().y.sub( 0.5 ) ).mul( 2 );
		const wav = sin( u.mul( 30 ).sub( uTime.mul( 40 ) ) ).mul( 0.12 ).add( 0.88 );
		trailMat.colorNode = select( c.lessThan( float( 0.42 ).mul( float( 1 ).sub( u ) ) ), WHITE, select( c.lessThan( 0.7 ), LILAC, VIOLET ) );
		trailMat.opacityNode = step( c, wav );
		trailMat.mrtNode = noLines();

	}
	const iceTrailMat = new THREE.MeshBasicNodeMaterial( { side: THREE.DoubleSide, alphaTest: 0.5 } );
	{

		const u = uv().x, c = abs( uv().y.sub( 0.5 ) ).mul( 2 );
		iceTrailMat.colorNode = select( c.lessThan( float( 0.4 ).mul( float( 1 ).sub( u ) ) ), ICE_W, select( c.lessThan( 0.72 ), ICE, ICE_D ) );
		iceTrailMat.opacityNode = step( c, float( 1 ).sub( u.mul( 0.5 ) ) );
		iceTrailMat.mrtNode = noLines();

	}
	const bolts = Array.from( { length: MAX_BOLTS }, ( _, i ) => {

		const trails = { arcane: add( new THREE.Mesh( trailGeo(), trailMat ) ), ice: add( new THREE.Mesh( trailGeo(), iceTrailMat ) ) };
		return { i, on: false, p: new THREE.Vector3(), dir: new THREE.Vector3(), dist: 0, probe: null, onHit: null, hist: Array.from( { length: TRAIL }, () => new THREE.Vector3() ), n: 0, sparkT: 0, trails, trail: trails.arcane, kind: 'arcane', speed: BOLT.speed, range: BOLT.range, age: 0 };

	} );

	// ---- bursts (a bolt landing): a flash swelling and gone, a ring racing out (facing the camera), sparks
	const iceRingMat = ringMaterial( ICE_W, ICE ), iceFlashMat = glow( ICE_W );
	const bursts = Array.from( { length: BURSTS }, () => ( { flash: add( new THREE.Mesh( new THREE.IcosahedronGeometry( 1, 1 ), flashMat ) ), ring: add( new THREE.Mesh( plane, ringMat ) ), iceFlash: add( new THREE.Mesh( new THREE.IcosahedronGeometry( 1, 1 ), iceFlashMat ) ), iceRing: add( new THREE.Mesh( plane, iceRingMat ) ), t: 9, big: 1, p: new THREE.Vector3() } ) );
	let burstNext = 0;
	const BURST_T = 0.32;

	// ---- novas: a shockwave band over the ground, a second inside it, a pillar of light, a ring
	const bandGeo = new THREE.CylinderGeometry( 1, 1, 1, 64, 1, true ).translate( 0, 0.5, 0 );
	const novas = Array.from( { length: NOVAS }, () => ( { band: add( new THREE.Mesh( bandGeo, bandMat ) ), band2: add( new THREE.Mesh( bandGeo, flashMat ) ), pillar: add( new THREE.Mesh( bandGeo, flashMat ) ), sheath: add( new THREE.Mesh( bandGeo, sheathMat ) ), t: 9, p: new THREE.Vector3() } ) );
	let novaNext = 0;
	const shake = { t: 9, amp: 0 };

	// (warming: everything drawn shrunk to nothing for a few frames)
	let warm = WARM;
	const everything = [ ...sigils.map( ( s ) => s.m ), ...bolts.flatMap( ( b ) => [ b.trails.arcane, b.trails.ice ] ), ...bursts.flatMap( ( b ) => [ b.flash, b.ring, b.iceFlash, b.iceRing ] ), ...novas.flatMap( ( n ) => [ n.band, n.band2, n.pillar, n.sheath ] ) ];
	for ( const o of everything ) o.scale.setScalar( 1e-4 );

	const api = {

		/** a rune circle for a wind-up of T s: 'bolt' at the hand (where( pos, dir ) each frame), 'nova' on the ground
		 * under her (where( pos ) once). A new one with the same key replaces the last */
		windup( key, kind, T, where, r = null ) {

			for ( const s of sigils ) if ( s.key === key && s.out < 0 ) s.out = 0; // (the last one of theirs: away)
			const s = sigils[ sigilNext ]; sigilNext = ( sigilNext + 1 ) % SIGILS;
			Object.assign( s, { key, kind, t: 0, T: Math.max( 0.15, T ), out: - 1, where, r: r ?? ( kind === 'nova' ? NOVA_R * 0.92 : 0.36 ) } );
			if ( kind === 'nova' ) { where( s.pos ); s.pos.y = heightAt( s.pos.x, s.pos.z ) + 0.45; } // (over the grass)
			s.m.visible = true;

		},

		/** a bolt: from `from` along `dir` (unit), probed each step; lands on what probe finds (onHit), or fizzles out */
		bolt( { from, dir, probe, onHit, seek = null, kind = 'arcane', speed = BOLT.speed, range = BOLT.range, quiet = false } ) {

			const b = bolts.find( ( x ) => ! x.on ) ?? bolts.reduce( ( a, x ) => ( x.age > a.age ? x : a ) );
			if ( b.on ) b.trail.visible = false;
			b.on = true; b.p.copy( from ); b.dir.copy( dir ).normalize(); b.dist = 0; b.age = 0; b.probe = probe; b.onHit = onHit; b.seek = seek; b.n = 0; b.sparkT = 0;
			b.kind = kind; b.speed = speed; b.range = range; b.trail = b.trails[ kind ] ?? b.trails.arcane;
			for ( const h of b.hist ) h.copy( from );
			b.trail.visible = true; b.trail.scale.setScalar( 1 );
			if ( ! quiet ) sparksOf( kind ).burst( from.x, from.y, from.z, 6, 2.5, 0.5, 0.07 ); // (the release)
			return b;

		},

		/** the nova released at (x, y, z) (the circle under her flashes and goes: windup's) */
		nova( x, y, z, from = null ) {

			const n = novas[ novaNext ]; novaNext = ( novaNext + 1 ) % NOVAS;
			n.p.set( x, heightAt( x, z ), z ); n.t = 0;
			for ( const o of [ n.band, n.band2, n.pillar, n.sheath ] ) { o.position.copy( n.p ); o.visible = true; }
			for ( let i = 0; i < 36; i ++ ) {

				const a = TAU * i / 36 + Math.random() * 0.1, s = 9 + Math.random() * 4;
				spark( x + Math.cos( a ) * 0.6, n.p.y + 0.3 + Math.random() * 0.5, z + Math.sin( a ) * 0.6, Math.cos( a ) * s, 1.5 + Math.random() * 3, Math.sin( a ) * s, 0.13, 0.55 );

			}
			burstSparks( x, n.p.y + 1, z, 16, 3, 5, 0.12 );
			if ( from ) {

				const d = Math.hypot( from[ 0 ] - x, from[ 1 ] - y, from[ 2 ] - z ), k = 1 - THREE.MathUtils.smoothstep( d, 3, 20 );
				if ( k > 0.05 ) { shake.amp = Math.max( shake.amp * Math.max( 0, 1 - shake.t / 0.5 ), 0.22 * k ); shake.t = 0; }

			}

		},

		update( dt, camera ) {

			uTime.value = performance.now() / 1000; // (the patterns' clock: the page's)
			if ( warm > 0 && -- warm === 0 ) for ( const o of everything ) { o.scale.setScalar( 1 ); o.visible = false; }
			if ( warm > 0 ) return;

			// circles: drawing themselves in over the wind-up (growing, turning), a flash at the release, shrinking away
			for ( const s of sigils ) {

				if ( ! s.m.visible ) continue;
				s.t += dt;
				if ( s.out < 0 && s.t >= s.T ) s.out = 0;
				let k;
				if ( s.out >= 0 ) { s.out += dt; const o = s.out / ( s.kind === 'nova' ? 0.5 : 0.22 ); k = o < 0.25 ? 1 + 0.25 * Math.sin( o / 0.25 * Math.PI ) : 1 - THREE.MathUtils.smoothstep( o, 0.25, 1 ); if ( o >= 1 ) { s.m.visible = false; s.key = null; continue; } }
				else k = 1 - ( 1 - Math.min( 1, s.t / Math.min( s.T, 0.45 ) ) ) ** 3;
				if ( s.kind === 'bolt' ) {

					s.where?.( s.pos, s.dir );
					s.m.position.copy( s.pos ).addScaledVector( s.dir, 0.22 );
					q.setFromUnitVectors( zAxis, s.dir );
					qs.setFromAxisAngle( zAxis, s.t * 3 );
					s.m.quaternion.copy( q ).multiply( qs );

				} else {

					s.m.position.copy( s.pos );
					s.m.quaternion.setFromAxisAngle( up, s.t * 1.2 ).multiply( qs.setFromAxisAngle( new THREE.Vector3( 1, 0, 0 ), - Math.PI / 2 ) );

				}
				s.m.scale.setScalar( Math.max( 1e-4, s.r * 2 * k ) );

			}

			// bolts: on along their way, each step probed; the trail rebuilt from where the head's been
			const camPos = camera.position;
			for ( const b of bolts ) {

				const h = b.kind === 'ice' ? iceHeads.a : heads.a;
				heads.a[ b.i * 4 + 3 ] = iceHeads.a[ b.i * 4 + 3 ] = 0;
				if ( ! b.on ) continue;
				b.age += dt;
				// (homing, if it has a target (lock-on): its heading turned toward it, at most BOLT.turn rad/s)
				const tg = b.seek?.();
				if ( tg ) {

					seekV.subVectors( tg, b.p ); const d = seekV.length();
					if ( d > 1e-3 ) { seekV.divideScalar( d ); const ang = b.dir.angleTo( seekV ), k = ang > 1e-4 ? Math.min( 1, BOLT.turn * dt / ang ) : 1; b.dir.lerp( seekV, k ).normalize(); }

				}
				let travel = b.speed * dt, hit = null;
				while ( travel > 1e-6 && ! hit ) {

					const st = Math.min( BOLT.step, travel );
					b.p.addScaledVector( b.dir, st ); b.dist += st; travel -= st;
					hit = b.probe?.( b.p, b ) ?? null;
					if ( ! hit && b.dist >= b.range ) hit = { fizzle: true };

				}
				// (the trail: a point a frame, the head first)
				const last = b.hist.pop(); b.hist.unshift( last.copy( b.p ) );
				if ( hit ) { api.land( b, hit ); continue; }
				h[ b.i * 4 ] = b.p.x; h[ b.i * 4 + 1 ] = b.p.y; h[ b.i * 4 + 2 ] = b.p.z; h[ b.i * 4 + 3 ] = ( b.kind === 'ice' ? 0.44 : 0.62 ) * ( 1 + 0.12 * Math.sin( b.age * 50 ) );
				b.sparkT += dt;
				const every = b.kind === 'ice' ? 0.05 : 0.025, SP = sparksOf( b.kind );
				while ( b.sparkT > every ) { b.sparkT -= every; SP.emit( b.p.x, b.p.y, b.p.z, ( Math.random() - 0.5 ) * 2 - b.dir.x * 2, ( Math.random() - 0.2 ) * 2, ( Math.random() - 0.5 ) * 2 - b.dir.z * 2, 0.08, 0.35 ); }
				strip( b, camPos );

			}
			heads.buf.needsUpdate = true; iceHeads.buf.needsUpdate = true;

			// bursts
			for ( const b of bursts ) {

				if ( b.t > BURST_T ) continue;
				b.t += dt;
				const k = b.t / BURST_T;
				if ( k >= 1 ) { b.flash.visible = b.ring.visible = b.iceFlash.visible = b.iceRing.visible = false; continue; }
				const F = b.ice ? b.iceFlash : b.flash, R = b.ice ? b.iceRing : b.ring;
				F.scale.setScalar( Math.max( 1e-4, 0.5 * b.big * ( k < 0.2 ? k / 0.2 : 1 - THREE.MathUtils.smoothstep( k, 0.2, 0.75 ) ) ) );
				R.scale.setScalar( Math.max( 1e-4, b.big * ( 0.3 + 1.5 * ( 1 - ( 1 - k ) ** 3 ) ) ) );
				R.quaternion.copy( camera.quaternion );

			}

			// novas: the band racing out over the ground and sinking as it goes, a quicker one inside it, the pillar
			// standing and narrowing to nothing
			for ( const n of novas ) {

				if ( n.t > 1 ) continue;
				n.t += dt;
				if ( n.t > 1 ) { n.band.visible = n.band2.visible = n.pillar.visible = n.sheath.visible = false; continue; }
				const k = Math.min( 1, n.t / NOVA_T ), r = 0.4 + ( NOVA_R - 0.4 ) * ( 1 - ( 1 - k ) ** 3 );
				n.band.scale.set( r, Math.max( 1e-3, 1.3 * ( 1 - k ) ** 1.3 ), r ); n.band.visible = k < 1;
				const k2 = Math.min( 1, n.t / ( NOVA_T * 0.75 ) ), r2 = 0.3 + ( NOVA_R * 0.55 - 0.3 ) * ( 1 - ( 1 - k2 ) ** 2 );
				n.band2.scale.set( r2, Math.max( 1e-3, 0.7 * ( 1 - k2 ) ** 2 ), r2 ); n.band2.visible = k2 < 1;
				// (the pillar: a white core in a lilac sheath, shooting up and narrowing to nothing)
				const kp = Math.min( 1, n.t / 0.5 ), pr = 0.5 * ( 1 - kp ) ** 1.5 * Math.min( 1, n.t / 0.05 ), ph = 7 * ( 0.3 + 0.7 * Math.min( 1, n.t / 0.1 ) );
				n.sheath.scale.set( Math.max( 1e-3, pr ), ph, Math.max( 1e-3, pr ) ); n.sheath.visible = kp < 1;
				n.pillar.scale.set( Math.max( 1e-3, pr * 0.55 ), ph * 1.08, Math.max( 1e-3, pr * 0.55 ) ); n.pillar.visible = kp < 1;

			}

			// sparks: flying, slowing, falling a little, shrinking away
			sparkP.update( dt ); frostP.update( dt );
			shake.t += dt;

		},

		/** a bolt landing (or running out: fizzle): its burst, its onHit */
		land( b, hit ) {

			b.on = false; b.trail.visible = false;
			const P = hit.point ?? b.p, ice = b.kind === 'ice', big = ( hit.fizzle ? 0.5 : 1 ) * ( ice ? 0.7 : 1 );
			const u = bursts[ burstNext ]; burstNext = ( burstNext + 1 ) % BURSTS;
			u.flash.visible = u.ring.visible = u.iceFlash.visible = u.iceRing.visible = false;
			u.t = 0; u.big = big; u.p.copy( P ); u.ice = ice;
			const F = ice ? u.iceFlash : u.flash, R = ice ? u.iceRing : u.ring;
			F.position.copy( P ); R.position.copy( P ); F.visible = R.visible = true;
			sparksOf( b.kind ).burst( P.x, P.y, P.z, hit.fizzle ? 6 : ice ? 10 : 16, 5, 1.5, 0.1 );
			if ( ! hit.fizzle ) b.onHit?.( hit, b );

		},

		/** the camera shaken by a nova nearby (after it's placed) */
		shakeCamera( camera ) {

			if ( shake.amp <= 0 || shake.t > 0.5 ) return;
			const k = shake.amp * ( 1 - shake.t / 0.5 ) ** 2, t = shake.t * 40;
			camera.position.x += Math.sin( t * 1.3 ) * k * 0.2; camera.position.y += Math.sin( t * 1.9 + 1 ) * k * 0.3;
			camera.rotation.z += Math.sin( t * 1.1 ) * k * 0.04;

		}

	};

	// a bolt's trail: a ribbon through where its head has been, facing the camera, tapering to its tail
	const side = new THREE.Vector3(), tan = new THREE.Vector3(), toCam = new THREE.Vector3();
	function strip( b, camPos ) {

		const pos = b.trail.geometry.attributes.position, A = pos.array, H = b.hist;
		for ( let i = 0; i < TRAIL; i ++ ) {

			const P = H[ i ];
			tan.subVectors( H[ Math.max( 0, i - 1 ) ], H[ Math.min( TRAIL - 1, i + 1 ) ] );
			if ( tan.lengthSq() < 1e-8 ) tan.copy( b.dir );
			toCam.subVectors( camPos, P );
			side.crossVectors( tan, toCam ).normalize();
			const w = ( b.kind === 'ice' ? 0.15 : 0.26 ) * ( 1 - i / ( TRAIL - 1 ) ) ** 0.7;
			A[ i * 6 ] = P.x + side.x * w; A[ i * 6 + 1 ] = P.y + side.y * w; A[ i * 6 + 2 ] = P.z + side.z * w;
			A[ i * 6 + 3 ] = P.x - side.x * w; A[ i * 6 + 4 ] = P.y - side.y * w; A[ i * 6 + 5 ] = P.z - side.z * w;

		}
		pos.needsUpdate = true;

	}

	return api;

}

// ---------------------------------------------------------------- what she holds (weapons.js): an orb in her palm
// (her right click aims: game.js)
const orbMat = () => { const m = new THREE.MeshBasicNodeMaterial(); m.colorNode = WHITE; m.mrtNode = noLines(); m.name = 'Weapon'; return m; };
const moteMat = () => { const m = new THREE.MeshBasicNodeMaterial(); m.colorNode = LILAC; m.mrtNode = noLines(); m.name = 'Weapon'; return m; };

/** the orb: a bright core, three motes circling it (its own frame: weapons.js — the hand's) */
export function magicOrb() {

	const g = new THREE.Group();
	const core = new THREE.Mesh( new THREE.IcosahedronGeometry( 0.042, 2 ), orbMat() );
	const ring = new THREE.Group(), mote = new THREE.IcosahedronGeometry( 0.012, 1 ), mm = moteMat();
	for ( let i = 0; i < 3; i ++ ) { const m = new THREE.Mesh( mote, mm ); m.position.set( Math.cos( i * TAU / 3 ) * 0.085, 0, Math.sin( i * TAU / 3 ) * 0.085 ); ring.add( m ); }
	ring.rotation.z = 0.5;
	g.add( core, ring );
	g.position.y = 0.05; // (a little out from the fist's middle: in the palm, toward the fingers)
	g.traverse( ( o ) => { o.userData.glow = true; } );
	let t = 0;
	g.userData.tick = ( dt ) => { t += dt; ring.rotation.y = t * 4; core.scale.setScalar( 1 + 0.12 * Math.sin( t * 9 ) ); };
	return g;

}
