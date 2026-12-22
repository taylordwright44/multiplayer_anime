// Trees and rocks as players cut them (the shared state: worldstate.js; what may be cut: world.nodes): on my screen,
// the cut ones hidden and their colliders off (onObstacle: the movers, the physics and the paths are told), a felled
// tree toppling over and sinking away, chips flying where a blow lands, a smashed rock and a broken building piece
// in pieces.
//
//   const hv = createHarvest( { scene, world, ws, onObstacle( x, z, r ) } )
//   hv.sync()                            each frame: cut and grown back as the shared state says; its events played
//   hv.target( x, y, z, yaw, reach )     the tree or rock in front of her, in reach (a blow's): a node, or null
//   hv.chips( x, y, z, kind, n )         a few chips ('wood' | 'stone'), here only
//   hv.near( x, z, r )                   the trees and rocks within r m (their trunk's or rock's edge)
//   hv.update( dt )
//   hv.onGrow( key )                     (set by the game) a node back: what I'd cut off it is forgotten

import * as THREE from 'three/webgpu';
import { toon } from '../engine/world.js';
import { cardGeometry } from '../engine/card-lod.js';

const GRAVITY = 16;
const ZERO = new THREE.Matrix4().makeScale( 0, 0, 0 );
const CELL = 8;

export function createHarvest( { scene, world, ws, onObstacle = () => {} } ) {

	// ---- the nodes by cell (for a blow's target)
	const grid = new Map();
	const ck = ( i, j ) => ( i + 4096 ) * 8192 + j + 4096;
	for ( const n of world.nodes.values() ) {

		const k = ck( Math.floor( n.x / CELL ), Math.floor( n.z / CELL ) );
		let l = grid.get( k );
		if ( ! l ) grid.set( k, l = [] );
		l.push( n );

	}

	const hv = { onGrow: null };
	const shown = new Set(); // the keys I show cut
	let seenVersion = - 1, seenEvent = 0;

	// ---- chips: small cubes thrown out, bouncing, shrinking away (a pool per material: no new meshes while playing)
	const POOL = 96;
	const makePool = ( col ) => {

		const mesh = new THREE.InstancedMesh( new THREE.BoxGeometry( 1, 1, 1 ), toon( { col, rimStrength: 0.2 } ), POOL );
		const zero = new THREE.Matrix4().makeScale( 0, 0, 0 );
		for ( let i = 0; i < POOL; i ++ ) mesh.setMatrixAt( i, zero );
		mesh.castShadow = true; mesh.receiveShadow = true;
		mesh.frustumCulled = false;
		scene.add( mesh );
		return { mesh, live: [], next: 0, zero };

	};
	const pools = { wood: makePool( 0xc8955a ), stone: makePool( 0x9a978c ), bark: makePool( 0x6b4a32 ) };
	const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3(), ax = new THREE.Vector3();
	hv.chips = ( x, y, z, kind = 'wood', n = 6, size = 0.12, speed = 3 ) => {

		const P = pools[ kind ] ?? pools.wood;
		for ( let k = 0; k < n; k ++ ) {

			const i = P.next; P.next = ( P.next + 1 ) % POOL;
			const a = Math.random() * Math.PI * 2, up = 0.6 + Math.random();
			const c = { i, p: new THREE.Vector3( x, y, z ), v: new THREE.Vector3( Math.cos( a ) * speed * ( 0.4 + Math.random() ), speed * up, Math.sin( a ) * speed * ( 0.4 + Math.random() ) ),
				q: new THREE.Quaternion().random(), w: new THREE.Vector3( Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5 ).multiplyScalar( 18 ), s: size * ( 0.6 + Math.random() * 0.8 ), age: 0, life: 1.6 + Math.random() };
			P.live = P.live.filter( ( o ) => o.i !== i );
			P.live.push( c );

		}

	};

	// ---- felled trees: the tree's own parts, toppling about its foot away from the blow, then sinking into the ground.
	// Drawn from a few slots per kind of tree, made now and kept (shrunk to nothing when not in use): a mesh joining
	// or leaving the scene makes the meshlet pipeline rebuild its culling buffers — a frame of a quarter second
	const FALL_SLOTS = 3;
	const fallKinds = new Map(); // kind → { meshes, free: [ slot ] }
	for ( const n of world.nodes.values() ) {

		const kind = n.t.fk;
		if ( n.kind !== 'tree' || ! kind || fallKinds.has( kind ) ) continue;
		const meshes = kind.parts.filter( ( part ) => ! part.shadowOnly ).map( ( part ) => {

			// (leaf cards with card levels: their own geometry, every card drawn — the pipeline's own levels here)
			const m = new THREE.InstancedMesh( part.cardLevels ? cardGeometry( part.geo, FALL_SLOTS, { near: true } ) : part.geo, part.mat, FALL_SLOTS );
			for ( let i = 0; i < FALL_SLOTS; i ++ ) { m.setMatrixAt( i, ZERO ); if ( part.colors ) m.setColorAt( i, part.colors[ 0 ] ); }
			m.castShadow = part.cast ?? true; m.receiveShadow = true;
			m.frustumCulled = false;
			m.userData.part = part;
			scene.add( m );
			return m;

		} );
		fallKinds.set( kind, { meshes, free: [ ...Array( FALL_SLOTS ).keys() ] } );

	}
	const falling = [];
	const fell = ( n, dir ) => {

		const t = n.t, F = fallKinds.get( t.fk );
		if ( ! F ) return;
		if ( ! F.free.length ) { const old = falling.find( ( o ) => o.F === F ); if ( old ) endFall( old ); } // (all in use: the oldest goes)
		const slot = F.free.shift();
		for ( const m of F.meshes ) if ( m.userData.part.colors && t.tint ) { m.setColorAt( slot, t.tint ); m.instanceColor.needsUpdate = true; }
		const l = Math.hypot( dir[ 0 ], dir[ 1 ] ) || 1;
		falling.push( { F, slot, t, pos: new THREE.Vector3( t.x, t.y + t.fk.dy * t.s, t.z ), local: new THREE.Matrix4().compose( new THREE.Vector3(), new THREE.Quaternion().setFromAxisAngle( new THREE.Vector3( 0, 1, 0 ), t.rot ), new THREE.Vector3().setScalar( t.fk.scale * t.s ) ),
			axis: new THREE.Vector3( dir[ 1 ] / l, 0, - dir[ 0 ] / l ), dir: [ dir[ 0 ] / l, dir[ 1 ] / l ], a: 0, w: 0.15, age: 0, landed: - 1, n, sink: 0, shrink: 1 } );

	};
	const endFall = ( F ) => {

		for ( const m of F.F.meshes ) { m.setMatrixAt( F.slot, ZERO ); m.instanceMatrix.needsUpdate = true; }
		F.F.free.push( F.slot );
		falling.splice( falling.indexOf( F ), 1 );

	};

	// ---- following the shared state
	hv.sync = () => {

		if ( ws.version !== seenVersion ) {

			seenVersion = ws.version;
			for ( const key of ws.cut.keys() ) if ( ! shown.has( key ) && world.setNodeGone( key, true ) ) { shown.add( key ); const n = world.nodes.get( key ); onObstacle( n.x, n.z, n.r ); }
			for ( const key of [ ...shown ] ) if ( ! ws.cut.has( key ) ) {

				shown.delete( key );
				world.setNodeGone( key, false );
				const n = world.nodes.get( key );
				onObstacle( n.x, n.z, n.r );
				hv.onGrow?.( key );

			}

		}
		for ( const e of ws.events ) {

			if ( e.n <= seenEvent ) continue;
			seenEvent = e.n;
			const n = e.key ? world.nodes.get( e.key ) : null;
			if ( e.k === 'fell' && n ) fell( n, e.dir ?? [ 0, 1 ] );
			if ( e.k === 'smash' && n ) { hv.chips( n.x, n.y + n.s * 0.4, n.z, 'stone', 14, 0.18 * Math.max( 0.8, n.s ), 4 ); hv.chips( n.x, n.y + n.s * 0.3, n.z, 'stone', 6, 0.3 * n.s, 2.5 ); }
			if ( e.k === 'wreck' ) for ( const [ x, y, z ] of e.at3 ?? [] ) hv.chips( x, y + 1, z, 'wood', 8, 0.2, 3.5 );

		}

	};
	// (events from before I joined: not played)
	hv.skipEvents = () => { for ( const e of ws.events ) seenEvent = Math.max( seenEvent, e.n ); };

	// ---- a blow's target: the nearest tree trunk or rock in front, within reach (trees: their trunk's circle)
	hv.near = ( x, z, r ) => {

		const out = [];
		for ( let i = Math.floor( ( x - r - 3 ) / CELL ); i <= Math.floor( ( x + r + 3 ) / CELL ); i ++ ) for ( let j = Math.floor( ( z - r - 3 ) / CELL ); j <= Math.floor( ( z + r + 3 ) / CELL ); j ++ ) {

			for ( const n of grid.get( ck( i, j ) ) ?? [] ) if ( Math.hypot( n.x - x, n.z - z ) < r + n.r ) out.push( n );

		}
		return out;

	};
	hv.target = ( x, y, z, yaw, reach ) => {

		const fx = Math.sin( yaw ), fz = Math.cos( yaw );
		let best = null, bd = Infinity;
		for ( let i = Math.floor( ( x - reach - 3 ) / CELL ); i <= Math.floor( ( x + reach + 3 ) / CELL ); i ++ ) for ( let j = Math.floor( ( z - reach - 3 ) / CELL ); j <= Math.floor( ( z + reach + 3 ) / CELL ); j ++ ) {

			for ( const n of grid.get( ck( i, j ) ) ?? [] ) {

				if ( n.t.gone ) continue;
				const dx = n.x - x, dz = n.z - z, d = Math.hypot( dx, dz ), edge = d - n.r * ( n.kind === 'rock' ? 1.1 : 1 );
				if ( edge > reach || ( dx * fx + dz * fz ) < d * Math.cos( 1.1 ) - n.r ) continue; // (in reach, and ahead)
				if ( n.kind === 'rock' ? y > n.y + n.s * 1.2 || y < n.y - 2 : Math.abs( y - n.y ) > 2.5 ) continue;
				if ( edge < bd ) { bd = edge; best = n; }

			}

		}
		return best;

	};

	hv.update = ( dt ) => {

		for ( let i = falling.length - 1; i >= 0; i -- ) {

			const F = falling[ i ];
			F.age += dt;
			const at = F.pos;
			if ( F.landed < 0 ) {

				// (it starts slowly and gathers: angular speed grows as it leans)
				F.w += ( 0.9 + 4.2 * Math.sin( F.a ) ) * dt;
				F.a += F.w * dt;
				if ( F.a >= 1.45 ) {

					F.a = 1.45; F.landed = F.age;
					const h = ( F.n.s ?? 1 ) * 9;
					for ( let k = 1; k <= 3; k ++ ) hv.chips( at.x + F.dir[ 0 ] * h * k / 4, at.y + 0.3, at.z + F.dir[ 1 ] * h * k / 4, 'bark', 4, 0.16, 2.5 );

				}

			} else if ( F.age - F.landed > 1.2 ) {

				// lying a moment, then sinking into the ground and shrinking away
				const k = Math.min( 1, ( F.age - F.landed - 1.2 ) / 1.3 );
				F.sink = k * 1.5; F.shrink = 1 - 0.6 * k;
				if ( k >= 1 ) { endFall( F ); continue; }

			}
			// (toppled about its foot, sunk, shrunk — then the tree in its own frame)
			m4.compose( v.set( at.x, at.y - F.sink, at.z ), q.setFromAxisAngle( F.axis, F.a ), sc.setScalar( F.shrink ) ).multiply( F.local );
			for ( const m of F.F.meshes ) { m.setMatrixAt( F.slot, m4 ); m.instanceMatrix.needsUpdate = true; }

		}

		for ( const P of Object.values( pools ) ) {

			if ( ! P.live.length ) continue;
			for ( let k = P.live.length - 1; k >= 0; k -- ) {

				const c = P.live[ k ];
				c.age += dt;
				if ( c.age > c.life ) { P.mesh.setMatrixAt( c.i, P.zero ); P.live.splice( k, 1 ); continue; }
				c.v.y -= GRAVITY * dt;
				c.p.addScaledVector( c.v, dt );
				const floor = world.heightAt( c.p.x, c.p.z ) + c.s * 0.5;
				if ( c.p.y < floor ) { c.p.y = floor; c.v.y = Math.abs( c.v.y ) > 2 ? - c.v.y * 0.3 : 0; c.v.x *= 0.7; c.v.z *= 0.7; c.w.multiplyScalar( 0.7 ); }
				const wl = c.w.length();
				if ( wl > 1e-3 ) c.q.premultiply( q.setFromAxisAngle( ax.copy( c.w ).divideScalar( wl ), wl * dt ) );
				const s = c.s * Math.min( 1, ( c.life - c.age ) / 0.4 );
				P.mesh.setMatrixAt( c.i, m4.compose( c.p, c.q, sc.setScalar( Math.max( 0.001, s ) ) ) );

			}
			P.mesh.instanceMatrix.needsUpdate = true;

		}

	};

	return hv;

}
