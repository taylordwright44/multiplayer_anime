// Terrain streaming: the ground as a quadtree of tiles, each TILE × TILE cells. Level 0 is the finest (the world's
// cell, 4 m: 256 m tiles); each level up doubles the cell and the tile (8 m: 512 m, 16 m: 1 km, 32 m: 2 km). The top
// level's cell is the outer ring's (OCELL): the roots tile the whole outer square, the ones over the walkable world
// split towards the camera, the outer ones never (their heights exist only at OCELL).
//
// A node splits while the camera is within SPLIT × its width (its children: 1.5 × theirs × 2 = 3 of their widths) (horizontally, and its height above the ground counts
// too: flying high, the ground coarsens). The leaves wanted are built by the generation workers (gen-worker.js tile:
// the mesh and its meshlets) a few at a time, nearest first; until a node's four children are all built it stays
// shown in their place, so the ground never has holes. Built nodes not shown are hidden, then dropped after KEEP s
// unless wanted again (their geometry disposed: three's meshlet pipeline reuses their room, patches/three+0.187.0.patch).
//
// Heights come from the grids built at load (the walkable world's at its cell, the outer ring's at OCELL), sampled
// every 2^level points. Gameplay, the map and the shading still read those grids: only the meshes stream here.

import * as THREE from 'three/webgpu';
import { adoptClusters } from './meshlet-adopt.js';

// (URL: tsplit= tkeep= to try others)
const q = typeof location !== 'undefined' ? new URLSearchParams( location.search ) : new URLSearchParams();
const SPLIT = q.has( 'tsplit' ) ? + q.get( 'tsplit' ) : 1.5, KEEP = q.has( 'tkeep' ) ? + q.get( 'tkeep' ) : 8, CAST = 400;

/**
 * @param {Object} o
 * @param {THREE.Scene} o.scene
 * @param {Object} o.pool — the generation workers (world.js workerPool): run( msg, transfer ) → Promise
 * @param {Object} o.fine — the walkable world's grid, as it's laid out { cols, spacing, x0, z0, half } (its heights: the
 *   workers', gen-worker.js)
 * @param {Object} o.coarse — the outer ring's grid, the same
 * @param {number} o.tile — cells per tile side
 * @param {number} o.half — the walkable world's half width, m
 * @param {number} o.ohalf — the outer ring's half width, m
 * @param {THREE.Material} o.innerMat, o.outerMat
 * @param {Object} o.pipeline — the meshlet pipeline (or another: no meshlets then)
 * @param {Function} o.heightAt — ( x, z ) → the ground's height
 * @param {number} [o.jobs=8] — tiles being built at once
 */
export function createTerrainStream( { scene, pool, fine, coarse, tile, half, ohalf, innerMat, outerMat, pipeline, heightAt, jobs = 8 } ) {

	const top = Math.round( Math.log2( coarse.spacing / fine.spacing ) );
	if ( 2 ** top * fine.spacing !== coarse.spacing ) throw new Error( `terrain stream: the outer cell (${ coarse.spacing } m) isn't the inner one (${ fine.spacing } m) × a power of two` );
	const width = ( level ) => tile * fine.spacing * 2 ** level;
	// above the top level, up to two more (4 km, 8 km tiles at the default sizes): the far ground in fewer, bigger
	// tiles — the same OCELL vertex spacing (res: vertices a side), so it looks the same and the meshlets' levels
	// thin it as before, but each tile costs the renderer per pass and per view whatever its size
	let up = 2;
	while ( up > 0 && Math.abs( 2 * ohalf / width( top + up ) % 1 ) > 1e-9 ) up --;
	const rootLevel = top + up, roots = Math.round( 2 * ohalf / width( rootLevel ) );
	const res = ( n ) => tile * 2 ** Math.max( 0, n.level - top );
	const nodes = new Map(); // key → node
	const meshes = new Set(); // the built nodes' meshes
	let pending = 0, built = 0, dropped = 0, tris = 0, adoptMs = 0, updateMs = 0;

	const node = ( level, i, j ) => {

		const key = level + ':' + i + ':' + j;
		let n = nodes.get( key );
		if ( n ) return n;
		const w = width( level ), x0 = - ohalf + i * w, z0 = - ohalf + j * w;
		const inner = x0 >= - half - 1e-6 && x0 + w <= half + 1e-6 && z0 >= - half - 1e-6 && z0 + w <= half + 1e-6;
		// (mixed: part walkable world, part outer ring — split, whatever its distance)
		const mixed = ! inner && x0 < half - 1e-6 && x0 + w > - half + 1e-6 && z0 < half - 1e-6 && z0 + w > - half + 1e-6;
		n = { key, level, i, j, x0, z0, w, inner, mixed, mesh: null, job: false, seen: 0, children: null };
		nodes.set( key, n );
		return n;

	};
	const kids = ( n ) => n.children ?? ( n.children = [ [ 0, 0 ], [ 1, 0 ], [ 0, 1 ], [ 1, 1 ] ].map( ( [ a, b ] ) => node( n.level - 1, n.i * 2 + a, n.j * 2 + b ) ) );

	// ( tile + 3 )² heights: the tile's vertices and a border of one (its normals), every `step` points of the grid
	const heights = ( n ) => {

		const g = n.inner ? fine : coarse, step = n.inner ? 2 ** n.level : 1;
		const i0 = Math.round( ( n.x0 - g.x0 ) / g.spacing ), j0 = Math.round( ( n.z0 - g.z0 ) / g.spacing );
		const S = res( n ) + 3, out = new Float32Array( S * S ), c = g.cols;
		for ( let j = 0; j < S; j ++ ) for ( let i = 0; i < S; i ++ ) {

			const gi = Math.min( c - 1, Math.max( 0, i0 + ( i - 1 ) * step ) ), gj = Math.min( c - 1, Math.max( 0, j0 + ( j - 1 ) * step ) );
			out[ j * S + i ] = g.h[ gj * c + gi ];

		}

		return out;

	};

	const build = ( n ) => {

		n.job = true; pending ++;
		const r0 = res( n ), spacing = n.w / r0;
		// skirts deep enough for the step to a neighbour a level or two coarser
		const skirt = n.inner ? Math.min( 80, 16 * 2 ** n.level ) : 80;
		// (the walkable world's heights: the worker's own, from the seed — no grid of it here; the far lands': theirs)
		const hs = n.inner ? null : heights( n );
		const msg = n.inner
			? { type: 'tile', n: r0, spacing, skirt, inner: true, i0: Math.round( ( n.x0 - fine.x0 ) / fine.spacing ), j0: Math.round( ( n.z0 - fine.z0 ) / fine.spacing ), step: 2 ** Math.min( n.level, top ), half: fine.half, cell: fine.spacing }
			: { type: 'tile', n: r0, spacing, hs, skirt };
		return pool.run( msg, hs ? [ hs.buffer ] : [] ).then( ( r ) => {

			pending --; n.job = false;
			if ( closed ) return;
			const t0 = performance.now();
			const geo = new THREE.BufferGeometry();
			geo.setAttribute( 'position', new THREE.BufferAttribute( r.P, 3 ) );
			geo.setAttribute( 'normal', new THREE.BufferAttribute( r.N, 3 ) );
			geo.setIndex( new THREE.BufferAttribute( r.I, 1 ) );
			geo.computeBoundingSphere(); geo.computeBoundingBox();
			if ( pipeline?.isMeshletDrawingPipeline ) adoptClusters( pipeline, geo, r.raw );
			const mesh = new THREE.Mesh( geo, n.inner ? innerMat : outerMat );
			mesh.position.set( n.x0 + n.w / 2, 0, n.z0 + n.w / 2 );
			mesh.receiveShadow = true;
			mesh.castShadow = false;
			mesh.visible = false;
			mesh.matrixAutoUpdate = false; mesh.updateMatrix();
			mesh.userData.terrainLevel = n.level;
			scene.add( mesh );
			meshes.add( mesh );
			n.mesh = mesh; n.tris = r.I.length / 3; tris += n.tris; built ++;
			n.seen = now;
			adoptMs += performance.now() - t0;

		} );

	};

	const drop = ( n ) => {

		const m = n.mesh;
		n.mesh = null; tris -= n.tris; dropped ++;
		meshes.delete( m );
		m.removeFromParent();
		m.geometry.dispose();

	};

	// the camera's distance to a node: to its square on the ground, and its height above the ground
	let cx = 0, cy = 0, cz = 0, ground = 0, now = 0, closed = false;
	const distance = ( n ) => {

		const dx = Math.max( n.x0 - cx, 0, cx - ( n.x0 + n.w ) ), dz = Math.max( n.z0 - cz, 0, cz - ( n.z0 + n.w ) );
		return Math.hypot( dx, dz, Math.max( 0, cy - ground ) );

	};
	const split = ( n ) => n.level > top ? n.mixed || distance( n ) < SPLIT * n.w : n.level > 0 && n.inner && distance( n ) < SPLIT * n.w;

	// the leaves wanted (want), and what's shown: a cover of the ground by built nodes, the wanted ones where built
	const want = [];
	const wanted = ( n ) => { if ( split( n ) ) for ( const k of kids( n ) ) wanted( k ); else want.push( n ); };
	const builtCover = ( n, out ) => { // n itself if built, else all four children's (none if one can't)

		if ( n.mesh ) { out.push( n ); return true; }
		if ( n.level === 0 || ! n.children ) return false;
		const at = out.length;
		for ( const k of n.children ) if ( ! builtCover( k, out ) ) { out.length = at; return false; }
		return true;

	};
	const cover = ( n, out ) => {

		if ( ! split( n ) ) return builtCover( n, out );
		const at = out.length;
		let all = true;
		for ( const k of kids( n ) ) if ( ! cover( k, out ) ) { all = false; break; }
		if ( all ) return true;
		out.length = at;
		if ( n.mesh ) { out.push( n ); return true; }
		return false;

	};

	const shown = new Set();
	const update = ( pos ) => {

		const t0 = performance.now();
		now = t0 / 1000;
		cx = pos.x; cy = pos.y; cz = pos.z;
		ground = heightAt( THREE.MathUtils.clamp( cx, - half, half ), THREE.MathUtils.clamp( cz, - half, half ) );

		want.length = 0;
		for ( let j = 0; j < roots; j ++ ) for ( let i = 0; i < roots; i ++ ) wanted( node( rootLevel, i, j ) );

		// build the wanted leaves not built, nearest first
		if ( pending < jobs ) {

			const todo = want.filter( ( n ) => ! n.mesh && ! n.job );
			if ( todo.length ) {

				todo.sort( ( a, b ) => distance( a ) / a.w - distance( b ) / b.w );
				for ( const n of todo ) { if ( pending >= jobs ) break; build( n ); }

			}

		}

		// what's shown
		const show = [];
		for ( let j = 0; j < roots; j ++ ) for ( let i = 0; i < roots; i ++ ) if ( ! cover( node( rootLevel, i, j ), show ) ) {

			// (a root not built yet: only before the first tiles are in — ready() waits for them)

		}

		const next = new Set( show );
		for ( const n of shown ) if ( ! next.has( n ) && n.mesh ) n.mesh.visible = false;
		for ( const n of next ) {

			n.seen = now;
			const m = n.mesh;
			m.visible = true;
			// shadow casters: only tiles the sun's shadow map can reach (each costs every shadow pass)
			const dx = Math.max( n.x0 - cx, 0, cx - ( n.x0 + n.w ) ), dz = Math.max( n.z0 - cz, 0, cz - ( n.z0 + n.w ) );
			m.castShadow = Math.hypot( dx, dz ) < CAST;

		}

		shown.clear();
		for ( const n of next ) shown.add( n );

		// drop the built nodes neither shown nor wanted for KEEP s (a few a frame)
		const wantSet = new Set( want );
		let k = 0;
		for ( const n of nodes.values() ) {

			if ( n.mesh && ! shown.has( n ) && ! wantSet.has( n ) && now - n.seen > KEEP ) { drop( n ); if ( ++ k >= 8 ) break; }

		}
		updateMs += performance.now() - t0;

	};

	return {
		update,
		/** resolves once the ground around ( x, z ) is built at the detail wanted there (while loading) */
		async ready( x, z, y = null, progress = null ) {

			const p = { x, y: y ?? heightAt( x, z ) + 2, z };
			let total = 0;
			for ( ;; ) {

				update( p );
				const missing = want.filter( ( n ) => ! n.mesh ).length;
				total = Math.max( total, missing );
				if ( progress && total ) progress( 1 - missing / total );
				if ( missing === 0 ) { update( p ); return; }
				await new Promise( ( r ) => setTimeout( r, 16 ) );

			}

		},
		get stats() {

			const levels = [];
			for ( const n of shown ) levels[ n.level ] = ( levels[ n.level ] ?? 0 ) + 1;
			return { shown: shown.size, built: meshes.size, pending, made: built, dropped, tris, adoptMs, updateMs, levels: [ ...levels ].map( ( v ) => v ?? 0 ) };

		},
		meshes,
		dispose() { closed = true; for ( const m of meshes ) { m.removeFromParent(); m.geometry.dispose(); } meshes.clear(); }
	};

}
