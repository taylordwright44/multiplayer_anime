// Generation worker (world.js runs one per core):
//   band  heights, ground colours and biome weights of rows j0 … j1 of a grid (the far lands')
//   grid  a tile of the walkable world's grid (grid.js), for the page's cache
//   scan  what grows and stands in a band of the walkable world (scan.js), from the grid worked out here
//   tile  given heights ( hs ), or the walkable world's own ( inner: worked out here, every step cells from x0, z0):
//         a terrain tile's mesh (grid + skirts) and its meshlets — createMeshlets() (meshoptimizer: clusters and the
//         chain of simplified levels) is the slow part of loading a big world; it runs here, in parallel, instead of on
//         the page one geometry per frame. The page hands the result to the pipeline (meshlet-adopt.js)

import * as THREE from 'three/webgpu';
import { createMeshlets, ready } from 'three/addons/utils/MeshletGeometryUtils.js';
import { createTerrain } from './terrain-gen.js';
import { gridBlock, createGridCache, GT } from './grid.js';
import { scanBand } from './scan.js';

let T = null;

self.onmessage = async ( e ) => {

	const msg = e.data;
	if ( msg.type === 'init' ) {

		T = createTerrain( msg.seed, msg.half ); // (the world's size: where the land ends in the sea)
		await ready;
		self.postMessage( { type: 'ready' } );

	} else if ( msg.type === 'band' ) {

		const r = gridBlock( T, msg.x0, msg.z0 + msg.j0 * msg.spacing, msg.spacing, msg.cols, msg.j1 - msg.j0 + 1 );
		self.postMessage( { type: 'band', id: msg.id, ...r }, [ r.h.buffer, r.rgba.buffer, r.bio.buffer ] );

	} else if ( msg.type === 'grid' ) {

		const r = gridBlock( T, - msg.half + msg.ti * GT * msg.cell, - msg.half + msg.tj * GT * msg.cell, msg.cell, GT + 1, GT + 1 );
		self.postMessage( { type: 'grid', id: msg.id, ti: msg.ti, tj: msg.tj, ...r }, [ r.h.buffer, r.rgba.buffer, r.bio.buffer ] );

	} else if ( msg.type === 'scan' ) {

		const G = createGridCache( T, { half: msg.half, cell: msg.cell, max: 1200 } );
		const r = scanBand( { G, seed: msg.seed, half: msg.half, cell: msg.cell, keepOut: msg.keepOut, pack: msg.pack, z0: msg.z0, z1: msg.z1, mid: msg.mid } );
		self.postMessage( { type: 'scan', id: msg.id, ...r, made: G.stats.made }, [ r.plants.buffer, r.rocks.buffer, r.lanterns.buffer, r.mid.h.buffer, r.mid.rgba.buffer, r.mid.bio.buffer ] );

	} else if ( msg.type === 'tile' ) {

		if ( msg.inner ) msg.hs = innerHeights( msg );
		const r = tile( msg );
		self.postMessage( { type: 'tile', id: msg.id, ...r }, r.transfer );

	}

};

// an inner tile's ( n + 3 )² heights: vertices every step cells from vertex ( i0, j0 ) with a border of one, clamped at
// the walkable world's edges (as its grid: N cells a side)
function innerHeights( { n, i0, j0, step, half, cell } ) {

	const S = n + 3, out = new Float32Array( S * S ), N = Math.round( 2 * half / cell );
	for ( let j = 0; j < S; j ++ ) for ( let i = 0; i < S; i ++ ) {

		const gi = Math.min( N, Math.max( 0, i0 + ( i - 1 ) * step ) ), gj = Math.min( N, Math.max( 0, j0 + ( j - 1 ) * step ) );
		const x = - half + gi * cell, z = - half + gj * cell;
		out[ j * S + i ] = T.height( x, z, T.fields( x, z ) );

	}
	return out;

}

// hs: ( n + 3 )² heights, the tile's ( n + 1 )² vertices with a one-vertex border; positions relative to the tile centre
function tile( { n, spacing, hs, skirt } ) {

	const S = n + 3, V = n + 1, half = n * spacing / 2;
	const H = ( i, j ) => hs[ ( j + 1 ) * S + i + 1 ];
	const pos = [], nrm = [], idx = [];
	for ( let j = 0; j < V; j ++ ) for ( let i = 0; i < V; i ++ ) {

		pos.push( i * spacing - half, H( i, j ), j * spacing - half );
		const nx = - ( H( i + 1, j ) - H( i - 1, j ) ) / ( 2 * spacing ), nz = - ( H( i, j + 1 ) - H( i, j - 1 ) ) / ( 2 * spacing );
		const l = Math.hypot( nx, 1, nz );
		nrm.push( nx / l, 1 / l, nz / l );

	}

	// cells: diagonal v00–v11, counter-clockwise from above (world.js heightAt interpolates the same triangles)
	for ( let j = 0; j < n; j ++ ) for ( let i = 0; i < n; i ++ ) {

		const a = j * V + i, b = a + 1, c = a + V, d = c + 1;
		idx.push( a, c, d, a, d, b );

	}

	// skirts: the border hangs `skirt` m down, facing outward — they fill the cracks where neighbouring tiles sit at
	// different levels of detail (each tile is simplified on its own)
	const edges = [
		{ list: [ ...Array( V ).keys() ].map( ( i ) => i ), out: [ 0, - 1 ] }, // j = 0: −z
		{ list: [ ...Array( V ).keys() ].map( ( i ) => n * V + i ), out: [ 0, 1 ] }, // +z
		{ list: [ ...Array( V ).keys() ].map( ( j ) => j * V ), out: [ - 1, 0 ] }, // i = 0: −x
		{ list: [ ...Array( V ).keys() ].map( ( j ) => j * V + n ), out: [ 1, 0 ] } // +x
	];
	for ( const { list, out } of edges ) {

		const base = pos.length / 3;
		for ( const v of list ) { pos.push( pos[ v * 3 ], pos[ v * 3 + 1 ] - skirt, pos[ v * 3 + 2 ] ); nrm.push( nrm[ v * 3 ], nrm[ v * 3 + 1 ], nrm[ v * 3 + 2 ] ); }
		for ( let k = 0; k < list.length - 1; k ++ ) {

			const a = list[ k ], b = list[ k + 1 ], a2 = base + k, b2 = base + k + 1;
			// winding: (a, b, a2) has the normal (b − a) × (a2 − a) ∝ ( ez, 0, −ex ): keep it if that faces outward
			const ex = pos[ b * 3 ] - pos[ a * 3 ], ez = pos[ b * 3 + 2 ] - pos[ a * 3 + 2 ];
			if ( ez * out[ 0 ] - ex * out[ 1 ] > 0 ) idx.push( a, b, a2, b, b2, a2 ); else idx.push( a, a2, b, b, a2, b2 );

		}

	}

	const g = new THREE.BufferGeometry();
	const P = new Float32Array( pos ), N = new Float32Array( nrm ), I = new Uint32Array( idx );
	g.setAttribute( 'position', new THREE.BufferAttribute( P, 3 ) );
	g.setAttribute( 'normal', new THREE.BufferAttribute( N, 3 ) );
	g.setIndex( new THREE.BufferAttribute( I, 1 ) );
	const c = createMeshlets( g );
	const own = ( a ) => ( a.byteOffset === 0 && a.byteLength === a.buffer.byteLength ? a : a.slice() );
	const raw = {
		vertexArray: own( c.vertexArray ), indexArray: own( c.indexArray ), chunkArray: own( c.chunkArray ), stride: c.stride, chunkCount: c.chunkCount,
		lodOffsets: c.lodOffsetValues.map( ( v ) => [ v.x, v.y, v.z, v.w ] ), lodTriangleEnds: c.lodTriangleEnds, lodCount: c.lodCount, maxChunks: c.maxChunks,
		attributeLayout: [ ...c.attributeLayout ], instancedAttributes: c.instancedAttributes, layoutKey: c.layoutKey,
		bs: [ ...c.boundingSphere.center.toArray(), c.boundingSphere.radius ], bb: [ ...c.boundingBox.min.toArray(), ...c.boundingBox.max.toArray() ]
	};
	return { P, N, I, raw, transfer: [ P.buffer, N.buffer, I.buffer, raw.vertexArray.buffer, raw.indexArray.buffer, raw.chunkArray.buffer ] };

}
