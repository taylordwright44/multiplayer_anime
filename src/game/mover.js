// My character's movement through the world: Rapier's character controller (KinematicCharacterController), in a
// small world of my own — not the shared one (sim.js), which only one player steps. It holds what she can bump into
// near her: the trees, bushes and lanterns (world.obstacles: circles, so tall cylinders), the rocks (their own shapes), the crates and balls
// where I see them, the training dummies, and the other players. She slides along them, steps up onto anything low
// (≤ 30 cm), and stands on crates.
//
// The other players: capsules a little slimmer than her (shoulder to shoulder, not a gap), where I see them (~100 ms
// behind). Nobody pushes anybody (each player moves only themselves). Two already inside each other (joining at the
// same spot, a lag spike) ease apart instead of sticking; a head is slippery (she slides off it).
//
// The ground itself isn't in it: game.js keeps her on the terrain's exact height (groundAt: the hills, the bridges'
// decks, the wading depth in water), as the world is drawn. The controller handles everything above the ground.
//
// Each player moves themselves (positions over the network as before); the shared world's copy of me, the capsule
// that pushes the crates (physics.js setPlayer), is a little wider than this one, so walking into a crate still
// shoves it on whoever's machine runs the world.

import { initPhysics, rapier } from '../sim/physics.js';
import { obstacleIndex } from '../engine/scatter.js';
import { createStatics } from '../sim/statics.js';

const CELL = 16; // m: obstacle cells kept around her (3 × 3)
const STEP = 0.3, SNAP = 0.2; // m: steps she walks up; how far down she keeps to what she's standing on
const OTHER_R = 0.28; // m: the other players' capsules' radius
const PART = 8, SLIDE = 2.5; // overlapping players part at this rate (1/s); off a head at this speed (m/s)

export async function createMover( { heightAt, obstacles, radius = 0.35, height = 1.6 } ) {

	await initPhysics();
	const R = rapier();
	const world = new R.World( { x: 0, y: 0, z: 0 } );
	const half = height / 2 - radius;
	const body = world.createRigidBody( R.RigidBodyDesc.kinematicPositionBased() );
	const me = world.createCollider( R.ColliderDesc.capsule( half, radius ), body );
	const kcc = world.createCharacterController( 0.02 );
	kcc.setUp( { x: 0, y: 1, z: 0 } );
	kcc.setSlideEnabled( true );
	kcc.enableAutostep( STEP, 0.15, true );
	kcc.enableSnapToGround( SNAP );
	kcc.setMaxSlopeClimbAngle( 55 * Math.PI / 180 );
	kcc.setMinSlopeSlideAngle( 52 * Math.PI / 180 );

	// obstacles by cell, made as she comes near, dropped when she's gone (the world's index, scatter.js, or a plain list)
	const index = obstacleIndex( obstacles );
	const cellKey = ( i, j ) => ( i + 4096 ) * 8192 + j + 4096;
	const cells = new Map(); // key → colliders
	const keepCells = ( x, z ) => {

		const ci = Math.floor( x / CELL ), cj = Math.floor( z / CELL ), want = new Set();
		for ( let i = - 1; i <= 1; i ++ ) for ( let j = - 1; j <= 1; j ++ ) {

			const k = cellKey( ci + i, cj + j );
			want.add( k );
			if ( cells.has( k ) ) continue;
			cells.set( k, index.inRect( ( ci + i ) * CELL, ( cj + j ) * CELL, ( ci + i + 1 ) * CELL, ( cj + j + 1 ) * CELL ).filter( ( o ) => ! o.off ).map( ( [ ox, oz, r, shape ] ) =>
				// (a rock: its own shape, world.js; else a trunk, a lantern: a tall cylinder)
				world.createCollider( shape?.hull ? ( R.ColliderDesc.convexHull( shape.hull() ) ?? R.ColliderDesc.ball( r ) ).setTranslation( ...shape.at )
					: R.ColliderDesc.cylinder( 3, r ).setTranslation( ox, heightAt( ox, oz ) + 2.5, oz ) ) ) );

		}
		for ( const [ k, list ] of cells ) if ( ! want.has( k ) ) { for ( const c of list ) world.removeCollider( c, false ); cells.delete( k ); }

	};

	// (a tree cut down or grown back, a rock smashed: its cell made again, from what stands now)
	const refresh = ( x, z ) => {

		const k = cellKey( Math.floor( x / CELL ), Math.floor( z / CELL ) ), list = cells.get( k );
		if ( list ) { for ( const c of list ) world.removeCollider( c, false ); cells.delete( k ); }

	};
	// what's built (building.js): solid boxes by key (a piece), until taken away
	// (colliders only near her: statics.js)
	const statics = createStatics( {
		make: ( b ) => world.createCollider( R.ColliderDesc.cuboid( ...b.h ).setTranslation( ...b.c ).setRotation( { x: b.q[ 0 ], y: b.q[ 1 ], z: b.q[ 2 ], w: b.q[ 3 ] } ) ),
		drop: ( c ) => world.removeCollider( c, false )
	} );
	const removeStatic = ( key ) => { for ( const c of statics.remove( key ) ) world.removeCollider( c, false ); };
	const addStatic = ( key, boxes ) => { removeStatic( key ); statics.add( key, boxes ); };

	// the things that move (crates, balls) and the other things to bump into: by key, placed each frame
	const things = new Map(); // key → { collider, seen }
	let frame = 0;
	/** desc: { shape: 'box' | 'ball' | 'cylinder' | 'capsule', size: [ x, y, z ] | [ r ] | [ r, h ] }; pose: [ x, y, z, qx, qy, qz, qw ] (the middle) */
	const setThing = ( key, desc, pose ) => {

		let t = things.get( key );
		if ( ! t ) {

			const shape = desc.shape === 'tree' ? R.ColliderDesc.capsule( Math.max( 0.05, desc.size[ 1 ] / 2 - desc.size[ 0 ] ), desc.size[ 0 ] ) // (a felled tree: its trunk, to stand on)
				: desc.shape === 'ball' ? R.ColliderDesc.ball( desc.size[ 0 ] )
				: desc.shape === 'cylinder' ? R.ColliderDesc.cylinder( desc.size[ 1 ] / 2, desc.size[ 0 ] )
					: desc.shape === 'capsule' ? R.ColliderDesc.capsule( desc.size[ 1 ] / 2 - desc.size[ 0 ], desc.size[ 0 ] )
						: R.ColliderDesc.cuboid( desc.size[ 0 ] / 2, desc.size[ 1 ] / 2, desc.size[ 2 ] / 2 );
			t = { collider: world.createCollider( shape ) };
			things.set( key, t );

		}
		t.collider.setTranslation( { x: pose[ 0 ], y: pose[ 1 ], z: pose[ 2 ] } );
		t.collider.setRotation( pose.length > 3 ? { x: pose[ 3 ], y: pose[ 4 ], z: pose[ 5 ], w: pose[ 6 ] } : { x: 0, y: 0, z: 0, w: 1 } );
		t.seen = frame;

	};

	// the other players (feet at x, y, z)
	const others = new Map(); // key → { x, y, z, collider }
	const setPlayer = ( key, x, y, z ) => {

		setThing( key, { shape: 'capsule', size: [ OTHER_R, height ] }, [ x, y + height / 2, z ] );
		others.set( key, { x, y, z, t: things.get( key ) } );

	};
	let slide = { x: 0, z: 0 }; // (off a head: carried into the next step)
	let ball = null; // (the camera's: sweep)
	// (each frame's move: what's no longer there dropped, the cells around her kept)
	const tidy = ( x, z ) => {

		frame ++;
		for ( const [ k, t ] of things ) if ( t.seen < frame - 1 ) { world.removeCollider( t.collider, false ); things.delete( k ); others.delete( k ); } // (gone)
		keepCells( x, z );
		statics.keep( [ [ x, z, CELL ] ] );

	};
	const orbBalls = new Map(); // r → R.Ball
	const playerHandles = () => { const s = new Set(); for ( const o of others.values() ) s.add( o.t.collider.handle ); return s; };

	return {

		setThing, setPlayer, refresh, addStatic, removeStatic,

		/**
		 * moves her (feet at x, y, z) by d ({ x, y, z }) as far as the things around her let her: where she ends up,
		 * and whether she's standing on one of them
		 */
		move( x, y, z, d, dt = 1 / 60 ) {

			tidy( x, z );
			// inside another player already: not an obstacle (she'd be stuck), and the two of us ease apart
			const inside = new Set(), want = { x: d.x + slide.x * dt, y: d.y, z: d.z + slide.z * dt };
			slide = { x: 0, z: 0 };
			for ( const o of others.values() ) {

				const dx = x - o.x, dz = z - o.z, dist = Math.hypot( dx, dz ), gap = radius + OTHER_R - dist;
				if ( gap <= 0.01 || y >= o.y + height - 0.05 || y + height <= o.y ) continue;
				inside.add( o.t.collider.handle );
				const k = gap * ( 1 - Math.exp( - PART * dt ) ), ux = dist > 1e-3 ? dx / dist : 1, uz = dist > 1e-3 ? dz / dist : 0;
				const into = want.x * ux + want.z * uz; // (no walking further in meanwhile)
				if ( into < 0 ) { want.x -= ux * into; want.z -= uz * into; }
				want.x += ux * k; want.z += uz * k;

			}
			body.setTranslation( { x, y: y + height / 2, z }, true );
			world.step(); // (no gravity, nothing dynamic: only brings its search structure up to date with the moves above)
			kcc.computeColliderMovement( me, want, undefined, undefined, inside.size ? ( c ) => ! inside.has( c.handle ) : undefined );
			const m = kcc.computedMovement();
			const out = { x: x + m.x, y: y + m.y, z: z + m.z, onThing: kcc.computedGrounded() };
			// on someone's head: not standing (she falls on), and slides off it, away from their middle
			for ( const o of others.values() ) {

				const dx = out.x - o.x, dz = out.z - o.z, dist = Math.hypot( dx, dz );
				if ( out.y < o.y + height - 0.3 || out.y > o.y + height + 0.25 || dist > radius + OTHER_R + 0.05 ) continue;
				out.onThing = false;
				const ux = dist > 1e-3 ? dx / dist : 1, uz = dist > 1e-3 ? dz / dist : 0;
				slide = { x: ux * SLIDE, z: uz * SLIDE };

			}
			return out;

		},

		/**
		 * the camera's way back from (x, y, z) by (dx, dy, dz): a ball of radius r swept along it through what's around
		 * her (trees, rocks, crates, the dummies, the other players; not her): how far it gets (0 … 1)
		 */
		sweep( x, y, z, dx, dy, dz, r = 0.2 ) {

			ball ??= new R.Ball( r );
			const hit = world.castShape( { x, y, z }, { x: 0, y: 0, z: 0, w: 1 }, { x: dx, y: dy, z: dz }, ball, 0, 1, true, undefined, undefined, me );
			return hit ? Math.max( 0, Math.min( 1, hit.time_of_impact ) ) : 1;

		},

		/**
		 * the rolling orb's step (game.js: a ball of radius r, its middle at x, y, z, moved by d): through what stands —
		 * trees, rocks, what's built, the other players (not the crates and dummies: it knocks those about, game.js)
		 * — how far it gets (0 … 1) and the way it was turned back (n: out of what it hit), or null if nothing's in the way.
		 * In place of move() for the frame
		 */
		roll( x, y, z, d, r, fresh = true ) {

			if ( fresh ) tidy( x, z ); // (once a frame: the first of its steps)
			body.setTranslation( { x, y: y - r + height / 2, z }, true );
			world.step();
			let shape = orbBalls.get( r );
			if ( ! shape ) orbBalls.set( r, shape = new R.Ball( r ) );
			const players = playerHandles(), thingHandles = new Set( [ ...things.values() ].map( ( t ) => t.collider.handle ) );
			// (already in something — a rock's corner, a tree it grazed — and moving out: not in its way)
			const hit = world.castShape( { x, y, z }, { x: 0, y: 0, z: 0, w: 1 }, d, shape, 0, 1, false, undefined, undefined, me, undefined,
				( c ) => ! thingHandles.has( c.handle ) || players.has( c.handle ) );
			if ( ! hit ) return null;
			// (the way out of what it hit: the contact's normal, turned against the way it was going — measured, Rapier's
			// normal1 here points out of the obstacle, not out of the ball as its docs read; taken by the motion, either way)
			const n = hit.normal1, l = Math.hypot( n.x, n.y, n.z );
			if ( ! ( l > 0.5 ) ) return null;
			const k = ( n.x * d.x + n.y * d.y + n.z * d.z ) > 0 ? - 1 / l : 1 / l;
			return { t: Math.max( 0, Math.min( 1, hit.time_of_impact ) ), n: { x: n.x * k, y: n.y * k, z: n.z * k } };

		},

		dispose() { kcc.free(); world.free(); }

	};

}
