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
//   hv.onLanded( { key, p, q, size, mass } ) (set by the game) a felled tree come to rest: where its physics body goes
//                                        (whoever runs the world makes it: kind 'tree', src its key) — then drawn
//                                        where that body is, till it's gone
//   hv.onSmash( n )                      (set by the game) a rock smashed: its pieces (whoever runs the world makes them)
//   hv.kindOf( key )                     a tree's kind (felled trees are drawn from a few slots of each)

import * as THREE from 'three/webgpu';
import { toon } from '../engine/world.js';
import { cardGeometry } from '../engine/card-lod.js';

const GRAVITY = 16;
const ZERO = new THREE.Matrix4().makeScale( 0, 0, 0 );
const CELL = 8;

export function createHarvest( { scene, world, ws, onObstacle = () => {}, sim = null } ) {

	// ---- what can be cut near a place (for a blow's target): the world's, by chunk (scatter.js: made when asked for)
	const nodesAround = ( x, z, R ) => world.nodesIn( x - R, z - R, x + R, z + R );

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
	const FALL_SLOTS = 5;
	const fallKinds = new Map(); // kind → { meshes, free: [ slot ], top, half } (top, half: its height and half its width, in its own units)
	for ( const kind of world.treeKinds ) {

		if ( fallKinds.has( kind ) ) continue;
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
		const box = new THREE.Box3();
		for ( const part of kind.parts ) { if ( ! part.geo.boundingBox ) part.geo.computeBoundingBox(); box.union( part.geo.boundingBox ); }
		fallKinds.set( kind, { meshes, free: [ ...Array( FALL_SLOTS ).keys() ], top: box.max.y, half: Math.max( box.max.x - box.min.x, box.max.z - box.min.z ) / 2 } );

	}
	const falling = [];
	const fell = ( n, dir ) => {

		const t = n.t, F = fallKinds.get( t.fk );
		if ( ! F ) return;
		if ( ! F.free.length ) { const old = falling.find( ( o ) => o.F === F ); if ( old ) endFall( old ); } // (all in use: the oldest goes)
		const slot = F.free.shift();
		for ( const m of F.meshes ) if ( m.userData.part.colors && t.tint ) { m.setColorAt( slot, t.tint ); m.instanceColor.needsUpdate = true; }
		const l = Math.hypot( dir[ 0 ], dir[ 1 ] ) || 1;
		falling.push( { key: n.key, body: null, F, slot, t, pos: new THREE.Vector3( t.x, t.y + t.fk.dy * t.s, t.z ), local: new THREE.Matrix4().compose( new THREE.Vector3(), new THREE.Quaternion().setFromAxisAngle( new THREE.Vector3( 0, 1, 0 ), t.rot ), new THREE.Vector3().setScalar( t.fk.scale * t.s ) ),
			axis: new THREE.Vector3( dir[ 1 ] / l, 0, - dir[ 0 ] / l ), dir: [ dir[ 0 ] / l, dir[ 1 ] / l ], a: 0, w: 0.15, age: 0, landed: - 1, n, sink: 0, shrink: 1 } );

	};
	const endFall = ( F ) => {

		for ( const m of F.F.meshes ) { m.setMatrixAt( F.slot, ZERO ); m.instanceMatrix.needsUpdate = true; }
		F.F.free.push( F.slot );
		falling.splice( falling.indexOf( F ), 1 );

	};

	hv.FALL_SLOTS = FALL_SLOTS;
	hv.felled = () => falling.map( ( F ) => ( { key: F.key, body: F.body } ) ); // (what's drawn felled: tests)
	hv.kindOf = ( key ) => world.nodes.get( key )?.t.fk ?? null;
	// (a felled tree as a body: trunk radius, trunk length, crown radius; its middle up the trunk — where the body is)
	const treeShape = ( F ) => {

		const k = F.t.fk.scale * F.t.s, H = F.F.top * k;
		return { r: Math.max( 0.15, F.n.r ), L: H * 0.9, cr: Math.max( 0.6, F.F.half * k * 0.55 ), mid: H * 0.45 };

	};
	const qa = new THREE.Quaternion(), va = new THREE.Vector3(), down = new THREE.Matrix4();
	const bodyFor = ( key ) => { if ( ! sim ) return null; for ( const b of sim.bodies.values() ) if ( b.desc.kind === 'tree' && b.desc.src === key ) return b; return null; };
	const pose = new Array( 7 );
	let adoptT = 0;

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
			if ( e.k === 'smash' && n ) { hv.chips( n.x, n.y + n.s * 0.4, n.z, 'stone', 14, 0.18 * Math.max( 0.8, n.s ), 4 ); hv.chips( n.x, n.y + n.s * 0.3, n.z, 'stone', 6, 0.3 * n.s, 2.5 ); hv.onSmash?.( n ); }
			if ( e.k === 'wreck' ) for ( const [ x, y, z ] of e.at3 ?? [] ) hv.chips( x, y + 1, z, 'wood', 8, 0.2, 3.5 );

		}

	};
	// (events from before I joined: not played)
	hv.skipEvents = () => { for ( const e of ws.events ) seenEvent = Math.max( seenEvent, e.n ); };

	// ---- a blow's target: the nearest tree trunk or rock in front, within reach (trees: their trunk's circle)
	hv.near = ( x, z, r ) => {

		const out = [];
		for ( const n of nodesAround( x, z, r + CELL + 3 ) ) if ( Math.hypot( n.x - x, n.z - z ) < r + n.r ) out.push( n );
		return out;

	};
	hv.target = ( x, y, z, yaw, reach ) => {

		const fx = Math.sin( yaw ), fz = Math.cos( yaw );
		let best = null, bd = Infinity;
		for ( const n of nodesAround( x, z, reach + CELL + 3 ) ) {

			if ( n.t.gone ) continue;
			const dx = n.x - x, dz = n.z - z, d = Math.hypot( dx, dz ), edge = d - n.r * ( n.kind === 'rock' ? 1.1 : 1 );
			if ( edge > reach || ( dx * fx + dz * fz ) < d * Math.cos( 1.1 ) - n.r ) continue; // (in reach, and ahead)
			if ( n.kind === 'rock' ? y > n.y + n.s * 1.2 || y < n.y - 2 : Math.abs( y - n.y ) > 2.5 ) continue;
			if ( edge < bd ) { bd = edge; best = n; }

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
					// (its body, where it lies: whoever runs the world makes it)
					const S = treeShape( F ), qq = qa.setFromAxisAngle( F.axis, F.a ), o = va.set( 0, S.mid, 0 ).applyQuaternion( qq ).add( at );
					hv.onLanded?.( { key: F.key, p: [ o.x, o.y + 0.15, o.z ], q: [ qq.x, qq.y, qq.z, qq.w ], size: [ S.r, S.L, S.cr ], mass: Math.min( 160, Math.max( 50, 40 * S.L * S.r ) ) } );
					const h = ( F.n.s ?? 1 ) * 9;
					for ( let k = 1; k <= 3; k ++ ) hv.chips( at.x + F.dir[ 0 ] * h * k / 4, at.y + 0.3, at.z + F.dir[ 1 ] * h * k / 4, 'bark', 4, 0.16, 2.5 );

				}

			} else if ( F.body === null && sim && ( F.body = bodyFor( F.key )?.id ?? null ) !== null ) {

				// (now a body: below)

			} else if ( F.body !== null ) {

				const b = sim.bodies.get( F.body );
				if ( ! b ) { endFall( F ); continue; }
				// (where its body is, its middle; shrinking away at the end of its time)
				sim.pose( F.body, pose );
				const k = b.desc.die ? Math.min( 1, Math.max( 0.001, ( b.desc.die - sim.drawTick() ) / 90 ) ) : 1, S = treeShape( F );
				m4.compose( v.set( pose[ 0 ], pose[ 1 ], pose[ 2 ] ), q.set( pose[ 3 ], pose[ 4 ], pose[ 5 ], pose[ 6 ] ), sc.setScalar( k ) ).multiply( down.makeTranslation( 0, - S.mid, 0 ) ).multiply( F.local );
				for ( const m of F.F.meshes ) { m.setMatrixAt( F.slot, m4 ); m.instanceMatrix.needsUpdate = true; }
				continue;

			} else if ( F.age - F.landed > ( sim?.physics ? 2.5 : 1.2 ) ) { // (no body come: as before, sinking away)

				// lying a moment, then sinking into the ground and shrinking away
				const k = Math.min( 1, ( F.age - F.landed - 1.2 ) / 1.3 );
				F.sink = k * 1.5; F.shrink = 1 - 0.6 * k;
				if ( k >= 1 ) { endFall( F ); continue; }

			}
			if ( F.body !== null ) continue; // (its first frame as a body: drawn from the next)
			// (toppled about its foot, sunk, shrunk — then the tree in its own frame)
			m4.compose( v.set( at.x, at.y - F.sink, at.z ), q.setFromAxisAngle( F.axis, F.a ), sc.setScalar( F.shrink ) ).multiply( F.local );
			for ( const m of F.F.meshes ) { m.setMatrixAt( F.slot, m4 ); m.instanceMatrix.needsUpdate = true; }

		}

		// (felled trees lying about that I didn't see fall — joined since: drawn too, a slot free)
		if ( sim && ( adoptT += dt ) > 0.5 ) {

			adoptT = 0;
			for ( const b of sim.bodies.values() ) {

				if ( b.desc.kind !== 'tree' || falling.some( ( F ) => F.body === b.id || ( F.body === null && F.key === b.desc.src ) ) ) continue;
				const n = world.nodes.get( b.desc.src ), F = n && fallKinds.get( n.t.fk );
				if ( ! F?.free.length ) continue;
				fell( n, [ 0, 1 ] );
				const e = falling[ falling.length - 1 ];
				e.body = b.id; e.landed = 0; e.a = 1.45;

			}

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
