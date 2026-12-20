// The weapons she can hold (the weapon wheel: game.js), as toon low-poly models made here: a sword and a round
// shield (held together), a greatsword (two hands), and magic (an orb in her palm: game/magic.js). character.js puts them in her hands.
//
// Each model's own frame: the grip's middle (where the hand closes) at the origin, the blade along +Y, its edges
// along ±X (flat faces ±Z); the shield faces +Z (its strap side −Z, on the forearm).

import * as THREE from 'three/webgpu';
import { toon } from './world.js';
import { magicOrb } from '../game/magic.js';

export const WEAPONS = [ 'fists', 'sword', 'greatsword', 'magic' ];

// (per character: each one's materials are lit its own way, character.js `prep`; named so its first-person view
// doesn't take them for her head or hair). Made once per character and kept: a new material is a new shader to
// build, a hitch
let M = null;
export const weaponMaterials = ( prep ) => {

	const m = ( col, rimStrength ) => { const x = toon( { col, rimStrength } ); x.name = 'Weapon'; prep?.( x ); return x; };
	return { steel: m( 0xd9dee4, 0.5 ), bronze: m( 0x9a7a3c, 0.35 ), leather: m( 0x4a3220, 0.2 ), wood: m( 0x8b5a2b, 0.25 ), paint: m( 0x2f5d8a, 0.3 ) };

};

function blade( length, width, thick ) {

	const s = new THREE.Shape();
	s.moveTo( - width / 2, 0 ); s.lineTo( width / 2, 0 ); s.lineTo( width / 2, length - width * 1.4 ); s.lineTo( 0, length ); s.lineTo( - width / 2, length - width * 1.4 ); s.closePath();
	const g = new THREE.ExtrudeGeometry( s, { depth: thick, bevelEnabled: true, bevelThickness: thick * 0.4, bevelSize: thick * 0.6, bevelSegments: 1 } );
	g.translate( 0, 0, - thick / 2 );
	return g;

}

function sword( { length, width, gripLength, guardWidth, hold = 0 } ) {

	const g = new THREE.Group();
	const add = ( geo, mat, y, rx = 0 ) => { const m = new THREE.Mesh( geo, mat ); m.position.y = y; m.rotation.x = rx; g.add( m ); return m; };
	const top = gripLength / 2;
	add( blade( length, width, 0.012 ), M.steel, top + 0.03 );
	add( new THREE.BoxGeometry( guardWidth, 0.035, 0.045 ), M.bronze, top + 0.015 );
	add( new THREE.CylinderGeometry( 0.016, 0.018, gripLength, 10 ), M.leather, 0 );
	add( new THREE.SphereGeometry( 0.028, 12, 8 ), M.bronze, - top - 0.02 );
	g.userData.hold = hold; // (where along the grip her hand is: its middle, or up by the guard for two hands)
	return g;

}

function shield() {

	const g = new THREE.Group(), R = 0.3;
	const face = new THREE.Mesh( new THREE.CylinderGeometry( R, R, 0.035, 36 ), M.paint );
	face.rotation.x = Math.PI / 2; // (its axis along Z: facing +Z)
	const rim = new THREE.Mesh( new THREE.TorusGeometry( R, 0.022, 8, 40 ), M.bronze );
	const boss = new THREE.Mesh( new THREE.SphereGeometry( 0.07, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2 ), M.steel );
	boss.rotation.x = Math.PI / 2; boss.position.z = 0.015;
	const plank = new THREE.Mesh( new THREE.BoxGeometry( 0.05, R * 1.7, 0.012 ), M.wood );
	plank.position.z = 0.02;
	g.add( face, rim, plank, boss );
	return g;

}

/** the models for a weapon: { right, left } (Object3Ds, or null for an empty hand), in materials from weaponMaterials */
export function makeWeapon( name, materials ) {

	M = materials;
	if ( name === 'sword' ) return { right: sword( { length: 0.72, width: 0.05, gripLength: 0.13, guardWidth: 0.17 } ), left: shield() };
	if ( name === 'greatsword' ) return { right: sword( { length: 1.12, width: 0.075, gripLength: 0.3, guardWidth: 0.3, hold: 0.08 } ), left: null };
	if ( name === 'magic' ) return { right: magicOrb(), left: null };
	return { right: null, left: null };

}

/** a weapon's reach (m, from her middle) and where its blow lands: for hitting things (game.js) */
export const REACH = { fists: 1.3, sword: 1.9, greatsword: 2.4, magic: 1.3 };
