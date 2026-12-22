// Levels of detail for leaf-card crowns (the pack's trees and bushes) without pops.
//
// three's meshlet levels (MeshletGeometryUtils.createMeshlets) come from meshoptimizer: a card crown is thousands of
// disconnected quads, so the simplifier prunes whole cards (or simplifySloppy fuses them) and every level switch drops
// a visible handful of leaves at once. Here the levels are subsets of the cards instead, chosen by a random rank per
// card: level k keeps the cards with rank < KEEP[ k ]. The card material (world.js) dissolves each card before the
// level that drops it is selected — it reads the same LOD inputs as the pipeline's culling pass (the camera position,
// lodScale and lodThreshold, mirrored by updateCardLod(); the instance's bounding-sphere centre and scale from an instanced attribute) —
// so no card ever appears or vanishes whole; the cards that stay grow (their alpha cut widens) to keep the crown full.
//
// In this game (forest.js) a kind's tree meshes are slots refilled as the player moves, and the felled-tree pool
// (game/harvest.js) draws the same parts: each mesh gets its own geometry (cardGeometry: the vertex data shared, its
// own per-instance attribute), written whenever a slot gets a tree (writeCardLod).
//
// The cluster data is built here like createMeshlets() (three r187) builds it, one cluster list per level over one
// vertex buffer, and handed to the pipeline by meshlet-adopt.js (PRIVATE API, see there).

import * as THREE from 'three/webgpu';
import { MeshoptClusterizer } from 'three/addons/libs/meshopt_clusterizer.module.js';
import { attribute, distance, float, max, min, smoothstep, uniform, varying } from 'three/tsl';
import { adoptClusters } from './meshlet-adopt.js';
import { mulberry32 } from './lib/noise.js';

const MESHLET_SIZE = 64, MAX_VERTICES = MESHLET_SIZE * 3, MAX_LODS = 6;

// the fraction of the cards each level keeps, and where thinning starts: ~metres per pixel at the crown's centre
// (distance × threshold / ( scale × lodScale ); lodScale ≈ 800 at 1080p, 68° — so ~35 m for a tree of scale 1,
// half the cards at ~70 m, a quarter at ~140 m, an eighth from ~280 m)
export const KEEP = [ 1, 0.5, 0.25, 0.125 ];
export const U0 = 0.044;
const FADE = 0.5; // a card fades out while the kept fraction goes from rank / FADE down to its rank

// a 'card' attribute (float): one random rank per connected piece of the index (a card and its reversed copy share
// their vertices, so they are one piece)
export function rankCards( geometry, seed = 1 ) {

	const n = geometry.attributes.position.count, idx = geometry.index.array;
	const parent = new Int32Array( n ).map( ( _, i ) => i );
	const find = ( i ) => { while ( parent[ i ] !== i ) { parent[ i ] = parent[ parent[ i ] ]; i = parent[ i ]; } return i; };
	for ( let t = 0; t < idx.length; t += 3 ) {

		const a = find( idx[ t ] );
		parent[ find( idx[ t + 1 ] ) ] = a; parent[ find( idx[ t + 2 ] ) ] = a;

	}

	const rand = mulberry32( seed ), rankOf = new Map(), rank = new Float32Array( n );
	for ( let i = 0; i < n; i ++ ) {

		const r = find( i );
		if ( ! rankOf.has( r ) ) rankOf.set( r, rand() );
		rank[ i ] = rankOf.get( r );

	}

	geometry.setAttribute( 'card', new THREE.BufferAttribute( rank, 1 ) );
	return { cards: rankOf.size };

}

// a geometry for one instanced mesh of cards: the base's vertex data shared, its own 'cardLod' instanced attribute
// (capacity slots; near: every slot reads as near, all cards drawn — for meshes keeping the pipeline's own levels)
export function cardGeometry( base, capacity, { near = false } = {} ) {

	const g = new THREE.BufferGeometry();
	for ( const k in base.attributes ) g.setAttribute( k, base.attributes[ k ] );
	g.setIndex( base.index );
	if ( ! base.boundingSphere ) base.computeBoundingSphere();
	g.boundingSphere = base.boundingSphere.clone();
	g.boundingBox = base.boundingBox?.clone() ?? null;
	const data = new Float32Array( Math.max( 1, capacity ) * 4 );
	if ( near ) for ( let i = 0; i < data.length; i += 4 ) data[ i + 3 ] = 1e9;
	g.setAttribute( 'cardLod', new THREE.InstancedBufferAttribute( data, 4 ) );
	return g;

}

// slot i's LOD inputs from its instance matrix (a column-major array of 16, at offset o)
const _m = new THREE.Matrix4(), _c = new THREE.Vector3();
export function writeCardLod( geometry, i, matrixArray, o = 0 ) {

	_m.fromArray( matrixArray, o );
	_c.copy( geometry.boundingSphere.center ).applyMatrix4( _m );
	geometry.attributes.cardLod.array.set( [ _c.x, _c.y, _c.z, _m.getMaxScaleOnAxis() ], i * 4 );

}

// the per-instance LOD inputs: the world centre of the geometry's bounding sphere and the scale, as the pipeline's
// culling pass computes them (matrixWorld × sphere centre; the instance's largest axis scale). Call after the
// instance matrices are set; the mesh's own matrix must be the identity (as world.js places them).
export function setLodInputs( mesh ) {

	const g = mesh.geometry;
	if ( ! g.boundingSphere ) g.computeBoundingSphere();
	const n = mesh.instanceMatrix.count, data = new Float32Array( n * 4 ), m = new THREE.Matrix4(), c = new THREE.Vector3();
	for ( let i = 0; i < n; i ++ ) {

		mesh.getMatrixAt( i, m );
		c.copy( g.boundingSphere.center ).applyMatrix4( m );
		data.set( [ c.x, c.y, c.z, m.getMaxScaleOnAxis() ], i * 4 );

	}

	g.setAttribute( 'cardLod', new THREE.InstancedBufferAttribute( data, 4 ) );

}

// the cluster levels for the pipeline (await MeshletGeometryUtils.ready first)
export function adoptCardLevels( pipeline, geometry ) {

	const pos = geometry.attributes.position, nrm = geometry.attributes.normal, uvA = geometry.attributes.uv;
	const rank = geometry.attributes.card.array;
	const n = pos.count;
	const extras = Object.keys( geometry.attributes )
		.filter( ( k ) => k !== 'position' && k !== 'normal' && k !== 'uv' && geometry.attributes[ k ].isInstancedBufferAttribute !== true && geometry.attributes[ k ].itemSize <= 4 );
	const stride = 2 + extras.length;
	const vertexArray = new Float32Array( n * stride * 4 ), positions = new Float32Array( n * 3 );
	for ( let i = 0; i < n; i ++ ) {

		const x = pos.getX( i ), y = pos.getY( i ), z = pos.getZ( i );
		positions.set( [ x, y, z ], i * 3 );
		vertexArray.set( [ x, y, z, uvA ? uvA.getX( i ) : 0, nrm.getX( i ), nrm.getY( i ), nrm.getZ( i ), uvA ? uvA.getY( i ) : 0 ], i * stride * 4 );
		extras.forEach( ( k, e ) => { const a = geometry.attributes[ k ]; for ( let c = 0; c < a.itemSize; c ++ ) vertexArray[ ( i * stride + 2 + e ) * 4 + c ] = a.getComponent( i, c ); } );

	}

	const all = geometry.index.array;
	const lods = KEEP.map( ( keep, k ) => {

		const kept = [];
		for ( let t = 0; t < all.length; t += 3 ) if ( rank[ all[ t ] ] < keep ) kept.push( all[ t ], all[ t + 1 ], all[ t + 2 ] );
		const indices = new Uint32Array( kept );
		const meshlets = MeshoptClusterizer.buildMeshlets( indices, positions, 3, MAX_VERTICES, MESHLET_SIZE, 0.25 );
		const bounds = MeshoptClusterizer.computeMeshletBounds( meshlets, positions, 3 );
		// the level is selected once metres per pixel reach U0 / keep: by then its dropped cards have faded out
		return { meshlets, bounds, error: k === 0 ? 0 : U0 / keep * 1.02, numChunks: meshlets.meshletCount };

	} );

	const chunkCount = lods.reduce( ( s, l ) => s + l.numChunks, 0 );
	const indexArray = new Uint32Array( chunkCount * MESHLET_SIZE * 3 ), chunkArray = new Float32Array( chunkCount * 8 );
	let chunk = 0;
	for ( const lod of lods ) {

		lod.chunkStart = chunk; lod.triangleStart = chunk * MESHLET_SIZE;
		for ( let m = 0; m < lod.numChunks; m ++, chunk ++ ) {

			const ml = MeshoptClusterizer.extractMeshlet( lod.meshlets, m ), tris = ml.triangles.length / 3;
			for ( let t = 0; t < MESHLET_SIZE; t ++ ) for ( let j = 0; j < 3; j ++ ) indexArray[ ( chunk * MESHLET_SIZE + t ) * 3 + j ] = t < tris ? ml.vertices[ ml.triangles[ t * 3 + j ] ] : ml.vertices[ 0 ];
			const b = lod.bounds[ m ];
			chunkArray.set( [ b.centerX, b.centerY, b.centerZ, b.radius, b.coneAxisX, b.coneAxisY, b.coneAxisZ, b.coneCutoff ], chunk * 8 );

		}

	}

	const lodOffsets = [ ...Array( MAX_LODS ).keys() ].map( ( i ) => lods[ i ] ? [ lods[ i ].triangleStart, lods[ i ].numChunks * MESHLET_SIZE, lods[ i ].chunkStart, lods[ i ].error ] : [ 0, 0, 0, 0 ] );
	const instancedAttributes = Object.keys( geometry.attributes )
		.filter( ( k ) => geometry.attributes[ k ].isInstancedBufferAttribute === true && geometry.attributes[ k ].itemSize <= 4 )
		.map( ( name ) => ( { name, itemSize: geometry.attributes[ name ].itemSize } ) );
	const attributeLayout = extras.map( ( k, e ) => [ k, { offset: 2 + e, itemSize: geometry.attributes[ k ].itemSize } ] );
	geometry.computeBoundingSphere(); geometry.computeBoundingBox();
	const bs = geometry.boundingSphere, bb = geometry.boundingBox;
	adoptClusters( pipeline, geometry, {
		vertexArray, stride, indexArray, chunkArray, chunkCount, lodOffsets,
		lodTriangleEnds: lods.map( ( l ) => ( l.chunkStart + l.numChunks ) * MESHLET_SIZE ),
		lodCount: lods.length, maxChunks: lods[ 0 ].numChunks, instancedAttributes, attributeLayout,
		layoutKey: extras.map( ( k ) => k + ':' + geometry.attributes[ k ].itemSize ).join( ',' ) + '|' + instancedAttributes.map( ( a ) => a.name + ':' + a.itemSize ).join( ',' ),
		bs: [ bs.center.x, bs.center.y, bs.center.z, bs.radius ], bb: [ bb.min.x, bb.min.y, bb.min.z, bb.max.x, bb.max.y, bb.max.z ]
	} );
	return lods.map( ( l ) => l.numChunks * MESHLET_SIZE );

}

// the pipeline's LOD view, as MeshletDrawingPipeline._drawBatches() sets it for its culling (its uniforms belong to
// each view's culling object, not the pipeline): call before rendering the main view
const uLodPos = uniform( new THREE.Vector3() ), uLodScale = uniform( 1 ), uLodThr = uniform( 1 );
export function updateCardLod( camera, height, pipeline ) {

	uLodPos.value.setFromMatrixPosition( camera.matrixWorld );
	uLodScale.value = camera.projectionMatrix.elements[ 5 ] * Math.floor( height ) / 2;
	uLodThr.value = pipeline?.lodThreshold ?? 1;

}

// for the card material: { keep, visible } — keep: the fraction of the cards drawn at this instance's distance
// (per instance, a varying); visible: 1 … 0 as this card fades (per fragment, from its rank). Off (no card levels,
// e.g. without the meshlet pipeline): all cards, no fade.
export function cardFade( on ) {

	if ( ! on ) return { keep: float( 1 ), visible: float( 1 ) };
	const lod = attribute( 'cardLod', 'vec4' );
	const u = distance( uLodPos, lod.xyz ).mul( uLodThr ).div( lod.w.mul( uLodScale ) );
	const last = KEEP[ KEEP.length - 1 ];
	const raw = varying( min( float( 1 ), float( U0 ).div( max( u, 1e-6 ) ) ) );
	const rank = attribute( 'card', 'float' );
	// (the last level's cards never fade: beyond its distance they are all there is)
	const visible = rank.lessThan( last ).select( float( 1 ), float( 1 ).sub( smoothstep( raw.mul( FADE ), raw, rank ) ) );
	return { keep: max( raw, last ), visible };

}
