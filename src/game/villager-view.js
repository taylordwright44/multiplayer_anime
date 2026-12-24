// The villages' people as drawn (who and where: villagers.js): simple toon figures — each part of the body one
// instanced mesh for everyone, so a square full of them costs about as much as one does. Only the village the camera is
// in or near has its people out.
//
//   const vv = createVillagerView( scene, { folks, heightAt, layout, onDoor } )
//   vv.update( dt, { T, x, y, z, camera } )   T: hours since the world began; x y z: me (they look up)
//   vv.near( x, y, z, r, yaw )                the one to talk to: { folk, person, x, y, z, … } or null (yaw: the way I face)
//   vv.hold( v )                              the one I'm talking to (stands still, turned to me), or null
//   vv.headOf( v, out )                       over its head (its speech)
//
// Someone held up — talking, or me in the way — falls behind their day by that long and catches up, walking a little
// faster: elsewhere they're where the clock has them.

import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { toon } from '../engine/world.js';

const REACH = 150, POOL = 22; // (m: a village's people out within this of its edge; the most of them)
const HIP = 0.74, SHOULDER = 1.14, SEAT = 0.5;

const indexed = ( g ) => { g = g.index ? g : g.setIndex( [ ...Array( g.attributes.position.count ).keys() ] ); g.deleteAttribute( 'uv' ); return g; };
const merge = ( l ) => mergeGeometries( l.map( indexed ) );
const ball = ( r, x, y, z, sx = 1, sy = 1, sz = 1, a = 16, b = 12 ) => new THREE.SphereGeometry( r, a, b ).scale( sx, sy, sz ).translate( x, y, z );
const lathe = ( pts, n = 18 ) => indexed( new THREE.LatheGeometry( pts.map( ( [ r, y ] ) => new THREE.Vector2( r, y ) ), n ) );
const rod = ( r0, r1, h, x, y, z, n = 10 ) => new THREE.CylinderGeometry( r0, r1, h, n ).translate( x, y, z );
// (a dome: the top of a sphere, closed on itself, down to t of the way)
const dome = ( r, t, x, y, z, sx = 1, sy = 1, sz = 1 ) => new THREE.SphereGeometry( r, 18, 12, 0, Math.PI * 2, 0, Math.PI * t ).scale( sx, sy, sz ).translate( x, y, z );
const bothSides = ( g ) => { g = indexed( g ); const i = [ ...g.index.array ], n = g.attributes.position.count, pos = [ ...g.attributes.position.array ], nor = [ ...g.attributes.normal.array ], o = new THREE.BufferGeometry(); for ( let k = 0, m = i.length; k < m; k += 3 ) i.push( i[ k ] + n, i[ k + 2 ] + n, i[ k + 1 ] + n ); o.setAttribute( 'position', new THREE.Float32BufferAttribute( [ ...pos, ...pos ], 3 ) ); o.setAttribute( 'normal', new THREE.Float32BufferAttribute( [ ...nor, ...nor.map( ( v ) => - v ) ], 3 ) ); o.setIndex( i ); return o; };

// the parts: geometry in the frame of what carries it — the body (its feet at 0), the head (its middle), a leg (the
// hip), an arm (the shoulder); on: which; colour: from the person's look; when: who has it
const PARTS = {
	leg: { on: 'leg', col: ( l ) => l.low, geo: () => merge( [ rod( 0.085, 0.07, 0.6, 0, - 0.32, 0 ), ball( 0.085, 0, - 0.02, 0 ) ] ) },
	boot: { on: 'leg', col: () => 0x4a3326, geo: () => merge( [ rod( 0.078, 0.082, 0.2, 0, - 0.56, 0 ), ball( 0.09, 0, - 0.675, 0.045, 0.9, 0.72, 1.55 ) ] ) },
	tunic: { on: 'body', col: ( l ) => l.top, when: ( l ) => ! l.dress, geo: () => lathe( [ [ 0.001, 0.62 ], [ 0.2, 0.58 ], [ 0.215, 0.6 ], [ 0.185, 0.8 ], [ 0.165, 0.9 ], [ 0.185, 1.03 ], [ 0.18, 1.12 ], [ 0.12, 1.2 ], [ 0.06, 1.225 ], [ 0.001, 1.23 ] ] ).scale( 1, 1, 0.8 ) },
	dress: { on: 'body', col: ( l ) => l.top, when: ( l ) => l.dress, geo: () => lathe( [ [ 0.001, 0.2 ], [ 0.29, 0.17 ], [ 0.3, 0.2 ], [ 0.235, 0.52 ], [ 0.18, 0.78 ], [ 0.15, 0.9 ], [ 0.175, 1.03 ], [ 0.17, 1.12 ], [ 0.11, 1.2 ], [ 0.055, 1.225 ], [ 0.001, 1.23 ] ] ).scale( 1, 1, 0.84 ) },
	belt: { on: 'body', col: () => 0x3c2a20, geo: () => new THREE.TorusGeometry( 0.163, 0.022, 8, 20 ).rotateX( Math.PI / 2 ).scale( 1.03, 1.4, 0.84 ).translate( 0, 0.89, 0 ) },
	apron: { on: 'body', col: () => 0xf0e8d6, when: ( l, p ) => p.shop || p.role === 'baker', geo: () => bothSides( new THREE.CylinderGeometry( 0.178, 0.262, 0.5, 10, 1, true, - 0.75, 1.5 ).scale( 1, 1, 0.86 ).translate( 0, 0.7, 0.004 ) ) },
	arm: { on: 'arm', col: ( l ) => l.top, geo: () => merge( [ rod( 0.058, 0.066, 0.4, 0, - 0.2, 0 ), ball( 0.062, 0, 0, 0 ) ] ) },
	hand: { on: 'arm', col: ( l ) => l.skin, geo: () => ball( 0.055, 0, - 0.44, 0, 0.85, 1.15, 1 ) },
	head: { on: 'head', col: ( l ) => l.skin, geo: () => merge( [ ball( 0.185, 0, 0, 0, 0.96, 1.02, 0.95, 22, 16 ), rod( 0.055, 0.06, 0.12, 0, - 0.21, - 0.01 ), ball( 0.022, 0, - 0.02, 0.178 ), ball( 0.036, 0.178, - 0.01, 0, 0.6, 1, 0.9 ), ball( 0.036, - 0.178, - 0.01, 0, 0.6, 1, 0.9 ) ] ) },
	eyes: { on: 'head', col: () => 0x2a1d22, plain: true, geo: () => merge( [ - 1, 1 ].map( ( s ) => ball( 0.024, s * 0.068, 0, 0.163, 0.8, 1.5, 0.45, 12, 8 ) ) ) }, // (drawn at EYE up the head, shut in their sleep)
	face: { on: 'head', col: () => 0x2a1d22, plain: true, geo: () => merge( [ ...[ - 1, 1 ].flatMap( ( s ) => [ new THREE.CapsuleGeometry( 0.007, 0.042, 3, 6 ).rotateZ( Math.PI / 2 + s * 0.14 ).translate( s * 0.07, 0.078, 0.157 ) ] ), new THREE.TorusGeometry( 0.032, 0.006, 5, 10, Math.PI * 0.8 ).rotateZ( Math.PI * 1.1 ).translate( 0, - 0.058, 0.168 ) ] ) },
	short: { on: 'head', col: ( l ) => l.hair, when: ( l ) => l.style === 'short' && l.hat !== 'turban', geo: () => merge( [ dome( 0.2, 0.52, 0, 0.012, - 0.018, 1, 1.04, 1 ).rotateX( - 0.32 ) ] ) },
	long: { on: 'head', col: ( l ) => l.hair, when: ( l ) => l.style === 'long' && l.hat !== 'turban', geo: () => merge( [ dome( 0.202, 0.55, 0, 0.012, - 0.018, 1, 1.04, 1 ).rotateX( - 0.34 ), ball( 0.15, 0, - 0.12, - 0.115, 1.15, 1.55, 0.6 ), ball( 0.055, 0.165, - 0.08, 0.02, 0.7, 2.1, 0.9 ), ball( 0.055, - 0.165, - 0.08, 0.02, 0.7, 2.1, 0.9 ) ] ) },
	bun: { on: 'head', col: ( l ) => l.hair, when: ( l ) => l.style === 'bun' && l.hat !== 'turban', geo: () => merge( [ dome( 0.2, 0.53, 0, 0.012, - 0.018, 1, 1.04, 1 ).rotateX( - 0.33 ), ball( 0.085, 0, 0.1, - 0.215 ) ] ) },
	// (under a hat it would come through)
	fringe: { on: 'head', col: ( l ) => l.hair, when: ( l ) => ! l.hat, geo: () => merge( [ ball( 0.06, 0.045, 0.112, 0.128, 1.5, 0.75, 0.7 ), ball( 0.055, - 0.07, 0.11, 0.122, 1.2, 0.75, 0.7 ) ] ) },
	beard: { on: 'head', col: ( l ) => l.hair, when: ( l ) => l.beard, geo: () => merge( [ ball( 0.12, 0, - 0.125, 0.085, 1.02, 0.85, 0.8 ), ball( 0.03, 0.035, - 0.045, 0.176, 1.4, 0.55, 0.6 ), ball( 0.03, - 0.035, - 0.045, 0.176, 1.4, 0.55, 0.6 ) ] ) },
	straw: { on: 'head', col: () => 0xe6c878, when: ( l ) => l.hat === 'straw', geo: () => merge( [ bothSides( lathe( [ [ 0.17, 0.115 ], [ 0.27, 0.1 ], [ 0.36, 0.065 ] ], 22 ) ), lathe( [ [ 0.178, 0.1 ], [ 0.172, 0.18 ], [ 0.14, 0.235 ], [ 0.001, 0.25 ] ], 22 ) ] ).rotateX( - 0.08 ) },
	band: { on: 'head', col: ( l ) => l.accent, when: ( l ) => l.hat === 'straw', geo: () => indexed( new THREE.CylinderGeometry( 0.179, 0.183, 0.035, 22, 1, true ).translate( 0, 0.135, 0 ) ).rotateX( - 0.08 ) },
	turban: { on: 'head', col: ( l ) => l.accent, when: ( l ) => l.hat === 'turban', geo: () => merge( [ dome( 0.205, 0.5, 0, 0.05, - 0.01 ), new THREE.TorusGeometry( 0.17, 0.052, 10, 20 ).rotateX( Math.PI / 2 - 0.12 ).translate( 0, 0.105, 0 ), new THREE.TorusGeometry( 0.145, 0.05, 10, 20 ).rotateX( Math.PI / 2 + 0.16 ).translate( 0, 0.17, 0 ), ball( 0.03, 0, 0.13, 0.215 ) ] ) },
	kerchief: { on: 'head', col: ( l ) => l.accent, when: ( l ) => l.hat === 'scarf', geo: () => merge( [ dome( 0.212, 0.54, 0, 0.012, - 0.015, 1, 1.03, 1 ).rotateX( - 0.4 ), ball( 0.09, 0, - 0.13, - 0.17, 0.9, 1.5, 0.5 ) ] ) },
	fur: { on: 'head', col: () => 0x8d6b4d, when: ( l ) => l.hat === 'fur', geo: () => merge( [ dome( 0.212, 0.5, 0, 0.05, - 0.01, 1, 1.05, 1 ), ball( 0.065, 0.175, - 0.045, 0, 0.7, 1.7, 1 ), ball( 0.065, - 0.175, - 0.045, 0, 0.7, 1.7, 1 ) ] ) },
	trim: { on: 'head', col: () => 0xeee6d8, when: ( l ) => l.hat === 'fur', geo: () => new THREE.TorusGeometry( 0.185, 0.045, 9, 20 ).rotateX( Math.PI / 2 - 0.1 ).translate( 0, 0.09, 0 ) },
	scarf: { on: 'body', col: ( l ) => l.accent, when: ( l ) => l.scarf, geo: () => merge( [ new THREE.TorusGeometry( 0.1, 0.05, 9, 18 ).rotateX( Math.PI / 2 ).scale( 1.05, 1, 1 ).translate( 0, 1.21, 0 ), new THREE.CapsuleGeometry( 0.042, 0.2, 4, 8 ).scale( 1, 1, 0.55 ).rotateX( - 0.12 ).translate( 0.07, 1.06, 0.16 ) ] ) }
};
const EYE = 0.012;
// (the parts that throw a shadow: every one that does is drawn again for each of the sun's shadow maps)
const CASTS = new Set( [ 'leg', 'tunic', 'dress', 'arm', 'head' ] );
export const PART_NAMES = Object.keys( PARTS );

const damp = ( a, b, k, dt ) => a + ( b - a ) * ( 1 - Math.exp( - k * dt ) );
const turnTo = ( a, b, k, dt ) => a + Math.atan2( Math.sin( b - a ), Math.cos( b - a ) ) * ( 1 - Math.exp( - k * dt ) );

export function createVillagerView( scene, { folks, heightAt, layout, onDoor = null } ) {

	const meshes = {};
	const zero = new THREE.Matrix4().makeScale( 0, 0, 0 ), white = new THREE.Color( 1, 1, 1 );
	// (all made at the start, and never hidden one by one — the meshlet pipeline makes its buffers anew when what it draws
	// changes; those not out are shrunk to nothing)
	for ( const [ name, P ] of Object.entries( PARTS ) ) {

		const n = POOL * ( P.on === 'leg' || P.on === 'arm' ? 2 : 1 ), m = new THREE.InstancedMesh( indexed( P.geo() ), toon( { col: 0xffffff, rimStrength: P.plain ? 0 : 0.3 } ), n );
		for ( let i = 0; i < n; i ++ ) { m.setMatrixAt( i, zero ); m.setColorAt( i, white ); }
		m.castShadow = CASTS.has( name ); m.receiveShadow = true;
		m.frustumCulled = false; m.matrixAutoUpdate = false;
		m.name = 'villagers';
		scene.add( m );
		meshes[ name ] = m;

	}

	let folk = null, list = [], held = null;
	const c = new THREE.Color();
	const come = ( F ) => {

		for ( const v of list ) if ( v.door ) onDoor?.( v.door, 0 );
		folk = F; held = null;
		list = ! F ? [] : F.people.slice( 0, POOL ).map( ( person, i ) => {

			const doors = person.house.pieces.filter( ( p ) => p.type === 'door' ).sort( ( a, b ) => Math.hypot( a.x - person.home.out[ 0 ], a.z - person.home.out[ 1 ] ) + Math.abs( a.y - person.house.pieces[ 0 ].y ) - Math.hypot( b.x - person.home.out[ 0 ], b.z - person.home.out[ 1 ] ) - Math.abs( b.y - person.house.pieces[ 0 ].y ) );
			return { folk: F, person, i, x: 0, y: null, z: 0, yaw: 0, lag: 0, phase: i * 1.7, gait: 0, sit: 0, work: 0, talk: 0, lean: 0, look: 0, nod: 0, aside: 0, out: false, sleep: false, act: 'home', door: doors[ 0 ]?.id ?? null, ajar: 0, has: PART_NAMES.map( ( n ) => ( PARTS[ n ].when ? !! PARTS[ n ].when( person.look, person ) : true ) ) };

		} );
		for ( const [ name, P ] of Object.entries( PARTS ) ) {

			const m = meshes[ name ], two = P.on === 'leg' || P.on === 'arm';
			for ( let i = 0; i < m.count; i ++ ) m.setMatrixAt( i, zero );
			for ( const v of list ) { c.set( P.col( v.person.look, v.person ) ); if ( two ) { m.setColorAt( v.i * 2, c ); m.setColorAt( v.i * 2 + 1, c ); } else m.setColorAt( v.i, c ); }
			m.instanceMatrix.needsUpdate = m.instanceColor.needsUpdate = true;

		}

	};

	const root = new THREE.Matrix4(), body = new THREE.Matrix4(), part = new THREE.Matrix4(), L = new THREE.Matrix4(), e = new THREE.Euler(), q = new THREE.Quaternion(), p3 = new THREE.Vector3(), s3 = new THREE.Vector3(), one = new THREE.Vector3( 1, 1, 1 );
	const local = ( x, y, z, rx = 0, ry = 0, rz = 0 ) => L.compose( p3.set( x, y, z ), q.setFromEuler( e.set( rx, ry, rz, 'YXZ' ) ), one );
	const put = ( v, on, k, m ) => { PART_NAMES.forEach( ( n, j ) => { if ( PARTS[ n ].on === on ) meshes[ n ].setMatrixAt( on === 'leg' || on === 'arm' ? v.i * 2 + k : v.i, v.has[ j ] ? m : zero ); } ); };

	const draw = ( v ) => {

		const l = v.person.look, H = l.height, kid = v.person.age === 'child', t = v.phase, w = Math.sin( t ), g = v.gait;
		if ( ! v.out ) { for ( const on of [ 'body', 'head' ] ) put( v, on, 0, zero ); for ( const on of [ 'leg', 'arm' ] ) for ( const k of [ 0, 1 ] ) put( v, on, k, zero ); return; }
		const down = v.sit * ( HIP * H - SEAT ), bob = g * Math.abs( Math.cos( t ) ) * 0.035, breathe = Math.sin( v.clock * 1.7 + v.i ) * 0.006;
		if ( v.sleep ) root.compose( p3.set( v.x, v.y, v.z ), q.setFromEuler( e.set( - Math.PI / 2, v.yaw, 0, 'YXZ' ) ), s3.set( H, H, H ) );
		else root.compose( p3.set( v.x, v.y - down + bob, v.z ), q.setFromEuler( e.set( 0, v.yaw, 0, 'YXZ' ) ), s3.set( H * l.girth, H, H * l.girth ) );
		// (leaning over the work, bent about the hips)
		body.multiplyMatrices( root, local( 0, HIP, 0, v.lean, 0, g * w * 0.025 ) ).multiply( L.makeTranslation( 0, - HIP + breathe, 0 ) );
		put( v, 'body', 0, body );
		const big = kid ? 1.22 : 1.06;
		part.multiplyMatrices( body, local( 0, 1.4 + ( kid ? 0.03 : 0 ), 0.01, v.nod - v.lean * 0.4, v.look, 0 ) ).multiply( L.makeScale( big, big, big ) );
		put( v, 'head', 0, part );
		meshes.eyes.setMatrixAt( v.i, part.multiply( L.makeScale( 1, v.sleep ? 0.16 : 1, 1 ).setPosition( 0, EYE, 0 ) ) );
		for ( const k of [ 0, 1 ] ) {

			const sd = k ? 1 : - 1;
			part.multiplyMatrices( root, local( sd * 0.09, HIP, 0, - sd * w * 0.62 * g - v.sit * 1.5, 0, 0 ) );
			put( v, 'leg', k, part );
			// arms: swinging with the walk; on the knees; reaching at the work; one raised as they speak
			const busy = v.work * ( - 0.95 + Math.sin( v.clock * 4.2 + ( k ? 1.6 : 0 ) + v.i ) * 0.3 ), says = v.talk * ( k ? - 0.9 + Math.sin( v.clock * 3.1 ) * 0.28 : - 0.12 );
			part.multiplyMatrices( body, local( sd * 0.205, SHOULDER, 0, sd * w * 0.55 * g - v.sit * 0.75 + busy + says, 0, sd * ( 0.13 + v.talk * ( k ? 0.18 : 0 ) - v.work * 0.2 ) ) );
			put( v, 'arm', k, part );

		}

	};

	const spot = {};
	const REST = 600, AHEAD = 120, all = Object.values( meshes );
	let lastT = null, clock = 0, idle = 0, shown = all.length, wait = 0;
	const update = ( dt, { T, x, y, z, camera } ) => {

		dt = Math.min( dt, 0.1 );
		clock += dt;
		// the village I'm in or by
		let F = null, bd = Infinity;
		for ( const f of folks() ) { const d = Math.hypot( f.village.x - camera.position.x, f.village.z - camera.position.z ) - f.village.r; if ( d < bd ) { bd = d; F = f; } }
		const bd0 = bd;
		if ( bd > ( F === folk ? REACH + 20 : REACH ) ) F = null;
		if ( F !== folk ) { come( F ); lastT = null; }
		// (no village near: none of it drawn, once they've been out of reach a while; all of it at first, so that nothing
		// is compiled on the way into one)
		// is compiled on the way into one). Back one part at a time, from AHEAD m before they're out: showing one again
		// takes some 9 ms. All at once only if I'm suddenly there (the world loaded, a jump)
		idle = bd0 < REACH + AHEAD ? 0 : idle + 1;
		if ( idle >= REST ) { if ( shown ) for ( const m of all ) m.visible = false; shown = 0; }
		else while ( shown < all.length && ( bd0 < 40 || ++ wait >= 6 ) ) { all[ shown ++ ].visible = true; wait = 0; }
		if ( ! folk ) return;
		const dT = lastT === null ? 1 : T - lastT, jump = Math.abs( dT ) > 0.1; // (the time set, a night slept: they're simply there)
		lastT = T;
		for ( const v of list ) {

			const S = v.person, was = v.out;
			if ( jump ) v.lag = 0;
			// held up: talking to me, or me standing in their way
			const ahead = ( x - v.x ) * Math.sin( v.yaw ) + ( z - v.z ) * Math.cos( v.yaw ), off = Math.hypot( x - v.x, z - v.z ), level = v.y !== null && Math.abs( y - v.y ) < 1.5;
			const stop = held === v || ( v.act === 'walk' && level && off < 1.15 && ahead > 0.35 );
			if ( ! jump ) v.lag = stop ? v.lag + Math.max( 0, dT ) : Math.max( 0, v.lag - Math.max( 0, dT ) * 0.45 );
			folk.at( v.i, T - v.lag, spot );
			v.act = spot.act;
			const since = spot.act === 'home' ? ( v.homeFor = ( v.homeFor ?? 1 ) + Math.abs( dT ) ) : ( v.homeFor = 0 );
			v.sleep = spot.act === 'home' && !! S.bed && ( jump || since > 0.3 ) && ( v.sleep || layout.pieces.has( S.bed.id ) );
			v.out = spot.act !== 'home' || v.sleep;
			v.clock = clock;
			let px = spot.x, pz = spot.z, yaw = spot.yaw;
			if ( v.sleep ) { px = S.bed.x + Math.sin( S.bed.rot ) * 0.78; pz = S.bed.z + Math.cos( S.bed.rot ) * 0.78; yaw = S.bed.rot; }
			const fresh = jump || ! was || v.y === null || v.sleep, moved = fresh ? 0 : Math.hypot( px - v.px, pz - v.pz );
			v.px = px; v.pz = pz;
			v.x = px; v.z = pz;
			if ( v.sleep ) v.y = S.bed.y + 0.62;
			else if ( fresh || moved > 0 ) {

				// (the ground, or the floor of a house: a step up onto it at the door)
				const g = heightAt( px, pz ), top = Math.max( g, layout.surfaceAt( px, pz, g + 0.05 ), spot.at === 'home' || Math.hypot( px - S.home.out[ 0 ], pz - S.home.out[ 1 ] ) < 3 ? layout.surfaceAt( px, pz, S.house.pieces[ 0 ].y ) : - Infinity );
				v.y = fresh ? top : damp( v.y, top, 12, dt );

			} else v.y = damp( v.y, Math.max( heightAt( px, pz ), layout.surfaceAt( px, pz, v.y ) ), 12, dt );
			const speed = moved / Math.max( dt, 1e-3 );
			v.gait = damp( v.gait, spot.act === 'walk' && speed > 0.05 ? Math.min( 1, speed / 1.2 ) : 0, 10, dt );
			v.phase += Math.min( moved, 0.5 ) / ( 0.36 * S.look.height ) * 1.1;
			const talking = held === v;
			v.sit = fresh ? + ( spot.act === 'sit' ) : damp( v.sit, spot.act === 'sit' ? 1 : 0, 6, dt );
			v.work = damp( v.work, spot.act === 'work' && ! talking ? 1 : 0, 5, dt );
			v.lean = damp( v.lean, spot.act === 'work' && ! talking ? 0.32 : g3( v ) , 5, dt );
			v.talk = damp( v.talk, talking ? 1 : 0, 6, dt );
			const toMe = Math.atan2( x - v.x, z - v.z ), turn = talking && ! ( spot.act === 'sit' );
			if ( turn ) yaw = toMe;
			v.yaw = fresh ? yaw : turnTo( v.yaw, yaw, spot.act === 'walk' ? 9 : 6, dt );
			// they look at me as I come near, if I'm not behind them
			const rel = Math.atan2( Math.sin( toMe - v.yaw ), Math.cos( toMe - v.yaw ) ), sees = level && ! v.sleep && off < ( talking ? 6 : 4.5 ) && Math.abs( rel ) < 1.9;
			v.look = damp( v.look, sees ? Math.max( - 1, Math.min( 1, rel ) ) : spot.act === 'stand' ? Math.sin( clock * 0.35 + v.i * 2.1 ) * 0.35 : 0, 5, dt );
			v.nod = damp( v.nod, talking ? Math.sin( clock * 2.3 ) * 0.05 : 0, 6, dt );
			// their door, as they go through it
			if ( v.door !== null ) {

				const by = spot.act === 'walk' && Math.hypot( px - S.home.x, pz - S.home.z ) < 2.9 || spot.act === 'home' && since < 0.012;
				const k = damp( v.ajar, by ? 1 : 0, 6, dt ), r = k < 0.01 ? 0 : k > 0.99 ? 1 : k;
				if ( r !== v.ajar ) { v.ajar = r; if ( ! list.some( ( o ) => o !== v && o.door === v.door && o.ajar > r ) ) onDoor?.( v.door, r ); }

			}
			draw( v );

		}
		for ( const m of Object.values( meshes ) ) m.instanceMatrix.needsUpdate = true;

	};
	const g3 = ( v ) => v.gait * 0.05;

	const near = ( x, y, z, r = 2.3, yaw = null ) => {

		let best = null, bd = r;
		for ( const v of list ) {

			if ( ! v.out || v.sleep || Math.abs( v.y - y ) > 1.5 ) continue;
			// (behind a stall's counter: spoken to over it)
			let d = Math.hypot( v.x - x, v.z - z ) - ( v.person.shop && v.act !== 'walk' ? 0.8 : 0 );
			if ( yaw !== null ) d += 0.5 * ( 1 - Math.cos( Math.atan2( v.x - x, v.z - z ) - yaw ) );
			if ( d < bd ) { bd = d; best = v; }

		}
		return best;

	};
	const headOf = ( v, out ) => out.set( v.x, v.y - v.sit * ( HIP * v.person.look.height - SEAT ) + 1.78 * v.person.look.height, v.z );
	return { update, near, headOf, hold: ( v ) => { held = v; }, get held() { return held; }, get list() { return list; }, get folk() { return folk; }, meshes };

}
