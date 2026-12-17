// Rapier physics for the shared simulation (optional: sim.js loads it only for a world with physics on).
// Every player keeps the same bodies; only the authority steps them. The others copy the authority's states into
// theirs (snapshots), so whoever takes over next steps on from exactly there.
//
// The ground: the terrain as heightfield tiles (TILE m square, 1 m spacing) around the players and every body, with
// the tree and rock colliders (world.colliders: x, z, radius) as cylinders. Players are kinematic capsules: they push.

// (Rapier — 1.7 MB gzipped with its WebAssembly inlined — is loaded with the first world, not with the menu)
let RAPIER = null;

const TILE = 32, RES = 1; // m, m per height sample
const PLAYER_REACH = 24; // m: tiles kept around each player
const GRAVITY = - 16; // (the player's own jump uses 16 m/s²: things fall alike)

let ready = null;
export const initPhysics = () => ( ready ??= import( '@dimforge/rapier3d-compat' ).then( async ( m ) => { RAPIER = m.default; await RAPIER.init(); } ) );

/**
 * @param {Object} ground — { heightAt( x, z ), trunks: [ [ x, z, r ] ], sea }
 */
export function createPhysics( ground ) {

	const world = new RAPIER.World( { x: 0, y: GRAVITY, z: 0 } );
	world.timestep = 1 / 60;
	const tiles = new Map(); // key → { collider, trunks: [ colliders ], used }
	const bodies = new Map(); // id → rapier body
	const players = new Map(); // id → { body, seen }

	// trunks by tile (a grid built once)
	const trunkGrid = new Map();
	for ( const t of ground.trunks ?? [] ) {

		const k = key( Math.floor( t[ 0 ] / TILE ), Math.floor( t[ 1 ] / TILE ) );
		if ( ! trunkGrid.has( k ) ) trunkGrid.set( k, [] );
		trunkGrid.get( k ).push( t );

	}

	function key( i, j ) { return i * 100003 + j; }

	function buildTile( i, j ) {

		const n = TILE / RES; // subdivisions
		const h = new Float32Array( ( n + 1 ) * ( n + 1 ) );
		const x0 = i * TILE, z0 = j * TILE;
		// column-major: columns along x, rows along z (checked against Rapier 0.21: a ray probe)
		for ( let c = 0; c <= n; c ++ ) for ( let r = 0; r <= n; r ++ ) h[ c * ( n + 1 ) + r ] = ground.heightAt( x0 + c * RES, z0 + r * RES );
		const collider = world.createCollider( RAPIER.ColliderDesc.heightfield( n, n, h, { x: TILE, y: 1, z: TILE } ).setTranslation( x0 + TILE / 2, 0, z0 + TILE / 2 ).setFriction( 0.9 ) );
		const trunks = ( trunkGrid.get( key( i, j ) ) ?? [] ).map( ( [ x, z, r ] ) => {

			const y = ground.heightAt( x, z );
			return world.createCollider( RAPIER.ColliderDesc.cylinder( 3, r ).setTranslation( x, y + 2.5, z ) );

		} );
		return { collider, trunks, used: 0 };

	}

	// tiles around these points (players, bodies); others dropped after a while unused
	let frame = 0;
	function keepGround( points ) {

		frame ++;
		for ( const [ x, z, reach ] of points ) {

			const i0 = Math.floor( ( x - reach ) / TILE ), i1 = Math.floor( ( x + reach ) / TILE );
			const j0 = Math.floor( ( z - reach ) / TILE ), j1 = Math.floor( ( z + reach ) / TILE );
			for ( let i = i0; i <= i1; i ++ ) for ( let j = j0; j <= j1; j ++ ) {

				const k = key( i, j );
				let t = tiles.get( k );
				if ( ! t ) { t = buildTile( i, j ); tiles.set( k, t ); }
				t.used = frame;

			}

		}

		if ( frame % 120 === 0 ) for ( const [ k, t ] of tiles ) if ( frame - t.used > 600 ) {

			world.removeCollider( t.collider, false );
			for ( const c of t.trunks ) world.removeCollider( c, false );
			tiles.delete( k );

		}

	}

	function addBody( id, desc, s ) {

		const rb = world.createRigidBody( RAPIER.RigidBodyDesc.dynamic().setLinearDamping( 0.05 ).setAngularDamping( 0.2 ).setCcdEnabled( true ) );
		const shape = desc.shape === 'ball' ? RAPIER.ColliderDesc.ball( desc.size[ 0 ] ) : RAPIER.ColliderDesc.cuboid( desc.size[ 0 ] / 2, desc.size[ 1 ] / 2, desc.size[ 2 ] / 2 );
		const vol = desc.shape === 'ball' ? 4 / 3 * Math.PI * desc.size[ 0 ] ** 3 : desc.size[ 0 ] * desc.size[ 1 ] * desc.size[ 2 ];
		world.createCollider( shape.setDensity( ( desc.mass ?? 20 ) / vol ).setFriction( 0.7 ).setRestitution( 0.15 ), rb );
		bodies.set( id, rb );
		if ( s ) setState( id, s );
		return rb;

	}

	function removeBody( id ) {

		const rb = bodies.get( id );
		if ( rb ) world.removeRigidBody( rb );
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

	// players: kinematic capsules (0.35 m radius, 1.6 m tall) moved to where they are; gone after 2 s unseen
	function setPlayer( id, x, y, z, now ) {

		let p = players.get( id );
		if ( ! p ) {

			const body = world.createRigidBody( RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation( x, y + 0.8, z ) );
			world.createCollider( RAPIER.ColliderDesc.capsule( 0.45, 0.35 ), body );
			p = { body };
			players.set( id, p );

		}

		p.body.setNextKinematicTranslation( { x, y: y + 0.8, z } );
		p.seen = now;

	}

	function step( now ) {

		for ( const [ id, p ] of players ) if ( now - p.seen > 2000 ) { world.removeRigidBody( p.body ); players.delete( id ); }
		const pts = [];
		for ( const p of players.values() ) { const t = p.body.translation(); pts.push( [ t.x, t.z, PLAYER_REACH ] ); }
		for ( const rb of bodies.values() ) if ( ! rb.isSleeping() ) { const t = rb.translation(); pts.push( [ t.x, t.z, 4 ] ); }
		keepGround( pts );
		// water: a crate floats (buoyancy by how deep it sits, and drag)
		for ( const rb of bodies.values() ) {

			if ( rb.isSleeping() ) continue;
			const t = rb.translation(), depth = ( ground.sea ?? - Infinity ) - t.y;
			if ( depth > - 0.3 ) {

				const k = Math.min( 1, ( depth + 0.3 ) / 0.6 ), m = rb.mass(), v = rb.linvel();
				rb.applyImpulse( { x: - v.x * 0.02 * m, y: ( 16 * 1.6 * k / 60 - v.y * 0.04 ) * m, z: - v.z * 0.02 * m }, true );

			}

		}

		world.step();
		// fallen out of the world (a gap between tiles, say): back up onto the ground
		for ( const rb of bodies.values() ) {

			const t = rb.translation();
			const g = ground.heightAt( t.x, t.z );
			if ( t.y < g - 3 ) { rb.setTranslation( { x: t.x, y: g + 1, z: t.z }, true ); rb.setLinvel( { x: 0, y: 0, z: 0 }, true ); }

		}

	}

	const impulse = ( id, imp, point ) => bodies.get( id )?.applyImpulseAtPoint( imp, point ?? bodies.get( id ).translation(), true );

	return {
		world, bodies, addBody, removeBody, setState, getState, setPlayer, step, impulse,
		isSleeping: ( id ) => bodies.get( id )?.isSleeping() ?? true,
		get tiles() { return tiles.size; }
	};

}
