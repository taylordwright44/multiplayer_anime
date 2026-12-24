// Trees for a big world. The meshlet pipeline's levels of detail stop at one cluster (64 triangles) per mesh, and a
// tree is two or three meshes (wood, leaves, the shadow stand-in): a far tree a few pixels across still costs ~130
// triangles and the culling of its clusters, every frame, for each of ~170 000 trees — what a phone can't afford
// looking over a forest. So, as open-world games do:
//   - near: the real trees (meshlets, shadows, sway) in a ring of chunks around the player, refilled as the player
//     crosses chunks (the grass's scheme). Bushes too (no far version: a few pixels at that distance)
//   - far: an impostor per tree — one card, 2 triangles, turned to the camera about the vertical, showing the tree as
//     baked at load from VIEWS sides (orthographic, level): its colour and its normals (tree space) in two atlases. Lit
//     at runtime like the trees (toon bands, sun, hills' and clouds' shadow via receivedShadowNode, world.js), tinted
//     per tree where the bake marked leaves. Drawn without the meshlet pipeline (the geometry has no normal attribute,
//     which the pipeline requires): plain instanced draws, one per 1 km tile, frustum culled by tile. A tree in the
//     near ring collapses its card to a point (no area, dropped before rasterizing); so do trees under ~1.5 px.
import * as THREE from 'three/webgpu';
import { Fn, vec2, vec3, vec4, float, int, uniform, uniformArray, texture, uv, positionGeometry, positionWorld, normalWorld, cameraPosition,
	cameraViewMatrix, attribute, sin, cos, atan, floor, abs, max, min, mod, round, mix, step, length, dFdx, dFdy, log2, mrt, normalView } from 'three/tsl';
import { cardGeometry, writeCardLod, adoptCardLevels } from './card-lod.js';

const VIEWS = 8;

/**
 * @param {Object} o
 * @param {THREE.WebGPURenderer} o.renderer
 * @param {?Object} [o.pipeline] — the meshlet pipeline, for parts with cardLevels (leaf cards, card-lod.js)
 * @param {THREE.Scene} o.scene
 * @param {Object} o.source — the trees (world.js, scatter.js): { P: packed records ( x, y, z, s, rot, hue, fk: the kind's
 *   index in kinds, chunk ), inChunk( k, chunk ) → that chunk's trees of kind k as objects ( { x, y, z, s, rot, hue }, kept
 *   while near), all( k ) → every one (without impostors) }
 * @param {Array} o.kinds — { name, parts: [ { geo, mat, colors?, leaf?, cast?, shadowOnly?, cutout? } ],
 *   dy = 0, scale = 1, impostor = true }: the parts drawn at ( x, y + dy·s, z ), turned by rot, scaled by scale·s
 * @param {number} o.half — the world's half size, m
 * @param {number} [o.chunk=48] — the ring's chunks, m
 * @param {number} [o.ring=3] — chunks out from the player's (a 7 × 7 block)
 * @param {number} [o.shadowReach=360] — the shadow-only parts (a tree's shadow stand-in) in their own ring, this many m
 *   out (the sun's shadow map reaches 300 m): each costs every shadow view its object, and past it they cast nothing
 * @param {number} [o.cell=192] — an atlas cell, px
 * @param {THREE.Texture} o.gradientMap — the toon bands (world.js)
 * @param {Function} [o.rim] — ( strength ) => the rim light's emissive node (world.js)
 * @param {boolean} [o.impostors=true] — false: every tree real (meshlets), all placed once; no ring, no bake
 * @param {number} [o.tile=0] — without impostors: a kind's trees in a mesh per tile this many m across (0: one mesh a
 *   kind). A tree cut down or grown back changes its mesh, which the meshlet pipeline copies whole again; measured
 *   2026-12-19, tiles of 2 km (336 meshes) made a cut no smoother and cost ~0.5 ms a frame, so off
 */
export function createForest( { renderer, pipeline = null, scene, kinds, source, half, chunk = 48, ring = 3, shadowReach = 360, cell = 192, gradientMap, rim = null, impostors = true, tile = 0 } ) {

	const q = new THREE.Quaternion(), up = new THREE.Vector3( 0, 1, 0 ), v = new THREE.Vector3(), sv = new THREE.Vector3(), m4 = new THREE.Matrix4();
	const zero = new THREE.Matrix4().makeScale( 0, 0, 0 );
	const pick = ( arr, t ) => arr[ Math.floor( t * arr.length ) % arr.length ];
	const tint = ( colors, hue ) => pick( colors, hue ).clone().offsetHSL( ( hue - 0.5 ) * 0.03, 0, ( hue - 0.5 ) * 0.08 );
	const C0 = Math.floor( - half / chunk ), CN = Math.floor( half / chunk ) - C0 + 1; // chunk index offset, count per side
	const chunkOf = ( x ) => Math.floor( x / chunk ) - C0;

	// ---- near: per kind, its trees by chunk; the meshes sized for the fullest ring
	const allMeshes = [], P = source.P;
	const tileOf = ( x, z ) => tile > 0 ? Math.floor( x / tile ) + ',' + Math.floor( z / tile ) : '0';
	kinds.forEach( ( kind, k ) => { kind.counts = new Int32Array( CN * CN ); kind.recs = []; } );
	for ( let r = 0; r < P.n; r ++ ) { const kind = kinds[ P.fk[ r ] ]; if ( ! kind ) continue; kind.counts[ P.chunk[ r ] ] ++; kind.recs.push( r ); }
	for ( const kind of kinds ) kind.recs = Int32Array.from( kind.recs );
	for ( const kind of kinds ) {

		kind.dy ??= 0; kind.scale ??= 1;
		const counts = kind.counts, recs = kind.recs;

		// the fullest ( 2 ring + 1 )² block (summed-area table)
		const S = new Int32Array( ( CN + 1 ) * ( CN + 1 ) ), W = CN + 1;
		for ( let z = 0; z < CN; z ++ ) for ( let x = 0; x < CN; x ++ ) S[ ( z + 1 ) * W + x + 1 ] = counts[ z * CN + x ] + S[ z * W + x + 1 ] + S[ ( z + 1 ) * W + x ] - S[ z * W + x ];
		const capacityFor = ( r ) => {

			let capacity = 1;
			const n = 2 * r + 1;
			for ( let z = 0; z + n <= CN; z ++ ) for ( let x = 0; x + n <= CN; x ++ ) capacity = Math.max( capacity, S[ ( z + n ) * W + x + n ] - S[ z * W + x + n ] - S[ ( z + n ) * W + x ] + S[ z * W + x ] );
			return CN < n ? Math.max( capacity, recs.length ) : capacity;

		};
		const n = 2 * ring + 1;

		// the slots trees are drawn in: a group of meshes (one per part), its trees in slots, the free ones listed.
		// With impostors the ring's groups: the parts seen, and (a ring wider than shadowReach) the shadow-only ones
		// in a ring of their own; without, a group per tile, every tree placed once
		if ( impostors && CN >= n ) {

			const sRing = Math.min( ring, Math.ceil( shadowReach / chunk ) );
			const shadowParts = sRing < ring ? kind.parts.filter( ( p ) => p.shadowOnly ) : [];
			const seen = shadowParts.length ? kind.parts.filter( ( p ) => ! p.shadowOnly ) : kind.parts;
			kind.groups = [ makeGroup( kind, capacityFor( ring ), seen, ring, 'si' ) ];
			if ( shadowParts.length ) kind.groups.push( makeGroup( kind, capacityFor( sRing ), shadowParts, sRing, 'ss' ) );

		} else {

			// (the tiles' groups sized now, from the records; filled with the trees as objects at the first update)
			const tiles = new Map();
			for ( const r of recs ) { const k = tileOf( P.x[ r ], P.z[ r ] ); tiles.set( k, ( tiles.get( k ) ?? 0 ) + 1 ); }
			kind.tiles = new Map( [ ...tiles ].map( ( [ k, count ] ) => [ k, makeGroup( kind, count, kind.parts, Infinity, 'si' ) ] ) );

		}

	}
	function makeGroup( kind, capacity, parts, gring, key ) {

		const meshes = parts.map( ( part ) => {

			// (leaf cards with card levels: the mesh's own geometry — per-slot LOD inputs — and its cluster levels)
			const geo = part.cardLevels ? cardGeometry( part.geo, capacity ) : part.geo;
			if ( part.cardLevels ) adoptCardLevels( pipeline, geo );
			const mesh = new THREE.InstancedMesh( geo, part.mat, capacity );
			for ( let i = 0; i < capacity; i ++ ) mesh.setMatrixAt( i, zero );
			if ( part.colors ) for ( let i = 0; i < capacity; i ++ ) mesh.setColorAt( i, part.colors[ 0 ] );
			mesh.castShadow = part.cast ?? true; mesh.receiveShadow = true;
			if ( part.shadowOnly ) mesh.layers.set( 1 );
			mesh.frustumCulled = false;
			if ( kind.name && ! part.shadowOnly ) mesh.name = part.leaf ? kind.name : '';
			scene.add( mesh );
			allMeshes.push( mesh );
			return mesh;

		} );
		return { meshes, parts, ring: gring, key, slots: [], free: [], n: 0 }; // (key: the tree's field holding its slot)

	}

	let lastKey = null;
	// a kind with not one tree in the ring isn't drawn (the snowy ones, away from the snow: their slots cost time even
	// empty). Back at once when one comes in range, off only after a while without (what's drawn changing makes the
	// meshlet pipeline build its buffers anew); all of them drawn at first, so that none is compiled on the way
	// (and one mesh at a time: they come in at the ring's far edge)
	const REST = 600, back = [];
	let wait = 0;
	const rest = () => {

		for ( const kind of kinds ) for ( const g of kind.groups ?? [] ) {

			g.idle = g.n - g.free.length > 0 ? 0 : ( g.idle ?? 0 ) + 1;
			const on = g.idle < REST;
			if ( g.on === on ) continue;
			if ( g.on !== undefined ) for ( const m of g.meshes ) if ( on ) back.push( m ); else m.visible = false;
			g.on = on;

		}
		if ( back.length && ++ wait >= 5 ) { back.shift().visible = true; wait = 0; }

	};
	const wholeRing = typeof location !== 'undefined' && new URLSearchParams( location.search ).get( 'ringFill' ) === '1'; // (URL ringFill=1: the ring filled whole each step, as before)
	const center = { x: 1e9, z: 1e9 };
	const ZERO = zero.toArray( new Float32Array( 16 ) );
	// a tree into slot i of a group's meshes (its matrix worked out once, then kept: refilling the ring is copying)
	const arraysOf = ( g ) => g.meshes.map( ( m ) => m.instanceMatrix.array );
	const cardsOf = ( g ) => g.cards ??= g.meshes.filter( ( m ) => m.geometry.attributes.cardLod ).map( ( m ) => m.geometry );
	const colorsOf = ( g ) => g.meshes.map( ( m, k ) => ( g.parts[ k ].colors ? m.instanceColor.array : null ) );
	const place = ( g, kind, t, arrs, cols, i ) => {

		if ( ! t.m ) {

			q.setFromAxisAngle( up, t.rot );
			t.m = m4.compose( v.set( t.x, t.y + kind.dy * t.s, t.z ), q, sv.setScalar( kind.scale * t.s ) ).toArray( new Float32Array( 16 ) );

		}
		for ( let k = 0; k < arrs.length; k ++ ) {

			arrs[ k ].set( t.m, i * 16 );
			if ( cols[ k ] ) { t.tint ??= tint( g.parts[ k ].colors, t.hue ); t.tint.toArray( cols[ k ], i * 3 ); }

		}
		for ( const geo of cardsOf( g ) ) writeCardLod( geo, i, t.m );
		g.slots[ i ] = t; t[ g.key ] = i;

	};
	const updated = ( g, colors ) => { for ( const m of g.meshes ) { m.instanceMatrix.needsUpdate = true; if ( colors && m.instanceColor ) m.instanceColor.needsUpdate = true; } for ( const geo of cardsOf( g ) ) geo.attributes.cardLod.needsUpdate = true; };
	// a group filled with these trees (those not cut down)
	const fill = ( g, kind, trees ) => {

		const arrs = arraysOf( g ), cols = colorsOf( g );
		let i = 0;
		for ( const t of trees ) if ( ! t.gone ) place( g, kind, t, arrs, cols, i ++ );
		// (the slots past the last one used: zero — only those filled last time need it)
		for ( const a of arrs ) for ( let j = i; j < ( g.filled ? g.n : a.length / 16 ); j ++ ) a.set( ZERO, j * 16 );
		g.slots.length = i; g.n = i; g.free = []; g.filled = true;
		updated( g, true );

	};
	// a tree cut down or grown back: only its slot changes (cut: zero, and the slot free; back: a free slot, or the
	// next — or, with none, the ring filled again)
	const setInGroup = ( t, gone ) => {

		const kind = t.fk;
		for ( const g of t.g ? [ t.g ] : kind.groups ?? [] ) {

			if ( ! g.filled ) continue;
			const arrs = arraysOf( g ), si = t[ g.key ];
			if ( gone ) {

				if ( g.slots[ si ] !== t ) continue;
				for ( const a of arrs ) a.set( ZERO, si * 16 );
				g.slots[ si ] = null; g.free.push( si );
				updated( g, false );
				continue;

			}
			if ( ! t.g ) { const cx = chunkOf( t.x ), cz = chunkOf( t.z ); if ( Math.abs( cx - center.x ) > g.ring || Math.abs( cz - center.z ) > g.ring ) continue; } // (out of the group's ring)
			if ( g.slots[ si ] === t ) continue;
			const i = g.free.length ? g.free.pop() : g.n < arrs[ 0 ].length / 16 ? g.n ++ : - 1;
			if ( i < 0 ) { fillGroup( g, kind, center.x, center.z ); continue; }
			place( g, kind, t, arrs, colorsOf( g ), i );
			updated( g, true );

		}

	};
	// the ring moved from chunk ( ocx, ocz ) to ( pcx, pcz ): in each group, the trees of the chunks its ring left give
	// up their slots, the chunks it reached fill them — a row of chunks a step, not the whole ring again. A jump of
	// more than the ring, or a group out of slots: filled again whole
	const moveRing = ( pcx, pcz, ocx, ocz ) => {

		for ( const kind of kinds ) for ( const g of kind.groups ?? [] ) {

			if ( ! g.filled ) continue;
			const r = g.ring;
			if ( Math.abs( pcx - ocx ) > r || Math.abs( pcz - ocz ) > r ) { fillGroup( g, kind, pcx, pcz ); continue; }
			const inRing = ( cx, cz, x, z ) => Math.abs( cx - x ) <= r && Math.abs( cz - z ) <= r;
			const arrs = arraysOf( g ), cols = colorsOf( g ), cap = arrs[ 0 ].length / 16, key = g.key;
			let full = false;
			for ( let dz = - r; dz <= r; dz ++ ) for ( let dx = - r; dx <= r; dx ++ ) {

				const cx = ocx + dx, cz = ocz + dz;
				if ( cx < 0 || cz < 0 || cx >= CN || cz >= CN || inRing( cx, cz, pcx, pcz ) ) continue;
				const list = source.inChunk( kinds.indexOf( kind ), cz * CN + cx );
				if ( list ) for ( const t of list ) { const si = t[ key ]; if ( g.slots[ si ] === t ) { for ( const a of arrs ) a.set( ZERO, si * 16 ); g.slots[ si ] = null; g.free.push( si ); } }

			}
			for ( let dz = - r; dz <= r && ! full; dz ++ ) for ( let dx = - r; dx <= r; dx ++ ) {

				const cx = pcx + dx, cz = pcz + dz;
				if ( cx < 0 || cz < 0 || cx >= CN || cz >= CN || inRing( cx, cz, ocx, ocz ) ) continue;
				const list = source.inChunk( kinds.indexOf( kind ), cz * CN + cx );
				if ( list ) for ( const t of list ) {

					if ( t.gone ) continue;
					const i = g.free.length ? g.free.pop() : g.n < cap ? g.n ++ : - 1;
					if ( i < 0 ) { full = true; break; }
					place( g, kind, t, arrs, cols, i );

				}
				if ( full ) break;

			}
			if ( full ) fillGroup( g, kind, pcx, pcz ); else updated( g, true );

		}

	};
	// a group filled whole with the trees of its ring round chunk ( pcx, pcz )
	const fillGroup = ( g, kind, pcx, pcz ) => {

		const trees = [], r = g.ring;
		for ( let dz = - r; dz <= r; dz ++ ) for ( let dx = - r; dx <= r; dx ++ ) {

			const cx = pcx + dx, cz = pcz + dz;
			if ( cx < 0 || cz < 0 || cx >= CN || cz >= CN ) continue;
			const list = source.inChunk( kinds.indexOf( kind ), cz * CN + cx );
			if ( list ) for ( const t of list ) trees.push( t );

		}
		fill( g, kind, trees );

	};
	const fillRing = ( pcx, pcz ) => {

		for ( const kind of kinds ) for ( const g of kind.groups ?? [] ) fillGroup( g, kind, pcx, pcz );

	};

	// (without impostors, at the first update: every tree in its tile's group, for good)
	const fillTiles = () => {

		kinds.forEach( ( kind, k ) => {

			if ( ! kind.tiles ) return;
			const lists = new Map();
			for ( const t of source.all( k ) ) { const key = tileOf( t.x, t.z ); if ( ! lists.has( key ) ) lists.set( key, [] ); lists.get( key ).push( t ); }
			for ( const [ key, g ] of kind.tiles ) { const list = lists.get( key ) ?? []; for ( const t of list ) t.g = g; fill( g, kind, list ); }

		} );

	};

	// without impostors: every tree placed once (the whole map as one ring)
	if ( ! impostors ) {

		let filled = false;
		return { meshes: allMeshes, cards: [], cardRef: () => null, update() { if ( ! filled ) { filled = true; fillTiles(); } }, setGone( t, gone ) { t.gone = gone; if ( t.g ) setInGroup( t, gone ); } };

	}

	// ---- far: the bake
	const imp = kinds.filter( ( k ) => k.impostor !== false );
	const K = imp.length;
	const atlasOpts = { depthBuffer: true, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter };
	const colorAtlas = new THREE.RenderTarget( VIEWS * cell, K * cell, atlasOpts );
	colorAtlas.texture.colorSpace = THREE.SRGBColorSpace;
	const normalAtlas = new THREE.RenderTarget( VIEWS * cell, K * cell, atlasOpts );
	const box = new THREE.Box3(), dims = [];
	const bakeScene = new THREE.Scene();
	const cam = new THREE.OrthographicCamera();
	const bakeMaterials = ( part ) => {

		const src = part.mat;
		const c = src.colorNode ?? vec3( src.color.r, src.color.g, src.color.b );
		const mask = part.cutout ? vec4( c ).a.greaterThanEqual( 0.5 ) : null;
		const colorM = new THREE.MeshBasicNodeMaterial();
		colorM.colorNode = vec4( vec3( c ), 1 );
		const normalM = new THREE.MeshBasicNodeMaterial();
		normalM.colorNode = vec4( normalWorld.mul( 0.5 ).add( 0.5 ), part.leaf ? 1 : 0 );
		if ( mask ) colorM.maskNode = normalM.maskNode = mask;
		return [ colorM, normalM ];

	};

	const prevTarget = renderer.getRenderTarget(), prevAuto = renderer.autoClear, prevClear = renderer.getClearColor( new THREE.Color() ), prevAlpha = renderer.getClearAlpha();
	renderer.autoClear = false;
	renderer.setClearColor( 0x000000, 0 );
	for ( const rt of [ colorAtlas, normalAtlas ] ) { renderer.setRenderTarget( rt ); renderer.clear(); }
	imp.forEach( ( kind, row ) => {

		const parts = kind.parts.filter( ( p ) => ! p.shadowOnly );
		let r = 0;
		box.makeEmpty();
		const pos = new THREE.Vector3();
		for ( const p of parts ) {

			p.geo.computeBoundingBox(); box.union( p.geo.boundingBox );
			const a = p.geo.attributes.position;
			for ( let i = 0; i < a.count; i ++ ) { pos.fromBufferAttribute( a, i ); r = Math.max( r, Math.hypot( pos.x, pos.z ) ); }

		}

		const y0 = box.min.y, y1 = box.max.y, h = y1 - y0;
		dims.push( [ r * kind.scale, y0 * kind.scale + kind.dy, h * kind.scale, row ] );
		const bakeMeshes = parts.map( ( p ) => { const ms = bakeMaterials( p ); const mesh = new THREE.Mesh( p.geo, ms[ 0 ] ); mesh.userData.ms = ms; bakeScene.add( mesh ); return mesh; } );
		cam.left = - r; cam.right = r; cam.top = h / 2; cam.bottom = - h / 2; cam.near = 0.1; cam.far = 2 * r + 100;
		cam.updateProjectionMatrix();
		for ( let j = 0; j < VIEWS; j ++ ) {

			const a = j * 2 * Math.PI / VIEWS, mid = ( y0 + y1 ) / 2;
			cam.position.set( Math.sin( a ) * ( r + 50 ), mid, Math.cos( a ) * ( r + 50 ) );
			cam.lookAt( 0, mid, 0 );
			cam.updateMatrixWorld();
			for ( const [ rt, which ] of [ [ colorAtlas, 0 ], [ normalAtlas, 1 ] ] ) {

				for ( const m of bakeMeshes ) m.material = m.userData.ms[ which ];
				rt.viewport.set( j * cell, row * cell, cell, cell );
				renderer.setRenderTarget( rt );
				renderer.render( bakeScene, cam );

			}

		}

		for ( const m of bakeMeshes ) { bakeScene.remove( m ); for ( const x of m.userData.ms ) x.dispose(); }

	} );
	for ( const rt of [ colorAtlas, normalAtlas ] ) rt.viewport.set( 0, 0, rt.width, rt.height );
	renderer.setRenderTarget( prevTarget );
	renderer.autoClear = prevAuto;
	renderer.setClearColor( prevClear, prevAlpha );

	// ---- far: the cards, by 1 km tile
	const uRing = uniform( new THREE.Vector2( 1e6, 1e6 ) ); // the player's chunk (indices, as chunkOf)
	const uMinAngle = uniform( 0.0015 ); // a tree's height over its distance below this: not drawn (~1.5 px)
	const uDims = uniformArray( dims.map( ( d ) => new THREE.Vector4( ...d ) ), 'vec4' ); // radius, bottom, height, row
	const quad = new THREE.BufferGeometry();
	quad.setAttribute( 'position', new THREE.Float32BufferAttribute( [ - 0.5, 0, 0, 0.5, 0, 0, - 0.5, 1, 0, 0.5, 1, 0 ], 3 ) );
	quad.setIndex( [ 0, 1, 2, 2, 1, 3 ] );

	// (2 km tiles: every tile costs the renderer per view, all drawn to the horizon — 64 at 16 km, not 256)
	const TILE = 2048;
	const tiles = new Map();
	imp.forEach( ( kind, k ) => {

		for ( const r of kind.recs ) {

			const key = Math.floor( P.x[ r ] / TILE ) + ',' + Math.floor( P.z[ r ] / TILE );
			let a = tiles.get( key );
			if ( ! a ) tiles.set( key, a = [] );
			a.push( r, k );

		}

	} );
	// each tree's card: its tile and place (cardRef: for a tree cut down or grown back)
	const cardTile = new Int16Array( P.n ).fill( - 1 ), cardIdx = new Int32Array( P.n ), cardAttrs = [];

	// the card: one material for every tile (the per-tree data: instanced attributes of each tile's geometry)
	const tp = attribute( 'tpos', 'vec4' ), td = attribute( 'tdata', 'vec4' ), tc = attribute( 'tcol', 'vec3' );
	const T = tp.xyz, s = tp.w, rot = td.x, d = uDims.element( int( td.y ) );
	const toCam = cameraPosition.xz.sub( T.xz );
	const dist = max( length( toCam ), 0.01 );
	const dir = toCam.div( dist );
	const right = vec3( dir.y, 0, dir.x.negate() );
	// hidden: in the near ring (the real tree is there), or too small to see
	const cx = floor( T.x.div( chunk ) ).sub( C0 ), cz = floor( T.z.div( chunk ) ).sub( C0 );
	const inRing = step( max( abs( cx.sub( uRing.x ) ), abs( cz.sub( uRing.y ) ) ), ring + 0.5 );
	const shown = float( 1 ).sub( inRing ).mul( step( uMinAngle, d.z.mul( s ).div( dist ) ) );
	const pos = T.add( right.mul( positionGeometry.x.mul( d.x.mul( 2 ).mul( s ) ).mul( shown ) ) ).add( vec3( 0, d.y.mul( s ).add( positionGeometry.y.mul( d.z ).mul( s ).mul( shown ) ), 0 ) );
	// the baked view nearest the camera's direction, in the tree's own frame
	const c = cos( rot ), sn = sin( rot );
	const lx = c.mul( toCam.x ).sub( sn.mul( toCam.y ) ), lz = sn.mul( toCam.x ).add( c.mul( toCam.y ) );
	const view = mod( round( atan( lx, lz ).div( 2 * Math.PI / VIEWS ) ).add( VIEWS ), VIEWS );
	const auv = vec2( view.add( positionGeometry.x.add( 0.5 ) ).div( VIEWS ), d.w.add( float( 1 ).sub( positionGeometry.y ) ).div( K ) ).toVarying( 'vAtlasUv' ); // (the atlas's rows top-down: row 0 baked at the top, a tree's foot at its cell's bottom)
	const vRot = rot.toVarying( 'vTreeRot' ), vTint = tc.toVarying( 'vTreeTint' );
	const material = new THREE.MeshToonNodeMaterial( { gradientMap } );
	const col = texture( colorAtlas.texture, auv ), nrm = texture( normalAtlas.texture, auv );
	// the atlases are cleared to 0 round the trees, so down the mip chain (and between texels) their edges are mixed with
	// black: colour darker, the normal turned away from the light. With the cut's coverage kept (below) that showed as a
	// dark rim round every card, like an ink outline the real trees don't have. Both divided by the coverage (the
	// colour's alpha: 1 inside a tree, 0 round it) undo the mix: the average of the tree's own texels
	const cov = max( col.a, 1e-3 );
	const colRgb = col.rgb.div( cov ), nrmRgb = nrm.rgb.div( cov ), leafW = nrm.a.div( cov ).clamp( 0, 1 );
	// (the cut keeps its coverage down the mip chain, as the leaf cards')
	const lod = max( log2( max( length( dFdx( auv.mul( cell * VIEWS ) ) ), length( dFdy( auv.mul( cell * VIEWS ) ) ) ) ), 0 );
	material.colorNode = vec4( colRgb.mul( mix( vec3( 1 ), vTint, leafW ) ), col.a.mul( lod.mul( 0.35 ).add( 1 ) ) );
	material.alphaTest = 0.5;
	const nl = nrmRgb.mul( 2 ).sub( 1 ), rc = cos( vRot ), rs = sin( vRot );
	const nw = vec3( nl.x.mul( rc ).add( nl.z.mul( rs ) ), nl.y, nl.z.mul( rc ).sub( nl.x.mul( rs ) ) );
	material.normalNode = cameraViewMatrix.mul( vec4( nw, 0 ) ).xyz.normalize();
	material.mrtNode = mrt( { normal: vec4( normalView, 1 ) } ); // (no outlines, as the leaf cards)
	material.positionNode = pos;
	if ( rim ) material.emissiveNode = rim( 0.3 );

	const cards = [];
	for ( const [ key, list ] of tiles ) {

		const g = new THREE.InstancedBufferGeometry();
		g.index = quad.index; g.setAttribute( 'position', quad.attributes.position );
		const count = list.length / 2;
		const tpos = new Float32Array( count * 4 ), tdata = new Float32Array( count * 4 ), tcol = new Float32Array( count * 3 );
		let minY = Infinity, maxY = - Infinity;
		const tposAttr = new THREE.InstancedBufferAttribute( tpos, 4 ), white = new THREE.Color( 1, 1, 1 );
		for ( let i = 0; i < count; i ++ ) {

			const r = list[ 2 * i ], k = list[ 2 * i + 1 ], kind = imp[ k ], y = P.y[ r ];
			cardTile[ r ] = cardAttrs.length; cardIdx[ r ] = i;
			tpos[ i * 4 ] = P.x[ r ]; tpos[ i * 4 + 1 ] = y; tpos[ i * 4 + 2 ] = P.z[ r ]; tpos[ i * 4 + 3 ] = P.s[ r ] * kind.scale;
			tdata[ i * 4 ] = P.rot[ r ]; tdata[ i * 4 + 1 ] = k;
			const leafPart = kind.leafPart ??= kind.parts.find( ( p ) => p.colors ) ?? null;
			( leafPart ? tint( leafPart.colors, P.hue[ r ] ) : white ).toArray( tcol, i * 3 );
			minY = Math.min( minY, y ); maxY = Math.max( maxY, y + 30 );

		}
		cardAttrs.push( tposAttr );
		g.setAttribute( 'tpos', tposAttr );
		g.setAttribute( 'tdata', new THREE.InstancedBufferAttribute( tdata, 4 ) );
		g.setAttribute( 'tcol', new THREE.InstancedBufferAttribute( tcol, 3 ) );
		g.instanceCount = count;
		const [ tx, tz ] = key.split( ',' ).map( Number );
		g.boundingSphere = new THREE.Sphere( new THREE.Vector3( ( tx + 0.5 ) * TILE, ( minY + maxY ) / 2, ( tz + 0.5 ) * TILE ), Math.hypot( TILE / 2, TILE / 2, ( maxY - minY ) / 2 ) + 30 );
		g.boundingBox = new THREE.Box3( new THREE.Vector3( tx * TILE, minY, tz * TILE ), new THREE.Vector3( ( tx + 1 ) * TILE, maxY, ( tz + 1 ) * TILE ) );
		const mesh = new THREE.Mesh( g, material );
		mesh.receiveShadow = true; mesh.castShadow = false;
		mesh.name = 'impostors';
		mesh.matrixAutoUpdate = false; // (they never move: no matrix each frame)
		scene.add( mesh );
		cards.push( mesh );

	}


	return {
		meshes: allMeshes, cards, colorAtlas, normalAtlas,
		/** record r's card: { attr, i } (its tile's tpos attribute, its place), or null (a bush: none) */
		cardRef: ( r ) => cardTile[ r ] < 0 ? null : { attr: cardAttrs[ cardTile[ r ] ], i: cardIdx[ r ] },
		// a tree cut down (gone) or grown back: out of the near ring, its card shrunk to nothing (or back)
		setGone( t, gone ) {

			t.gone = gone;
			// (its card: that one value uploaded — the cards are plain draws, which take update ranges — not all of them)
			if ( t.card ) { t.card.attr.array[ t.card.i * 4 + 3 ] = gone ? 0 : t.s * t.fk.scale; t.card.attr.addUpdateRange( t.card.i * 4 + 3, 1 ); t.card.attr.needsUpdate = true; }
			if ( lastKey !== null ) setInGroup( t, gone );

		},
		update( pos, fovY = 68, height = 1080 ) {

			rest();
			const pcx = chunkOf( pos.x ), pcz = chunkOf( pos.z ), key = pcx + ',' + pcz;
			uRing.value.set( pcx, pcz );
			uMinAngle.value = 1.5 * 2 * Math.tan( THREE.MathUtils.degToRad( fovY ) / 2 ) / height;
			if ( key === lastKey ) return;
			const first = lastKey === null, ocx = center.x, ocz = center.z;
			lastKey = key;
			center.x = pcx; center.z = pcz;
			if ( first || wholeRing ) fillRing( pcx, pcz ); else moveRing( pcx, pcz, ocx, ocz );

		}
	};

}
