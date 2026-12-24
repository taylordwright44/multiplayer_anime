// Rapier physics for the shared simulation (optional: sim.js loads it only for a world with physics on).
// Every player keeps the same bodies; only the authority steps them. The others copy the authority's states into
// theirs (snapshots), so whoever takes over next steps on from exactly there.
//
// The ground: the terrain as heightfield tiles (TILE m square, 1 m spacing) around the players and every body, with
// the tree and rock colliders (world.obstacles: x, z, radius) as cylinders. Players are kinematic capsules: they push.

// (Rapier — 1.7 MB gzipped with its WebAssembly inlined — is loaded with the first world, not with the menu)
import { obstacleIndex } from '../engine/scatter.js';
import { createStatics } from './statics.js';

let RAPIER = null;

const TILE = 32, RES = 1; // m, m per height sample
const PLAYER_REACH = 24; // m: tiles kept around each player
const GRAVITY = - 16; // (the player's own jump uses 16 m/s²: things fall alike)
// rolling resistance (Rapier has none: a ball on a slope rolls on for ever): a ball on the ground loses this much speed
// as a share of gravity — enough to hold it still on a slope up to atan( k ): bare ground ~1°, thick grass ~4° (steeper:
// it rolls on down, slower). A full punch on flat thick grass: ~4 m
const ROLL_BARE = 0.02, ROLL_GRASS = 0.05;

let ready = null;
/** the Rapier module, once initPhysics has loaded it (null before) */
export const rapier = () => RAPIER;
export const initPhysics = () => ( ready ??= import( '@dimforge/rapier3d-compat' ).then( async ( m ) => { RAPIER = m.default; await RAPIER.init(); warmUp(); } ) );

// Rapier's first step in a page costs ~55 ms (its WebAssembly compiled on first use; later ones: < 1 ms, any world).
// Paid here, while loading, with a throwaway world — not by the first punch of a player who doesn't run the world
function warmUp() {

	const w = new RAPIER.World( { x: 0, y: GRAVITY, z: 0 } );
	w.createCollider( RAPIER.ColliderDesc.heightfield( 4, 4, new Float32Array( 25 ), { x: 4, y: 1, z: 4 } ) );
	w.createCollider( RAPIER.ColliderDesc.cylinder( 1, 0.3 ).setTranslation( 1, 1, 1 ) );
	w.createCollider( RAPIER.ColliderDesc.capsule( 0.45, 0.35 ), w.createRigidBody( RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation( - 1, 1, 0 ) ) );
	for ( let i = 0; i < 2; i ++ ) w.createCollider( ( i ? RAPIER.ColliderDesc.ball( 0.3 ) : RAPIER.ColliderDesc.cuboid( 0.3, 0.3, 0.3 ) ).setDensity( 50 ), w.createRigidBody( RAPIER.RigidBodyDesc.dynamic().setCcdEnabled( true ).setTranslation( i, 0.5, 0 ) ) );
	for ( let i = 0; i < 3; i ++ ) w.step();
	w.free();

}

/**
 * @param {Object} ground — { heightAt( x, z ), trunks: [ [ x, z, r ] ] or an index (scatter.js), sea, grassAt( x, z ) (0–1, optional) }
 */
export function createPhysics( ground ) {

	const world = new RAPIER.World( { x: 0, y: GRAVITY, z: 0 } );
	world.timestep = 1 / 60;
	const tiles = new Map(); // key → { collider, trunks: [ colliders ], used }
	const bodies = new Map(); // id → rapier body
	const players = new Map(); // id → { body, collider, seen }
	const owners = new Map(); // collider handle → body id (the shared bodies' colliders: who touches whom)

	// trunks by tile: the world's index (scatter.js: made where asked for) or, a plain list, one of its own
	const trunkIndex = obstacleIndex( ground.trunks ?? [] );
	const trunksIn = ( i, j ) => trunkIndex.inRect( i * TILE, j * TILE, ( i + 1 ) * TILE, ( j + 1 ) * TILE );

	function key( i, j ) { return i * 100003 + j; }

	function buildTile( i, j ) {

		const n = TILE / RES; // subdivisions
		const h = new Float32Array( ( n + 1 ) * ( n + 1 ) );
		const x0 = i * TILE, z0 = j * TILE;
		// column-major: columns along x, rows along z (checked against Rapier 0.21: a ray probe)
		for ( let c = 0; c <= n; c ++ ) for ( let r = 0; r <= n; r ++ ) h[ c * ( n + 1 ) + r ] = ground.heightAt( x0 + c * RES, z0 + r * RES );
		// (with ice in it: no catching on the edges between its cells — a crate sliding fast trips on them)
		let iced = false;
		if ( ground.iceAt ) for ( let a = 0; a <= n && ! iced; a += 4 ) for ( let b = 0; b <= n && ! iced; b += 4 ) iced = ground.iceAt( x0 + a * RES, z0 + b * RES );
		const collider = world.createCollider( RAPIER.ColliderDesc.heightfield( n, n, h, { x: TILE, y: 1, z: TILE }, iced ? RAPIER.HeightFieldFlags.FIX_INTERNAL_EDGES : undefined ).setTranslation( x0 + TILE / 2, 0, z0 + TILE / 2 ).setFriction( 0.9 ) );
		const trunks = trunksIn( i, j ).filter( ( t ) => ! t.off ).map( ( [ x, z, r, shape ] ) => {

			if ( shape?.hull ) return world.createCollider( ( RAPIER.ColliderDesc.convexHull( shape.hull() ) ?? RAPIER.ColliderDesc.ball( r ) ).setTranslation( ...shape.at ) ); // (a rock: its own shape)
			const y = ground.heightAt( x, z );
			return world.createCollider( RAPIER.ColliderDesc.cylinder( 3, r ).setTranslation( x, y + 2.5, z ) );

		} );
		return { collider, trunks, used: 0 };

	}

	// tiles around these points (players, bodies); others dropped after a while unused. A tile costs a few ms to
	// build: around players (far reaching, ahead of need) at most `budget` new ones a call, nearest first; under a
	// moving body (reach ≤ 4 m: needed now) at once
	let frame = 0;
	function keepGround( points, budget = 1 ) {

		frame ++;
		const wanted = [];
		for ( const [ x, z, reach ] of points ) {

			const i0 = Math.floor( ( x - reach ) / TILE ), i1 = Math.floor( ( x + reach ) / TILE );
			const j0 = Math.floor( ( z - reach ) / TILE ), j1 = Math.floor( ( z + reach ) / TILE );
			for ( let i = i0; i <= i1; i ++ ) for ( let j = j0; j <= j1; j ++ ) {

				const k = key( i, j );
				const t = tiles.get( k );
				if ( t ) t.used = frame;
				else if ( reach <= 4 || Math.floor( x / TILE ) === i && Math.floor( z / TILE ) === j ) { tiles.set( k, { ...buildTile( i, j ), used: frame } ); }
				else wanted.push( [ Math.hypot( ( i + 0.5 ) * TILE - x, ( j + 0.5 ) * TILE - z ), i, j, k ] );

			}

		}

		wanted.sort( ( a, b ) => a[ 0 ] - b[ 0 ] );
		for ( const [ , i, j, k ] of wanted ) {

			if ( budget -- <= 0 ) break;
			if ( ! tiles.has( k ) ) tiles.set( k, { ...buildTile( i, j ), used: frame } );

		}

		if ( frame % 120 === 0 ) for ( const [ k, t ] of tiles ) if ( frame - t.used > 600 ) {

			world.removeCollider( t.collider, false );
			for ( const c of t.trunks ) world.removeCollider( c, false );
			tiles.delete( k );

		}

	}

	function addBody( id, desc, s ) {

		const rb = world.createRigidBody( RAPIER.RigidBodyDesc.dynamic().setLinearDamping( 0.05 ).setAngularDamping( 0.2 ).setCcdEnabled( true ) );
		// (a ball: size [ r ]; a cylinder, upright — a barrel: [ r, height ]; a box: [ x, y, z ]; a felled tree: [ trunk
		// radius, trunk length, canopy radius ] — its trunk a capsule along its own up, about its middle, and its crown
		// a ball up it, lighter)
		const sz = desc.size;
		if ( desc.shape === 'tree' ) {

			const [ r, L, cr ] = sz, m = desc.mass ?? 120;
			const trunk = RAPIER.ColliderDesc.capsule( Math.max( 0.05, L / 2 - r ), r ), crown = RAPIER.ColliderDesc.ball( cr ).setTranslation( 0, L * 0.3, 0 );
			const tv = Math.PI * r * r * L, cv = 4 / 3 * Math.PI * cr ** 3;
			const collider = world.createCollider( trunk.setDensity( m * 0.75 / tv ).setFriction( 0.8 ).setRestitution( 0.1 ), rb );
			const c2 = world.createCollider( crown.setDensity( m * 0.25 / cv ).setFriction( 0.9 ).setRestitution( 0.1 ), rb );
			rb.userData = { collider, extra: c2, ball: 0 };
			owners.set( collider.handle, id ); owners.set( c2.handle, id );
			bodies.set( id, rb );
			if ( s ) setState( id, s );
			return rb;

		}
		const shape = desc.shape === 'ball' ? RAPIER.ColliderDesc.ball( sz[ 0 ] ) : desc.shape === 'cylinder' ? RAPIER.ColliderDesc.cylinder( sz[ 1 ] / 2, sz[ 0 ] ) : RAPIER.ColliderDesc.cuboid( sz[ 0 ] / 2, sz[ 1 ] / 2, sz[ 2 ] / 2 );
		const vol = desc.shape === 'ball' ? 4 / 3 * Math.PI * sz[ 0 ] ** 3 : desc.shape === 'cylinder' ? Math.PI * sz[ 0 ] ** 2 * sz[ 1 ] : sz[ 0 ] * sz[ 1 ] * sz[ 2 ];
		const collider = world.createCollider( shape.setDensity( ( desc.mass ?? 20 ) / vol ).setFriction( 0.7 ).setRestitution( 0.15 ), rb );
		rb.userData = { collider, ball: desc.shape === 'ball' ? desc.size[ 0 ] : 0 };
		owners.set( collider.handle, id );
		bodies.set( id, rb );
		if ( s ) setState( id, s );
		return rb;

	}

	function removeBody( id ) {

		const rb = bodies.get( id );
		if ( rb ) { owners.delete( rb.userData.collider.handle ); if ( rb.userData.extra ) owners.delete( rb.userData.extra.handle ); world.removeRigidBody( rb ); }
		bodies.delete( id );

	}

	// state: [ px, py, pz, qx, qy, qz, qw, vx, vy, vz, wx, wy, wz ]
	const V = ( a, i ) => ( { x: a[ i ], y: a[ i + 1 ], z: a[ i + 2 ] } );
	function setState( id, s, sleeping = false ) {

		const rb = bodies.get( id );
		if ( ! rb ) return;
		rb.setTranslation( V( s, 0 ), false );
		rb.setRotation( { x: s[ 3 ], y: s[ 4 ], z: s[ 5 ], w: s[ 6 ] }, false );
		rb.setLinvel( V( s, 7 ), false );
		rb.setAngvel( V( s, 10 ), false );
		if ( sleeping ) rb.sleep(); else rb.wakeUp();

	}

	function getState( id, out ) {

		const rb = bodies.get( id );
		const p = rb.translation(), q = rb.rotation(), v = rb.linvel(), w = rb.angvel();
		out[ 0 ] = p.x; out[ 1 ] = p.y; out[ 2 ] = p.z; out[ 3 ] = q.x; out[ 4 ] = q.y; out[ 5 ] = q.z; out[ 6 ] = q.w;
		out[ 7 ] = v.x; out[ 8 ] = v.y; out[ 9 ] = v.z; out[ 10 ] = w.x; out[ 11 ] = w.y; out[ 12 ] = w.z;
		return out;

	}

	// players: kinematic capsules (1.6 m tall, 0.45 m radius: 10 cm wider than the one each player moves with,
	// game/mover.js, which stops at a crate — so this one reaches into it and shoves it) moved to where they are;
	// gone after 2 s unseen
	function setPlayer( id, x, y, z, now ) {

		let p = players.get( id );
		if ( ! p ) {

			const body = world.createRigidBody( RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation( x, y + 0.8, z ) );
			const collider = world.createCollider( RAPIER.ColliderDesc.capsule( 0.35, 0.45 ), body );
			p = { body, collider };
			players.set( id, p );

		}

		p.body.setNextKinematicTranslation( { x, y: y + 0.8, z } );
		p.seen = now;

	}

	function step( now ) {

		for ( const [ id, p ] of players ) if ( now - p.seen > 2000 ) { world.removeRigidBody( p.body ); players.delete( id ); }
		const pts = [];
		for ( const p of players.values() ) { const t = p.body.translation(); pts.push( [ t.x, t.z, PLAYER_REACH ] ); }
		// (under every body, asleep too: a tile dropped from under a sleeping crate would leave it in the air)
		for ( const rb of bodies.values() ) { const t = rb.translation(); pts.push( [ t.x, t.z, rb.isSleeping() ? 1 : 4 ] ); }
		keepGround( pts );
		statics.keep( pts.map( ( [ x, z, r ] ) => [ x, z, Math.min( r, 8 ) ] ) );
		// water: a crate floats (buoyancy by how deep it sits, and drag)
		for ( const rb of bodies.values() ) {

			if ( rb.isSleeping() ) continue;
			const t = rb.translation(), depth = ( ground.sea ?? - Infinity ) - t.y;
			// (on a frozen lake: nothing holds it — a shoved crate goes on and on)
			const icy = !! ground.iceAt?.( t.x, t.z );
			if ( icy !== !! rb.userData.icy ) {

				rb.userData.icy = icy;
				for ( const c of [ rb.userData.collider, rb.userData.extra ] ) if ( c ) {

					rb.userData.grip ??= c.friction();
					c.setFriction( icy ? 0.03 : rb.userData.grip );
					c.setFrictionCombineRule( icy ? RAPIER.CoefficientCombineRule.Min : RAPIER.CoefficientCombineRule.Average );

				}

			}
			if ( depth > - 0.3 && ! icy ) {

				const k = Math.min( 1, ( depth + 0.3 ) / 0.6 ), m = rb.mass(), v = rb.linvel();
				rb.applyImpulse( { x: - v.x * 0.02 * m, y: ( 16 * 1.6 * k / 60 - v.y * 0.04 ) * m, z: - v.z * 0.02 * m }, true );

			}

		}

		// grass holds a ball back: its speed along the ground shrinks by k·g each step (never past zero), and its spin
		// with it — so it slows to a stop, and stays put on a gentle slope
		const dec = - GRAVITY / 60;
		for ( const rb of bodies.values() ) {

			const r = rb.userData.ball;
			if ( ! r || rb.isSleeping() ) continue;
			const t = rb.translation();
			if ( t.y - r > ground.heightAt( t.x, t.z ) + 0.1 || t.y < ( ground.sea ?? - Infinity ) ) continue; // (in the air, or afloat)
			const v = rb.linvel(), sp = Math.hypot( v.x, v.y, v.z );
			if ( sp < 1e-4 ) continue;
			const k = rb.userData.icy ? ROLL_BARE * 0.2 : ROLL_BARE + ROLL_GRASS * Math.min( 1, Math.max( 0, ground.grassAt?.( t.x, t.z ) ?? 0 ) );
			const f = Math.max( 0, sp - k * dec ) / sp, w = rb.angvel();
			rb.setLinvel( { x: v.x * f, y: v.y * f, z: v.z * f }, false ); // (false: not woken — it may fall asleep)
			rb.setAngvel( { x: w.x * f, y: w.y * f, z: w.z * f }, false );

		}

		world.step();
		// fallen out of the world (a gap between tiles, say): back up onto the ground
		for ( const rb of bodies.values() ) {

			const t = rb.translation();
			const g = ground.heightAt( t.x, t.z );
			if ( t.y < g - 3 ) { rb.setTranslation( { x: t.x, y: g + 1, z: t.z }, true ); rb.setLinvel( { x: 0, y: 0, z: 0 }, true ); }

		}

	}

	// the shared bodies touching this one now (after a step): real contacts, not just overlapping bounds
	function touching( id ) {

		const c = bodies.get( id )?.userData.collider, out = [];
		if ( ! c ) return out;
		world.contactPairsWith( c, ( c2 ) => {

			const other = owners.get( c2.handle );
			if ( other === undefined ) return;
			let n = 0;
			world.contactPair( c, c2, ( m ) => { n += m.numContacts(); } );
			if ( n > 0 ) out.push( other );

		} );
		return out;

	}

	// (a player who doesn't run the world) the ground around me built ahead, a tile at a time, so that stepping my
	// copy (prediction) starts without a stall
	const prepare = ( x, z ) => keepGround( [ [ x, z, PLAYER_REACH ] ], 1 );

	// (a tree cut down or grown back, a rock smashed: its tile's trunks made again, from what stands now)
	const refresh = ( x, z ) => {

		const i = Math.floor( x / TILE ), j = Math.floor( z / TILE ), t = tiles.get( key( i, j ) );
		if ( ! t ) return;
		for ( const c of t.trunks ) world.removeCollider( c, false );
		t.trunks = buildTile.trunksOf( i, j );

	};
	buildTile.trunksOf = ( i, j ) => trunksIn( i, j ).filter( ( t ) => ! t.off ).map( ( [ x, z, r, shape ] ) => {

		if ( shape?.hull ) return world.createCollider( ( RAPIER.ColliderDesc.convexHull( shape.hull() ) ?? RAPIER.ColliderDesc.ball( r ) ).setTranslation( ...shape.at ) );
		return world.createCollider( RAPIER.ColliderDesc.cylinder( 3, r ).setTranslation( x, ground.heightAt( x, z ) + 2.5, z ) );

	} );
	// what's built (building.js): solid boxes by key, until taken away — crates rest on foundations, stop at walls
	// (colliders only near players and bodies: statics.js)
	const statics = createStatics( {
		make: ( b ) => world.createCollider( RAPIER.ColliderDesc.cuboid( ...b.h ).setTranslation( ...b.c ).setRotation( { x: b.q[ 0 ], y: b.q[ 1 ], z: b.q[ 2 ], w: b.q[ 3 ] } ).setFriction( 0.8 ) ),
		drop: ( c ) => world.removeCollider( c, false )
	} );
	const removeStatic = ( k ) => { for ( const c of statics.remove( k ) ) world.removeCollider( c, true ); };
	const addStatic = ( k, boxes ) => {

		removeStatic( k );
		statics.add( k, boxes );
		for ( const rb of bodies.values() ) rb.wakeUp(); // (something built under or against a sleeping crate)

	};

	// (telekinesis: sim.js holds) a body steered toward a point — its velocity eased toward one that closes the gap
	// (at most vmax m/s), its spin damped — and a body thrown (its velocity set)
	const steer = ( id, to, vmax = 14 ) => {

		const b = bodies.get( id );
		if ( ! b ) return;
		const p = b.translation(), v = b.linvel(), w = b.angvel();
		let tx = ( to[ 0 ] - p.x ) * 9, ty = ( to[ 1 ] - p.y ) * 9, tz = ( to[ 2 ] - p.z ) * 9;
		const l = Math.hypot( tx, ty, tz );
		if ( l > vmax ) { tx *= vmax / l; ty *= vmax / l; tz *= vmax / l; }
		b.setLinvel( { x: v.x + ( tx - v.x ) * 0.35, y: v.y + ( ty - v.y ) * 0.35 + 9.81 / 60, z: v.z + ( tz - v.z ) * 0.35 }, true );
		b.setAngvel( { x: w.x * 0.9, y: w.y * 0.9, z: w.z * 0.9 }, true );

	};
	const throwBody = ( id, v ) => bodies.get( id )?.setLinvel( { x: v[ 0 ], y: v[ 1 ], z: v[ 2 ] }, true );
	const impulse = ( id, imp, point ) => bodies.get( id )?.applyImpulseAtPoint( imp, point ?? bodies.get( id ).translation(), true );

	return {
		world, bodies, addBody, removeBody, setState, getState, setPlayer, step, impulse, steer, throwBody, touching, prepare, refresh, addStatic, removeStatic,
		isSleeping: ( id ) => bodies.get( id )?.isSleeping() ?? true,
		get tiles() { return tiles.size; },
		get statics() { return statics.active; }
	};

}
