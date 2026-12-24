// Building, as drawn and as played (the rules: building.js; the shared pieces: worldstate.js).
//   - the pieces: instanced meshes per kind (wooden planks, log walls, a stone base under each foundation), made
//     while loading (the meshlet pipeline takes them then: no hitch when the first piece goes up)
//   - build mode (B): the build menu (as Palworld's): the pieces in groups with their costs, wood or stone; one picked,
//     a ghost of it where I look, snapped to what's there — blue if it can go there (and I can pay), red if not (and
//     why); left click builds it, R turns it, the mouse wheel or 1–9, 0 another, G wood or stone, F makes the piece I
//     look at of that instead (the old given back), X held takes down the piece I look at (it and what it held come
//     down; I get them back), B the menu again, right click leaves
//
//   const bv = createBuildView( { scene, layout, ws, inv } )
//   bv.sync() → { added: [ piece ], removed: [ piece ] }   each frame: the pieces as the shared state has them
//   bv.active, bv.toggle( on ), bv.select( i | +1 | -1 ), bv.turn(), bv.nextMat()
//   bv.openMenu() / bv.closeMenu(), bv.menuOpen, bv.onMenu( open )    the build menu (the game frees the mouse for it)
//   bv.restyle() → { id, mat, cost } | null               (F) the piece I look at, to be made of the chosen material
//   bv.update( dt, { camera, player, keys } )             the ghost, the bar, the hint
//   bv.place() → { type, x, y, z, rot, b? } | null         (left click) the piece to build, if it may go there and I can pay
//   bv.dismantle( dt, held ) → id | null                   (X held) a piece to take down, once held long enough

import { createMeshlets } from 'three/addons/utils/MeshletGeometryUtils.js';
import { setClusters } from '../engine/meshlet-adopt.js';
import * as THREE from 'three/webgpu';
import { attribute, uniform, positionGeometry, normalGeometry, texture, select, fract, floor, sin, mix, smoothstep, color, float, max, abs } from 'three/tsl';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { toon } from '../engine/world.js';
import { PIECES, PIECE_TYPES, G, WALL_H, ROOF_RISE, MATS, MAT_TYPES, matOf, costOf, WIN_HW, WIN_Y0, WIN_Y1, FLAT_T, DOOR_HW, DOOR_H, TABS, PACKS, toWorld, isFurniture } from './building.js';
import { ITEMS } from './inventory.js';
import { decorParts } from './decor.js';

const CAPACITY = 384; // pieces of a kind drawn, or a quarter more than stand there at the start (more: a bigger mesh is made — a hitch)
const REACH = 11; // m: the farthest from her a piece goes
const DISMANTLE_S = 0.7;

const css = `
#buildbar { position: fixed; left: 50%; bottom: calc(18px + env(safe-area-inset-bottom)); transform: translateX(-50%); z-index: 6; display: flex; gap: 8px; align-items: stretch; pointer-events: none; }
#buildbar[hidden], #buildhint[hidden], #crosshair[hidden], #buildmenu[hidden] { display: none; }
#buildbar .cur { padding: 4px 12px 4px 6px; border-radius: 10px; background: rgba(18, 26, 32, .78); border: 2px solid #ffd25a; color: #fffdf4;
	font: 600 14px system-ui, sans-serif; display: flex; align-items: center; gap: 8px; }
#buildbar .icon, #buildmenu .icon { width: 44px; height: 44px; display: flex; align-items: center; justify-content: center; font-size: 26px; line-height: 1; }
#buildbar .icon img, #buildmenu .icon img { width: 100%; height: 100%; object-fit: contain; }
#buildbar small { display: block; font: 500 11px system-ui, sans-serif; opacity: .85; }
#buildbar .short, #buildmenu .short { color: #ff8a78; }
#buildbar kbd { font: 700 10px system-ui, sans-serif; opacity: .6; }
#buildmenu { position: fixed; inset: 0; z-index: 9; display: flex; align-items: center; justify-content: center; background: rgba(8, 12, 16, .45); }
#buildmenu .panel { width: min(720px, calc(100vw - 24px)); max-height: calc(100vh - 40px); overflow: auto; background: rgba(22, 32, 40, .95); border: 1px solid rgba(255,255,255,.16);
	border-radius: 16px; padding: 16px 18px; color: #fffdf4; font: 14px system-ui, sans-serif; box-shadow: 0 20px 60px rgba(0,0,0,.5); user-select: none; }
#buildmenu header { display: flex; align-items: center; gap: 12px; margin-bottom: 6px; }
#buildmenu h2 { margin: 0; font-size: 20px; flex: 1; }
#buildmenu .mats { display: flex; gap: 4px; }
#buildmenu .mats button, #buildmenu .close { padding: 6px 12px; border-radius: 8px; border: 0; background: rgba(255,255,255,.1); color: inherit; font: 600 13px system-ui, sans-serif; cursor: pointer; }
#buildmenu .packs { display: flex; gap: 4px; margin-top: 10px; }
#buildmenu .packs button { padding: 5px 14px; border-radius: 999px; border: 1px solid rgba(255,255,255,.2); background: none; color: inherit; font: 600 12px system-ui, sans-serif; cursor: pointer; }
#buildmenu .packs button.on { background: rgba(255, 210, 90, .3); border-color: #ffd25a; }
#buildmenu .mats button.on { background: rgba(255, 210, 90, .35); }
#buildmenu h3 { margin: 12px 0 6px; font: 600 12px system-ui, sans-serif; text-transform: uppercase; letter-spacing: .06em; opacity: .65; }
#buildmenu .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: 8px; }
#buildmenu .piece { position: relative; padding: 10px 6px 8px; border-radius: 12px; border: 2px solid rgba(255,255,255,.12); background: rgba(255,255,255,.06); color: inherit;
	font: 600 13px system-ui, sans-serif; display: flex; flex-direction: column; align-items: center; gap: 3px; cursor: pointer; }
#buildmenu .piece:hover { background: rgba(255,255,255,.14); }
#buildmenu .piece.on { border-color: #ffd25a; background: rgba(60, 52, 24, .8); }
#buildmenu .piece .icon { width: 72px; height: 72px; font-size: 34px; }
#buildmenu .tabs { display: flex; gap: 4px; margin: 4px 0 2px; border-bottom: 1px solid rgba(255,255,255,.14); }
#buildmenu .tabs button { padding: 8px 14px; border: 0; border-bottom: 3px solid transparent; background: none; color: inherit; font: 600 14px system-ui, sans-serif; cursor: pointer; opacity: .65; }
#buildmenu .tabs button.on { border-bottom-color: #ffd25a; opacity: 1; }
#buildmenu .piece .cost { font: 500 11px system-ui, sans-serif; opacity: .9; }
#buildmenu .piece kbd { position: absolute; left: 7px; top: 5px; font: 700 10px system-ui, sans-serif; opacity: .55; }
#buildmenu .keys { margin-top: 12px; font: 500 12px system-ui, sans-serif; opacity: .7; }
#buildhint { position: fixed; left: 50%; bottom: calc(112px + env(safe-area-inset-bottom)); transform: translateX(-50%); z-index: 6; pointer-events: none; text-align: center;
	font: 600 14px system-ui, sans-serif; color: #fffdf4; text-shadow: 0 1px 3px rgba(0,0,0,.8); white-space: nowrap; }
#buildhint .why { color: #ff9a88; }
#buildhint .keys { display: block; margin-top: 4px; font: 500 12px system-ui, sans-serif; opacity: .75; }
#buildhint kbd { display: inline-block; min-width: 14px; text-align: center; padding: 0 5px; margin: 0 2px; border-radius: 4px; background: rgba(255,255,255,.2); font: 700 11px system-ui, sans-serif; }
#crosshair { position: fixed; left: 50%; top: 50%; width: 6px; height: 6px; margin: -3px 0 0 -3px; border-radius: 50%; background: #fffdf4; box-shadow: 0 0 0 1.5px rgba(0,0,0,.6); z-index: 6; pointer-events: none; }
`;

// ---------------------------------------------------------------- the look
// planks along an axis of the piece's own geometry: each a little lighter or darker, dark seams between
const planks = ( axis, perM, base, seam = 0x4a3220 ) => {

	const u = axis.mul( perM ), k = floor( u ), f = fract( u );
	const shade = fract( sin( k.mul( 12.9898 ) ).mul( 43758.5453 ) ).mul( 0.16 ).add( 0.92 );
	return mix( color( seam ), color( base ).mul( shade ), smoothstep( 0.0, 0.06, f ).mul( smoothstep( 1.0, 0.94, f ) ) );

};
// logs laid one on another: each round (lit along its top, dark where two meet), its own tone
const roundLogs = ( base, seam ) => {

	const u = positionGeometry.y.mul( 3.34 ), f = fract( u ), k = floor( u );
	const shade = fract( sin( k.mul( 12.9898 ) ).mul( 43758.5453 ) ).mul( 0.2 ).add( 0.86 );
	return mix( color( seam ), color( base ).mul( shade ), smoothstep( 0, 0.3, f ).mul( smoothstep( 1, 0.86, f ) ) );

};
// stone blocks: rows, every other one offset half a block
const stones = ( base = 0x9d978a, joint = 0x5e5a52 ) => {

	const p = positionGeometry, row = floor( p.y.mul( 2.2 ) ), off = fract( row.mul( 0.5 ) ).mul( 0.5 );
	const along = max( abs( p.x ), abs( p.z ) ).add( p.x.add( p.z ) );
	const u = fract( along.mul( 0.9 ).add( off ) ), v = fract( p.y.mul( 2.2 ) );
	const shade = fract( sin( floor( along.mul( 0.9 ).add( off ) ).mul( 7.13 ).add( row.mul( 3.7 ) ) ).mul( 43758.5453 ) ).mul( 0.18 ).add( 0.85 );
	const mortar = smoothstep( 0, 0.05, u ).mul( smoothstep( 1, 0.95, u ) ).mul( smoothstep( 0, 0.08, v ) ).mul( smoothstep( 1, 0.92, v ) );
	return mix( color( joint ), color( base ).mul( shade ), mortar );

};

// bricks: rows 12 cm high, every other one offset half a brick
const bricks = () => {

	const p = positionGeometry, row = floor( p.y.mul( 8 ) ), u = p.x.add( p.z ).mul( 3.4 ).add( fract( row.mul( 0.5 ) ) ), v = fract( p.y.mul( 8 ) ), k = fract( u );
	const shade = fract( sin( floor( u ).mul( 7.13 ).add( row.mul( 3.7 ) ) ).mul( 43758.5453 ) ).mul( 0.22 ).add( 0.85 );
	const mortar = smoothstep( 0, 0.05, k ).mul( smoothstep( 1, 0.95, k ) ).mul( smoothstep( 0, 0.14, v ) ).mul( smoothstep( 1, 0.86, v ) );
	return mix( color( 0xb8a48c ), color( 0xa5553c ).mul( shade ), mortar );

};

// flagstones on a floor's top (x and z), every other row offset
const flags = () => {

	const p = positionGeometry, row = floor( p.z.mul( 1.1 ) ), off = fract( row.mul( 0.5 ) ).mul( 0.9 );
	const u = fract( p.x.mul( 0.8 ).add( off ) ), v = fract( p.z.mul( 1.1 ) );
	const shade = fract( sin( floor( p.x.mul( 0.8 ).add( off ) ).mul( 5.31 ).add( row.mul( 9.7 ) ) ).mul( 43758.5453 ) ).mul( 0.16 ).add( 0.86 );
	const mortar = smoothstep( 0, 0.04, u ).mul( smoothstep( 1, 0.96, u ) ).mul( smoothstep( 0, 0.05, v ) ).mul( smoothstep( 1, 0.95, v ) );
	return mix( color( 0x5a564e ), color( 0xa29b8c ).mul( shade ), mortar );

};

// a detail texture (public/textures/build-*.ktx2: tools/assets/stylize-build.py — seams dark, each board or stone one
// flat tone; mean ½) on a piece, by the way each face looks: walls across (x or z, and up), floors and roofs from
// above (x, z); `size` m a repeat, in the piece's own frame (the same on every copy); as a multiplier around 1 on c
const boxMap = ( t, size, c ) => {

	const n = abs( normalGeometry ), p = positionGeometry.div( size );
	const uv = select( n.y.greaterThan( max( n.x, n.z ) ), p.xz, select( n.x.greaterThan( n.z ), p.zy, p.xy ) );
	return color( c ).mul( texture( t, uv ).r.mul( 2 ) );

};

const box = ( w, h, d, x = 0, y = 0, z = 0, rx = 0, rz = 0 ) => {

	const g = new THREE.BoxGeometry( w, h, d );
	if ( rx ) g.rotateX( rx );
	if ( rz ) g.rotateZ( rz );
	g.translate( x, y, z );
	return g;

};
// a right triangle in the piece's xy plane (from ( -2, 0 ) to ( 2, 0 ) up to ( 2, ROOF_RISE )), d thick
const triangle = ( d ) => {

	const sh = new THREE.Shape( [ new THREE.Vector2( - G / 2, 0 ), new THREE.Vector2( G / 2, 0 ), new THREE.Vector2( G / 2, ROOF_RISE ) ] );
	const g = new THREE.ExtrudeGeometry( sh, { depth: d, bevelEnabled: false } );
	g.translate( 0, 0, - d / 2 );
	g.clearGroups(); // (one material: no groups; indexed, as the boxes are)
	return mergeVertices( g );

};

// each kind's parts: { geo, mat (a role: the material is the role's, of what the piece is made of), base? }; geometry
// in the piece's frame, its origin at the piece's position (see building.js)
function makeKinds() {

	const mats = { floor: 'floor', logs: 'logs', roof: 'roof', trim: 'trim', stone: 'base' };

	const a = Math.atan2( ROOF_RISE, G ), len = Math.hypot( G, ROOF_RISE );
	const steps = [], stringers = [];
	for ( let k = 0; k < 12; k ++ ) steps.push( box( 2.3, 0.08, 4 / 12 + 0.02, 0, ( k + 1 ) * WALL_H / 12 - 0.04, - 2 + ( k + 0.5 ) * 4 / 12 ) );
	for ( const sx of [ - 1.2, 1.2 ] ) stringers.push( box( 0.12, 0.3, Math.hypot( 4, WALL_H ) + 0.1, sx, WALL_H / 2 - 0.05, 0, - Math.atan2( WALL_H, 4 ) ) );
	return {
		foundation: [
			{ geo: box( 4, 0.3, 4, 0, - 0.15, 0 ), mat: mats.floor },
			{ geo: mergeGeometries( [ box( 4.06, 0.1, 0.16, 0, - 0.07, 2 ), box( 4.06, 0.1, 0.16, 0, - 0.07, - 2 ), box( 0.16, 0.1, 4.06, 2, - 0.07, 0 ), box( 0.16, 0.1, 4.06, - 2, - 0.07, 0 ) ] ), mat: mats.trim },
			// (the stone base: a unit-high box, stretched down to the ground — its height per foundation)
			{ geo: box( 3.8, 1, 3.8, 0, - 0.5, 0 ), mat: mats.stone, base: true }
		],
		floor: [
			// (no two faces of different looks level with each other — they flicker, z-fighting: the planks are drawn
			// 1.5 cm over the floor's top, over the top of the walls it's laid on; the edge trims, under the planks)
			{ geo: box( 4, 0.215, 4, 0, - 0.0925, 0 ), mat: mats.floor },
			{ geo: mergeGeometries( [ box( 4.04, 0.24, 0.14, 0, - 0.135, 2 ), box( 4.04, 0.24, 0.14, 0, - 0.135, - 2 ), box( 0.14, 0.24, 4.04, 2, - 0.135, 0 ), box( 0.14, 0.24, 4.04, - 2, - 0.135, 0 ) ] ), mat: mats.trim }
		],
		wall: [
			{ geo: box( 3.8, WALL_H, 0.2, 0, WALL_H / 2, 0 ), mat: mats.logs },
			{ geo: mergeGeometries( [ box( 0.26, WALL_H, 0.3, - 1.9, WALL_H / 2, 0 ), box( 0.26, WALL_H, 0.3, 1.9, WALL_H / 2, 0 ), box( 4, 0.2, 0.28, 0, WALL_H - 0.1, 0 ) ] ), mat: mats.trim }
		],
		doorway: [
			{ geo: mergeGeometries( [ box( 1.1, WALL_H, 0.2, - 1.35, WALL_H / 2, 0 ), box( 1.1, WALL_H, 0.2, 1.35, WALL_H / 2, 0 ), box( 1.6, WALL_H - 2.3, 0.2, 0, ( WALL_H + 2.3 ) / 2, 0 ) ] ), mat: mats.logs },
			{ geo: mergeGeometries( [ box( 0.26, WALL_H, 0.3, - 1.9, WALL_H / 2, 0 ), box( 0.26, WALL_H, 0.3, 1.9, WALL_H / 2, 0 ), box( 4, 0.2, 0.28, 0, WALL_H - 0.1, 0 ),
				box( 0.18, 2.3, 0.3, - 0.8, 1.15, 0 ), box( 0.18, 2.3, 0.3, 0.8, 1.15, 0 ), box( 1.78, 0.18, 0.3, 0, 2.3, 0 ) ] ), mat: mats.trim }
		],
		stairs: [ { geo: mergeGeometries( steps ), mat: mats.floor }, { geo: mergeGeometries( stringers ), mat: mats.trim } ],
		roof: [
			{ geo: box( 4.2, 0.16, len + 0.24, 0, ROOF_RISE / 2 + 0.08, 0, - a ), mat: mats.roof },
			{ geo: mergeGeometries( [ box( 0.16, 0.22, len + 0.24, - 2.05, ROOF_RISE / 2 - 0.05, 0, - a ), box( 0.16, 0.22, len + 0.24, 2.05, ROOF_RISE / 2 - 0.05, 0, - a ) ] ), mat: mats.trim }
		],
		window: [
			{ geo: mergeGeometries( [ box( 2 - WIN_HW, WALL_H, 0.2, - ( 2 + WIN_HW ) / 2, WALL_H / 2, 0 ), box( 2 - WIN_HW, WALL_H, 0.2, ( 2 + WIN_HW ) / 2, WALL_H / 2, 0 ),
				box( 2 * WIN_HW, WIN_Y0, 0.2, 0, WIN_Y0 / 2, 0 ), box( 2 * WIN_HW, WALL_H - WIN_Y1, 0.2, 0, ( WALL_H + WIN_Y1 ) / 2, 0 ) ] ), mat: mats.logs },
			{ geo: mergeGeometries( [ box( 0.26, WALL_H, 0.3, - 1.9, WALL_H / 2, 0 ), box( 0.26, WALL_H, 0.3, 1.9, WALL_H / 2, 0 ), box( 4, 0.2, 0.28, 0, WALL_H - 0.1, 0 ),
				box( 0.14, WIN_Y1 - WIN_Y0, 0.28, - WIN_HW, ( WIN_Y0 + WIN_Y1 ) / 2, 0 ), box( 0.14, WIN_Y1 - WIN_Y0, 0.28, WIN_HW, ( WIN_Y0 + WIN_Y1 ) / 2, 0 ),
				box( 2 * WIN_HW + 0.3, 0.12, 0.38, 0, WIN_Y0, 0 ), box( 2 * WIN_HW + 0.14, 0.12, 0.28, 0, WIN_Y1, 0 ),
				box( 0.06, WIN_Y1 - WIN_Y0, 0.08, 0, ( WIN_Y0 + WIN_Y1 ) / 2, 0 ), box( 2 * WIN_HW, 0.06, 0.08, 0, ( WIN_Y0 + WIN_Y1 ) / 2, 0 ) ] ), mat: mats.trim }
		],
		flatroof: [
			{ geo: box( 4, FLAT_T, 4, 0, FLAT_T / 2, 0 ), mat: mats.roof },
			{ geo: mergeGeometries( [ box( 4.08, FLAT_T + 0.1, 0.14, 0, FLAT_T / 2 + 0.03, 2 ), box( 4.08, FLAT_T + 0.1, 0.14, 0, FLAT_T / 2 + 0.03, - 2 ), box( 0.14, FLAT_T + 0.1, 4.08, 2, FLAT_T / 2 + 0.03, 0 ), box( 0.14, FLAT_T + 0.1, 4.08, - 2, FLAT_T / 2 + 0.03, 0 ) ] ), mat: mats.trim }
		],
		door: [
			{ geo: box( 2 * DOOR_HW - 0.04, DOOR_H - 0.04, 0.08, DOOR_HW, DOOR_H / 2, 0 ), mat: 'door', hinge: true },
			{ geo: mergeGeometries( [ box( 0.1, DOOR_H - 0.1, 0.12, 0.08, DOOR_H / 2, 0 ), box( 0.1, DOOR_H - 0.1, 0.12, 2 * DOOR_HW - 0.1, DOOR_H / 2, 0 ),
				box( 2 * DOOR_HW - 0.1, 0.12, 0.12, DOOR_HW, 0.35, 0 ), box( 2 * DOOR_HW - 0.1, 0.12, 0.12, DOOR_HW, DOOR_H - 0.35, 0 ),
				box( 2 * DOOR_HW - 0.1, 0.1, 0.12, DOOR_HW, DOOR_H / 2, 0 ), box( 0.08, 0.08, 0.22, 2 * DOOR_HW - 0.3, 1.05, 0 ) ] ), mat: mats.trim, hinge: true }
		],
		// furniture (its front: local +z, toward whoever put it down)
		table: [
			{ geo: box( 1.6, 0.08, 0.9, 0, 0.74, 0 ), mat: mats.floor },
			{ geo: mergeGeometries( [ ...[ [ 1, 1 ], [ 1, - 1 ], [ - 1, 1 ], [ - 1, - 1 ] ].map( ( [ i, j ] ) => box( 0.08, 0.7, 0.08, 0.72 * i, 0.35, 0.37 * j ) ),
				box( 1.4, 0.1, 0.04, 0, 0.64, 0.37 ), box( 1.4, 0.1, 0.04, 0, 0.64, - 0.37 ) ] ), mat: mats.trim }
		],
		chair: [
			{ geo: mergeGeometries( [ box( 0.48, 0.06, 0.48, 0, 0.46, 0 ), box( 0.44, 0.08, 0.04, 0, 0.84, - 0.215 ), box( 0.44, 0.08, 0.04, 0, 0.64, - 0.215 ) ] ), mat: mats.floor },
			{ geo: mergeGeometries( [ ...[ [ 1, 1 ], [ - 1, 1 ] ].map( ( [ i, j ] ) => box( 0.05, 0.44, 0.05, 0.2 * i, 0.22, 0.2 * j ) ), box( 0.05, 0.96, 0.05, 0.2, 0.48, - 0.215 ), box( 0.05, 0.96, 0.05, - 0.2, 0.48, - 0.215 ) ] ), mat: mats.trim }
		],
		bed: [
			{ geo: mergeGeometries( [ box( 1.1, 0.26, 2.1, 0, 0.2, 0 ), box( 1.1, 0.9, 0.08, 0, 0.45, - 1.03 ), box( 1.1, 0.4, 0.08, 0, 0.27, 1.03 ) ] ), mat: mats.logs },
			{ geo: mergeGeometries( [ box( 1.0, 0.16, 1.95, 0, 0.41, 0.0 ), box( 0.7, 0.1, 0.34, 0, 0.53, - 0.76 ) ] ), mat: 'cloth' },
			{ geo: box( 1.04, 0.07, 1.3, 0, 0.5, 0.33 ), mat: 'blanket' }
		],
		shelf: [
			{ geo: mergeGeometries( [ box( 0.06, 1.9, 0.4, - 0.57, 0.95, 0 ), box( 0.06, 1.9, 0.4, 0.57, 0.95, 0 ), box( 1.2, 1.9, 0.03, 0, 0.95, - 0.185 ) ] ), mat: mats.logs },
			{ geo: mergeGeometries( [ 0.06, 0.62, 1.24, 1.86 ].map( ( y ) => box( 1.1, 0.04, 0.37, 0, y, 0 ) ) ), mat: mats.floor },
			{ geo: mergeGeometries( [ [ - 0.4, 0.08, 0.26 ], [ - 0.3, 0.1, 0.24 ], [ - 0.15, 0.07, 0.28 ], [ 0.25, 0.09, 0.22 ], [ - 0.35, 0.1, 0.25 ], [ 0.1, 0.08, 0.27 ], [ 0.3, 0.12, 0.2 ] ].map( ( [ x, w, h ], i ) => box( w, h, 0.26, x, ( i < 4 ? 0.64 : 1.26 ) + h / 2, 0.02 ) ) ), mat: 'books' }
		],
		...decorParts( mergeGeometries ),
		gable: [
			{ geo: triangle( 0.2 ), mat: mats.logs },
			{ geo: mergeGeometries( [ box( Math.hypot( G, ROOF_RISE ) + 0.1, 0.14, 0.26, 0, ROOF_RISE / 2 - 0.06, 0, 0, Math.atan2( ROOF_RISE, G ) ), box( 0.26, ROOF_RISE, 0.3, G / 2 - 0.1, ROOF_RISE / 2, 0 ) ] ), mat: mats.trim }
		]
	};

}

export function createBuildView( { scene, layout, ws, inv, tex = null, pipeline = null } ) {

	const style = document.createElement( 'style' );
	style.textContent = css;
	document.head.append( style );

	const p = positionGeometry;
	// the decorations (decor.js): each a single mesh, its colours in the geometry (tint: rgb, and how much it glows)
	const uGlow = uniform( 1 );
	/** the lanterns lit (night: 0 … 1) */
	const setGlow = ( v ) => { uGlow.value = v; };
	// the materials per role, of each thing a piece is made of (the stone base under a foundation: both; cloth and
	// books: furniture's own). rim false: no rim light (the menu's pictures — drawn apart from the world)
	const makeLooks = ( rim = true ) => {

		const t = ( o ) => { const m = toon( o ); if ( ! rim ) m.emissiveNode = null; return m; };
		// (the textures (tex: world.js loadTextures), or without them, the patterns drawn here)
		const T = tex?.buildBoards ? tex : null;
		const base = t( { colorNode: T ? boxMap( T.buildStone, 2.2, 0x9a9486 ) : stones(), rimStrength: 0.15 } );
		const tint = attribute( 'tint', 'vec4' ), decor = t( { colorNode: tint.rgb, rimStrength: 0.15 } );
		// (w ≤ 1: a lantern's glass, lit at night; 2: a fire, always)
		const lit = tint.rgb.mul( select( tint.w.greaterThan( 1.5 ), float( 1.6 ), tint.w.mul( uGlow ).mul( 1.5 ) ) );
		decor.emissiveNode = decor.emissiveNode ? decor.emissiveNode.add( lit ) : lit;
		const cloth = t( { col: 0xeee4d0, rimStrength: 0.15 } ), blanket = t( { col: 0x4a6fa5, rimStrength: 0.15 } ), books = t( { col: 0x9b4a3a, rimStrength: 0.15 } );
		// (what isn't made of boards itself has a wooden door)
		const boards = ( c, seam = 0x3c2616 ) => t( { colorNode: T ? boxMap( T.buildBoards, 4.5, c ) : planks( p.y, 3.2, c, seam ), rimStrength: 0.2 } );
		const plank = ( c ) => t( { colorNode: T ? boxMap( T.buildPlanks, 4, c ) : planks( p.x, 2.5, c ), rimStrength: 0.15 } );
		const shingles = ( c, size = 2 ) => t( { colorNode: T ? boxMap( T.buildShingles, size, c ) : planks( p.x, 3.5, c ), rimStrength: 0.2 } );
		const slabs = ( c ) => t( { colorNode: T ? boxMap( T.buildFlags, 3.6, c ) : flags(), rimStrength: 0.15 } );
		const masonry = ( c, joint ) => t( { colorNode: T ? boxMap( T.buildStone, 2.2, c ) : stones( c, joint ), rimStrength: 0.15 } );
		const flat = ( col, rimStrength = 0.15 ) => t( { col, rimStrength } );
		const door = boards( 0x9a6a3c ), snow = flat( 0xf1f6fb ), sandBase = masonry( 0xe0ae86, 0x946a4c ), greyBase = masonry( 0xb0aba0, 0x6e6a62 );
		const L = {
			wood: {
				floor: t( { colorNode: T ? boxMap( T.buildPlanks, 4, 0xb98a56 ) : planks( p.x, 2.5, 0xb98a56 ), rimStrength: 0.15 } ),
				logs: t( { colorNode: T ? boxMap( T.buildBoards, 4.5, 0xa4743f ) : planks( p.y, 3.2, 0xa4743f, 0x3c2616 ), rimStrength: 0.2 } ),
				roof: t( { colorNode: T ? boxMap( T.buildShingles, 2, 0x8a4a34 ) : planks( p.x, 3.5, 0x8a4a34, 0x3a1e16 ), rimStrength: 0.2 } ),
				trim: t( { col: 0x5e3d24, rimStrength: 0.2 } ),
				base, cloth, blanket, books, decor
			},
			stone: {
				floor: t( { colorNode: T ? boxMap( T.buildFlags, 3.6, 0xa29b8c ) : flags(), rimStrength: 0.15 } ),
				logs: base,
				roof: t( { colorNode: T ? boxMap( T.buildSlate, 2.8, 0x56606a ) : planks( p.x, 4.5, 0x56606a, 0x262a30 ), rimStrength: 0.2 } ), // (slate)
				trim: t( { col: 0x4c4a46, rimStrength: 0.2 } ),
				base, cloth, blanket, books, decor
			},
			plaster: {
				floor: t( { colorNode: T ? boxMap( T.buildPlanks, 4, 0xb98a56 ) : planks( p.x, 2.5, 0xb98a56 ), rimStrength: 0.15 } ),
				logs: t( { col: 0xe9dcc0, rimStrength: 0.15 } ),
				roof: t( { colorNode: T ? boxMap( T.buildShingles, 1.1, 0xc9a24e ) : planks( p.x, 6, 0xc9a24e, 0x8a6a2c ), rimStrength: 0.2 } ), // (thatch)
				trim: t( { col: 0x4e3320, rimStrength: 0.2 } ),
				base, cloth, blanket, books, decor
			},
			brick: {
				floor: t( { colorNode: T ? boxMap( T.buildFlags, 3.6, 0xb08a72 ) : flags(), rimStrength: 0.15 } ),
				logs: t( { colorNode: bricks(), rimStrength: 0.15 } ),
				roof: t( { colorNode: T ? boxMap( T.buildShingles, 2, 0x4f6f56 ) : planks( p.x, 3.5, 0x4f6f56, 0x2a3c2e ), rimStrength: 0.2 } ),
				trim: t( { col: 0xd8ccb4, rimStrength: 0.2 } ),
				base, cloth, blanket, books, decor
			},
			// the desert: smooth clay walls with dark poles; cut sandstone under terracotta
			adobe: { floor: slabs( 0xc58a5c ), logs: flat( 0xf2b48c ), roof: flat( 0xd9835a ), trim: flat( 0x7d4630, 0.2 ), base: sandBase, door },
			sandstone: { floor: slabs( 0xd8bc8c ), logs: masonry( 0xf6cda6, 0xa87a58 ), roof: shingles( 0xcc5a38, 1.6 ), trim: flat( 0xc98a62, 0.2 ), base: sandBase, door },
			// the snow: dark round logs, and blocks of ice, both under snow
			pine: { floor: plank( 0x9a6f46 ), logs: t( { colorNode: roundLogs( 0x7c5434, 0x2c1c12 ), rimStrength: 0.2 } ), roof: snow, trim: flat( 0x4a3020, 0.2 ), base, door },
			ice: { floor: slabs( 0xb4d6e8 ), logs: t( { colorNode: stones( 0xa9d8ee, 0xe9f6fc ), rimStrength: 0.35 } ), roof: snow, trim: flat( 0xd6ecf7, 0.3 ), base, door },
			// the shore: weathered grey boards under palm leaves, and painted ones
			driftwood: { floor: plank( 0xb3a692 ), logs: boards( 0xaaa091, 0x5a5249 ), roof: shingles( 0xb99c58, 1.1 ), trim: flat( 0x776c5f, 0.2 ), base: greyBase, door },
			seablue: { floor: plank( 0xb3a692 ), logs: boards( 0x55aeb4, 0x2c6a70 ), roof: shingles( 0x8f887a ), trim: flat( 0xf1ead8, 0.2 ), base: greyBase },
			coral: { floor: plank( 0xb3a692 ), logs: boards( 0xe58a6c, 0x9a4a36 ), roof: shingles( 0x44808e ), trim: flat( 0xf1ead8, 0.2 ), base: greyBase }
		};
		for ( const [ k, o ] of Object.entries( L ) ) L[ k ] = { base, cloth, blanket, books, decor, door: [ 'stone', 'plaster', 'brick' ].includes( k ) ? door : o.logs, ...o };
		return L;

	};
	const looks = makeLooks();
	const kinds = makeKinds();
	// (one level of detail: a piece is a few boxes, and the pipeline's simpler levels lose whole sides of them — a far
	// roof came out striped)
	if ( pipeline?.isMeshletDrawingPipeline ) for ( const g of new Set( Object.values( kinds ).flatMap( ( parts ) => parts.map( ( k ) => k.geo ) ) ) ) { const c = createMeshlets( g ); c.lodCount = 1; setClusters( pipeline, g, c ); }
	const zero = new THREE.Matrix4().makeScale( 0, 0, 0 );
	// the meshes: per kind, material and part, instanced (meshes[ 'wall|stone' ])
	const meshes = {};
	const keyOf = ( type, mat ) => type + '|' + mat;
	const makeMesh = ( type, mat, k, cap ) => {

		const part = kinds[ type ][ k ], m = new THREE.InstancedMesh( part.geo, looks[ mat ][ part.mat ], cap );
		for ( let i = 0; i < cap; i ++ ) m.setMatrixAt( i, zero );
		m.castShadow = m.receiveShadow = true;
		m.frustumCulled = false;
		m.name = 'building';
		scene.add( m );
		return m;

	};
	// (furniture: wood only — it's made of what it's made of; fewer of each)
	const matsOf = ( type ) => ( isFurniture( type ) ? [ 'wood' ] : MAT_TYPES );
	const standing = {};
	for ( const P of ws.pieces.values() ) { const k = keyOf( P.type, matOf( P ) ); standing[ k ] = ( standing[ k ] ?? 0 ) + 1; }
	const room = ( type, mat, n ) => Math.max( n, Math.ceil( ( standing[ keyOf( type, mat ) ] ?? 0 ) * 1.25 + 40 ) );
	for ( const type of PIECE_TYPES ) for ( const mat of matsOf( type ) ) meshes[ keyOf( type, mat ) ] = kinds[ type ].map( ( _, k ) => makeMesh( type, mat, k, room( type, mat, isFurniture( type ) ? CAPACITY / 4 : mat === 'wood' ? CAPACITY : CAPACITY / 4 ) ) );

	const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3(), Y = new THREE.Vector3( 0, 1, 0 );
	const swings = new Map(), doorAt = new Map(); // (a shut door drawn ajar: bv.swing; each door's place in its mesh)
	const placeMatrix = ( piece, part, out ) => {

		q.setFromAxisAngle( Y, piece.rot );
		if ( part.base ) {

			// (the stone base: from under the planks down to below the lowest ground under it)
			const top = piece.y - 0.3, bottom = piece.b ?? piece.y - 1;
			return out.compose( v.set( piece.x, top, piece.z ), q, s.set( 1, Math.max( 0.01, top - bottom ), 1 ) );

		}
		if ( part.hinge ) {

			// (a door: about its hinge at the left post; open, a quarter turn)
			const [ hx, hz ] = toWorld( piece.rot, - DOOR_HW, 0 );
			q.setFromAxisAngle( Y, piece.rot + ( piece.open ? 1 : swings.get( piece.id ) ?? 0 ) * Math.PI / 2 );
			return out.compose( v.set( piece.x + hx, piece.y, piece.z + hz ), q, s.set( 1, 1, 1 ) );

		}
		return out.compose( v.set( piece.x, piece.y, piece.z ), q, s.set( 1, 1, 1 ) );

	};

	// ---- following the shared state: the meshes filled again on any change, and what was added or taken away
	const shown = new Map(); // id → piece as drawn
	const sig = ( P ) => `${ P.type }${ P.x },${ P.y },${ P.z },${ P.rot },${ P.b },${ matOf( P ) },${ !! P.open }`;
	let seen = - 1;
	const bv = { active: false, setGlow };
	// a mesh with nothing in it still costs every frame (each pass walks it): out of sight once everything has been
	// compiled (game.js: a few seconds in), back when its first piece goes up
	let resting = false;
	const show = ( key ) => { for ( const m of meshes[ key ] ) m.visible = ! resting || shownKeys.has( key ); };
	const shownKeys = new Set();
	bv.rest = () => { resting = true; for ( const P of shown.values() ) shownKeys.add( keyOf( P.type, matOf( P ) ) ); for ( const key of Object.keys( meshes ) ) show( key ); };
	/** a shut door drawn k of the way open (a villager going through: villager-view.js) — only here, only to look at */
	bv.swing = ( id, k ) => {

		if ( ( swings.get( id ) ?? 0 ) === k ) return;
		if ( k > 0 ) swings.set( id, k ); else swings.delete( id );
		const P = shown.get( id ), [ key, i ] = doorAt.get( id ) ?? [];
		if ( ! P || P.type !== 'door' || P.open ) return;
		meshes[ key ].forEach( ( m, n ) => { m.setMatrixAt( i, placeMatrix( P, kinds.door[ n ], m4 ) ); m.instanceMatrix.needsUpdate = true; } );

	};
	bv.sync = () => {

		const out = { added: [], removed: [] };
		if ( ws.version === seen ) return out;
		seen = ws.version;
		for ( const [ id, P ] of shown ) { const now = ws.pieces.get( id ); if ( ! now || sig( now ) !== sig( P ) ) { out.removed.push( P ); shown.delete( id ); } }
		for ( const [ id, P ] of ws.pieces ) if ( ! shown.has( id ) ) { out.added.push( P ); shown.set( id, P ); } else shown.set( id, P );
		// (only the kinds that changed are written again: the meshlet pipeline copies a changed mesh's every instance
		// — and the state's version also moves for trees and rocks cut, which change no piece)
		const changed = new Set( [ ...out.added, ...out.removed ].map( ( P ) => keyOf( P.type, matOf( P ) ) ) );
		if ( ! changed.size ) return out;
		const byKey = {};
		for ( const P of shown.values() ) ( byKey[ keyOf( P.type, matOf( P ) ) ] ??= [] ).push( P );
		for ( const key of changed ) {

			const list = byKey[ key ] ?? [], [ type, mat ] = key.split( '|' );
			if ( type === 'door' ) list.forEach( ( P, i ) => doorAt.set( P.id, [ key, i ] ) );
			if ( list.length > meshes[ key ][ 0 ].count ) meshes[ key ] = meshes[ key ].map( ( m, k ) => { m.removeFromParent(); return makeMesh( type, mat, k, Math.ceil( list.length * 1.5 ) ); } );
			meshes[ key ].forEach( ( m, k ) => {

				const part = kinds[ type ][ k ];
				for ( let i = 0; i < m.count; i ++ ) m.setMatrixAt( i, i < list.length ? placeMatrix( list[ i ], part, m4 ) : zero );
				m.instanceMatrix.needsUpdate = true;

			} );
			// (once seen, kept: showing it again would cost more than leaving it)
			if ( list.length ) shownKeys.add( key );
			show( key );

		}
		return out;

	};

	// ---- the ghost: the chosen piece where it would go, see-through; blue or red
	const ghostMat = new THREE.MeshBasicNodeMaterial( { transparent: true, opacity: 0.42, depthWrite: false } );
	ghostMat.color.set( 0x5ab8ff );
	const ghosts = {};
	for ( const type of PIECE_TYPES ) {

		const g = new THREE.Group();
		for ( const part of kinds[ type ] ) { const m = new THREE.Mesh( part.geo, ghostMat ); m.matrixAutoUpdate = false; m.userData.part = part; m.renderOrder = 10; g.add( m ); }
		g.visible = false;
		scene.add( g );
		ghosts[ type ] = g;

	}
	const showGhost = ( piece, ok ) => {

		for ( const type of PIECE_TYPES ) ghosts[ type ].visible = !! piece && piece.type === type;
		if ( ! piece ) return;
		ghostMat.color.set( ok ? 0x5ab8ff : 0xff5a4a );
		for ( const m of ghosts[ piece.type ].children ) { placeMatrix( piece, m.userData.part, m.matrix ); m.matrixWorldNeedsUpdate = true; }

	};

	// ---- the current piece (bottom), the hint, the build menu
	const bar = document.createElement( 'div' );
	bar.id = 'buildbar'; bar.hidden = true;
	const hint = document.createElement( 'div' );
	hint.id = 'buildhint'; hint.hidden = true;
	const cross = document.createElement( 'div' );
	cross.id = 'crosshair'; cross.hidden = true;
	const menuEl = document.createElement( 'div' );
	menuEl.id = 'buildmenu'; menuEl.hidden = true;
	document.body.append( bar, hint, cross, menuEl );
	let sel = 0, turn = 0, mat = 'wood', tab = 0;
	const matFor = ( type ) => ( isFurniture( type ) ? 'wood' : mat );
	const costHtml = ( type ) => Object.entries( costOf( type, matFor( type ) ) ).map( ( [ k, n ] ) => `<span class="${ inv.count( k ) < n ? 'short' : '' }">${ ITEMS[ k ].icon }${ n }</span>` ).join( ' ' );
	// what it's called: "Wood stairs", "Stone wall"; furniture by its own name
	const nameOf = ( type ) => ( isFurniture( type ) ? PIECES[ type ].name : `${ ( TABS[ 0 ].groups[ 2 ].types.includes( type ) && type !== 'gable' && MATS[ mat ].roof ) || MATS[ mat ].name } ${ PIECES[ type ].name.toLowerCase() }` );
	// its picture (makeThumbs, once loaded; till then its emoji)
	const thumbs = {};
	const picture = ( type ) => { const u = thumbs[ keyOf( type, matFor( type ) ) ]; return u ? `<img src="${ u }" alt="">` : PIECES[ type ].icon; };
	const tabOf = ( type ) => TABS.findIndex( ( t ) => t.groups.some( ( g ) => g.types.includes( type ) ) );
	const packOf = ( m ) => PACKS.find( ( P ) => P.mats.includes( m ) );
	const drawMenu = () => {

		const T = TABS[ tab ];
		menuEl.innerHTML = `<div class="panel"><header><h2>Build</h2>${ T.mats ? `<div class="mats">${ packOf( mat ).mats.map( ( m ) => `<button data-mat="${ m }" class="${ m === mat ? 'on' : '' }">${ MATS[ m ].name }</button>` ).join( '' ) }</div>` : '' }<button class="close" title="close (B)">✕</button></header>`
			+ `<div class="tabs">${ TABS.map( ( t, i ) => `<button data-tab="${ i }" class="${ i === tab ? 'on' : '' }">${ t.name }</button>` ).join( '' ) }</div>`
			+ ( T.mats ? `<div class="packs">${ PACKS.map( ( P, i ) => `<button data-pack="${ i }" class="${ P.mats.includes( mat ) ? 'on' : '' }">${ P.name }</button>` ).join( '' ) }</div>` : '' )
			+ T.groups.map( ( g ) => `<h3>${ g.name }</h3><div class="grid">${ g.types.map( ( type ) => { const d = PIECES[ type ]; return `<button class="piece${ PIECE_TYPES[ sel ] === type ? ' on' : '' }" data-type="${ type }">${ d.key ? `<kbd>${ d.key }</kbd>` : '' }<span class="icon">${ picture( type ) }</span><span>${ d.name }</span><span class="cost">${ costHtml( type ) }</span></button>`; } ).join( '' ) }</div>` ).join( '' )
			+ `<div class="keys">${ T.mats ? 'Pick a piece. Then: click builds, R turns it, G the material, F makes the piece you look at of that, X (hold) takes one down, B this menu, right click stops building' : 'Pick something. Then: click puts it down (on the ground or a floor), R turns it, X (hold) picks one up, B this menu, right click stops' }</div></div>`;

	};
	const drawBar = () => {

		const type = PIECE_TYPES[ sel ];
		bar.innerHTML = `<div class="cur"><span class="icon">${ picture( type ) }</span><div>${ nameOf( type ) }<small>${ costHtml( type ) }</small></div></div>`;
		if ( ! menuEl.hidden ) drawMenu();

	};
	menuEl.addEventListener( 'click', ( e ) => {

		const t = e.target.closest( '[data-type], [data-mat], [data-pack], [data-tab], .close' );
		if ( e.target === menuEl || t?.classList.contains( 'close' ) ) { bv.closeMenu(); return; }
		if ( t?.dataset.tab ) { tab = + t.dataset.tab; drawMenu(); return; }
		if ( t?.dataset.pack ) { if ( ! PACKS[ t.dataset.pack ].mats.includes( mat ) ) mat = PACKS[ t.dataset.pack ].mats[ 0 ]; drawBar(); return; }
		if ( t?.dataset.mat ) { mat = t.dataset.mat; drawBar(); return; }
		if ( t?.dataset.type ) { sel = PIECE_TYPES.indexOf( t.dataset.type ); turn = 0; drawBar(); bv.closeMenu(); }

	} );
	for ( const ev of [ 'pointerdown', 'mousedown' ] ) menuEl.addEventListener( ev, ( e ) => e.stopPropagation() );
	let onMenu = null;
	bv.onMenu = ( f ) => { onMenu = f; };
	bv.openMenu = () => { if ( ! bv.active || ! menuEl.hidden ) return; drawMenu(); menuEl.hidden = false; onMenu?.( true ); };
	bv.closeMenu = () => { if ( menuEl.hidden ) return; menuEl.hidden = true; onMenu?.( false ); };
	Object.defineProperty( bv, 'menuOpen', { get: () => ! menuEl.hidden } );
	bv.toggle = ( on = ! bv.active ) => {

		bv.active = on;
		bar.hidden = hint.hidden = cross.hidden = ! on;
		if ( ! on ) { showGhost( null ); highlight( null ); bv.closeMenu(); }
		else drawBar();
		return on;

	};
	// (the wheel: the next one in the same tab; a number: that building piece)
	bv.select = ( i, step = false ) => {

		if ( step ) {

			const list = TABS[ tabOf( PIECE_TYPES[ sel ] ) ].groups.flatMap( ( g ) => g.types ), k = list.indexOf( PIECE_TYPES[ sel ] );
			sel = PIECE_TYPES.indexOf( list[ ( k + i + list.length ) % list.length ] );

		} else if ( i >= 0 && i < PIECE_TYPES.length ) sel = i;
		tab = tabOf( PIECE_TYPES[ sel ] );
		drawBar();

	};
	bv.turn = () => { turn = ( turn + 1 ) % 8; };
	bv.refreshCosts = () => { if ( bv.active ) drawBar(); };
	bv.type = () => PIECE_TYPES[ sel ];
	bv.nextMat = () => { if ( isFurniture( PIECE_TYPES[ sel ] ) && menuEl.hidden ) return; const list = packOf( mat ).mats; mat = list[ ( list.indexOf( mat ) + 1 ) % list.length ]; drawBar(); }; // (within its pack; the menu changes packs)
	bv.mat = () => mat;

	// ---- the pictures: each piece (in each material) drawn on its own — a small renderer of its own on the game's GPU
	// device, a few seconds after loading, one a frame — into an image for the menu and the bar
	bv.makeThumbs = async ( device ) => {

		const SIZE = 128;
		let r = null;
		try {

			r = new THREE.WebGPURenderer( { device, antialias: true, alpha: true } );
			r.setPixelRatio( 1 );
			r.setSize( SIZE, SIZE, false );
			r.toneMapping = THREE.NoToneMapping;
			r.setClearColor( 0x000000, 0 );
			await r.init();
			const sc = new THREE.Scene(), plain = makeLooks( false );
			sc.add( new THREE.HemisphereLight( 0xfff6e8, 0x5d6b78, 1.6 ) );
			const sun = new THREE.DirectionalLight( 0xffffff, 2.4 );
			sun.position.set( 4, 7, 5 );
			sc.add( sun );
			const cam = new THREE.PerspectiveCamera( 26, 1, 0.05, 200 ), c2 = document.createElement( 'canvas' );
			c2.width = c2.height = SIZE;
			const ctx = c2.getContext( '2d' ), box3 = new THREE.Box3(), sphere = new THREE.Sphere(), dir = new THREE.Vector3( 0.85, 0.75, 1.25 ).normalize(), side = new THREE.Vector3( 1.3, 0.8, 0.45 ).normalize();
			for ( const type of PIECE_TYPES ) for ( const m of matsOf( type ) ) {

				const g = new THREE.Group(), piece = { type, x: 0, y: 0, z: 0, rot: 0, b: - 1.4 };
				for ( const part of kinds[ type ] ) { const mesh = new THREE.Mesh( part.geo, plain[ m ][ part.mat ] ); mesh.matrixAutoUpdate = false; placeMatrix( piece, part, mesh.matrix ); g.add( mesh ); }
				sc.add( g );
				g.updateMatrixWorld( true );
				box3.setFromObject( g ).getBoundingSphere( sphere );
				// (slopes — roofs, stairs — from the side: head-on they're a sliver)
				cam.position.copy( sphere.center ).addScaledVector( type === 'roof' || type === 'stairs' ? side : dir, sphere.radius / Math.sin( THREE.MathUtils.degToRad( 12.5 ) ) );
				cam.lookAt( sphere.center );
				r.render( sc, cam );
				ctx.clearRect( 0, 0, SIZE, SIZE );
				ctx.drawImage( r.domElement, 0, 0 );
				thumbs[ keyOf( type, m ) ] = c2.toDataURL();
				sc.remove( g );
				await new Promise( ( res ) => requestAnimationFrame( res ) );

			}
			for ( const set of Object.values( plain ) ) for ( const mt of new Set( Object.values( set ) ) ) mt.dispose();

		} catch ( e ) { console.warn( 'build: the menu\'s pictures', e ); }
		r?.dispose();
		if ( bv.active ) drawBar();

	};

	// ---- where I look: the ground (marched along the view) or a piece, whichever is nearer
	const aimRay = new THREE.Vector3(), aimFrom = new THREE.Vector3();
	const lookAt = ( camera, heightAt ) => {

		camera.getWorldDirection( aimRay );
		aimFrom.copy( camera.position );
		const o = [ aimFrom.x, aimFrom.y, aimFrom.z ], d = [ aimRay.x, aimRay.y, aimRay.z ], max = REACH + 6;
		let tg = Infinity, prev = 0;
		for ( let t = 0.4; t <= max; t += 0.25 ) {

			if ( o[ 1 ] + d[ 1 ] * t < heightAt( o[ 0 ] + d[ 0 ] * t, o[ 2 ] + d[ 2 ] * t ) ) {

				let a = prev, b = t;
				for ( let i = 0; i < 8; i ++ ) { const m = ( a + b ) / 2; if ( o[ 1 ] + d[ 1 ] * m < heightAt( o[ 0 ] + d[ 0 ] * m, o[ 2 ] + d[ 2 ] * m ) ) b = m; else a = m; }
				tg = b;
				break;

			}
			prev = t;

		}
		const hit = layout.raycast( o, d, max );
		const t = hit && hit.t < tg ? hit.t : tg;
		if ( ! Number.isFinite( t ) ) return null;
		return { x: o[ 0 ] + d[ 0 ] * t, y: o[ 1 ] + d[ 1 ] * t, z: o[ 2 ] + d[ 2 ] * t, hit: hit && hit.t < tg ? hit.piece : null };

	};

	// the piece I look at, marked red (taking it down)
	const marks = PIECE_TYPES.reduce( ( o, type ) => {

		const g = new THREE.Group(), mat = new THREE.MeshBasicNodeMaterial( { transparent: true, opacity: 0.5, depthWrite: false } );
		mat.color.set( 0xff5a4a );
		for ( const part of kinds[ type ] ) { const m = new THREE.Mesh( part.geo, mat ); m.matrixAutoUpdate = false; m.userData.part = part; m.renderOrder = 11; m.scale.setScalar( 1.02 ); g.add( m ); }
		g.visible = false;
		scene.add( g );
		o[ type ] = g;
		return o;

	}, {} );
	const highlight = ( piece ) => {

		for ( const type of PIECE_TYPES ) marks[ type ].visible = !! piece && piece.type === type;
		if ( piece ) for ( const m of marks[ piece.type ].children ) { placeMatrix( piece, m.userData.part, m.matrix ); m.matrixWorldNeedsUpdate = true; }

	};

	let current = null, why = '', looked = null, held = 0;
	const keys = ( list ) => list.map( ( [ k, t ] ) => `<kbd>${ k }</kbd> ${ t }` ).join( '&nbsp;&nbsp;' );
	bv.update = ( dt, { camera, player, heightAt } ) => {

		if ( ! bv.active ) return;
		const aim = lookAt( camera, heightAt );
		looked = aim?.hit ?? null;
		const type = PIECE_TYPES[ sel ];
		current = null; why = '';
		if ( ! aim ) why = 'Look at the ground';
		else if ( Math.hypot( aim.x - player.x, aim.z - player.z ) > REACH ) why = 'Too far away';
		else {

			current = layout.snap( type, { ...aim, yaw: player.yaw, turn } );
			if ( current && matFor( type ) !== 'wood' ) current.mat = mat;
			if ( ! current ) why = type === 'foundation' ? 'Nowhere to put it' : type === 'wall' || type === 'doorway' ? 'Build it on a foundation\'s edge' : type === 'stairs' ? 'Build it on a foundation or floor' : type === 'door' ? 'Hang it in a doorway' : type === 'gable' ? 'Build it on top of a wall' : PIECES[ type ].wall ? 'Look at a wall to hang it on' : 'Build it on top of walls';
			else {

				const c = layout.check( current );
				if ( ! c.ok ) why = c.why;
				else if ( ! inv.has( costOf( type, matFor( type ) ) ) ) why = 'Not enough ' + Object.entries( costOf( type, matFor( type ) ) ).filter( ( [ k, n ] ) => inv.count( k ) < n ).map( ( [ k ] ) => ( k === 'log' ? 'logs' : ITEMS[ k ].name.toLowerCase() ) ).join( ' or ' );

			}

		}
		showGhost( current, ! why );
		highlight( held > 0 ? looked : null );
		const re = looked && ! isFurniture( looked.type ) && ! isFurniture( type ) && matOf( looked ) !== mat ? `<kbd>F</kbd> make the ${ PIECES[ looked.type ].name.toLowerCase() } ${ MATS[ mat ].name.toLowerCase() } (${ Object.entries( costOf( looked.type, mat ) ).map( ( [ k, n ] ) => ITEMS[ k ].icon + n ).join( ' ' ) })` : '';
		hint.innerHTML = `${ held > 0 && looked ? `Taking down: ${ Math.round( held / DISMANTLE_S * 100 ) } %` : why ? `<span class="why">${ why }</span>` : '' }<span class="keys">${ keys( isFurniture( type ) ? [ [ 'Click', 'put down' ], [ 'R', 'turn' ], [ 'B', 'menu' ], [ 'X', 'pick up (hold)' ], [ 'Right click', 'done' ] ] : [ [ 'Click', 'build' ], [ 'R', 'turn' ], [ 'B', 'menu' ], [ 'G', 'material' ], [ 'X', 'take down (hold)' ], [ 'Right click', 'done' ] ] ) }${ re ? '<br>' + re : '' }</span>`;

	};
	bv.place = () => ( bv.active && current && ! why ? { ...current } : null );
	bv.restyle = () => ( bv.active && looked && ! isFurniture( looked.type ) && ! isFurniture( PIECE_TYPES[ sel ] ) && matOf( looked ) !== mat ? { id: looked.id, mat, cost: costOf( looked.type, mat ) } : null );
	bv.looked = () => looked;
	bv.dismantle = ( dt, holding ) => {

		if ( ! bv.active || ! holding || ! looked ) { held = 0; return null; }
		held += dt;
		if ( held < DISMANTLE_S ) return null;
		held = 0;
		return looked.id;

	};
	return bv;

}
