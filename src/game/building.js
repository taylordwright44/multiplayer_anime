// Building (as Palworld's): foundations on the ground, and walls, doorways, windows, floors, stairs, roofs and gables
// (the triangles under a roof's sloped sides) built off them, of wood or stone.
// This file is the rules only — no drawing, no network — the same on every machine: where a piece snaps, whether it
// may go there, what holds it up, what falls when a piece goes, and what the pieces are to everything else (the
// solid boxes the player bumps into, the surfaces she walks on, the ground the creatures walk on).
//
//   const L = createLayout( env )       env: { heightAt( x, z ), sea, spawn: { x, z }, obstaclesNear( x, z, r ) →
//                                        [ [ x, z, r ], … ] (trees, rocks, … still standing) }
//   L.set( pieces )                      the pieces: Map id → { id, type, x, y, z, rot, b?, hp, mat? } (mat: 'stone';
//                                        none: wood)
//   L.snap( type, aim )                  where a new piece goes for an aim { x, y, z (the point looked at), hit (the
//                                        piece it's on, or null), yaw (the player's facing), turn (R presses) }:
//                                        { type, x, y, z, rot, b? } or null
//   L.check( piece )                     { ok, why }: may it be built there
//   L.fallsWithout( id )                 the ids that come down if this one goes (it, and what it held up)
//   L.surfaceAt( x, z, y )               the highest floor-like top (foundation, floor, stairs) under (x, z) no more
//                                        than a step above y; −∞ if none
//   L.navAt( x, z, groundY )             the creatures' ground there: null (the terrain's), or { h, blocked, wall, ground? }
//   L.crosses( x0, z0, x1, z1, y )       a creature's step through a wall (walls are thinner than its grid's cells)
//   L.ceilingAt( x, z, y )               the underside of the lowest floor or roof over (x, z) above y; Infinity if none
//   L.raycast( o, d, max )               the nearest piece along a ray: { t, piece } or null
//   L.boxes( piece )                     its solid boxes: [ { c: [ x, y, z ], h: [ hx, hy, hz ], rot, pitch } ]
//   L.near( x, z, r )                    the pieces whose middle is within r (horizontally)
//
// The frame: a piece's rot turns its local x (1, 0, 0) to (cos rot, 0, −sin rot) — three's rotation.y. Positions:
//   foundation, floor: the middle of the cell's top; wall, doorway: the middle of the edge, at its foot; stairs: the
//   middle of the cell at its foot, rot the way up (its local +z); roof: the middle of the cell at the walls' top,
//   rot the way it rises (local +z).
// Supports: a foundation stands on the ground. A wall or doorway stands on the edge of a foundation or floor, or on
// another wall. A floor rests on a wall's top along one of its edges, or reaches one cell out from a floor that does.
// Stairs stand on a foundation or floor. A roof covers a cell built under it (a foundation or floor, up to three
// storeys down), and rests on a wall's top along its low edge or a side, or reaches up to two cells from one that
// does, or leans on a wall whose top its high edge meets. A gable stands on a wall's top: a right triangle 4 m long
// rising ROOF_RISE (a storey) along its local +x (rot: the wall's, or turned half round), under a roof's side — so
// walls and gables stacked fill a roof's side however high it goes. A flat roof rests on walls as a floor does (and
// reaches one cell out the same), its top FLAT_T over theirs; nothing is built on it. A door hangs in a doorway (open:
// swung a quarter turn about its hinge, by the left post, to the doorway's local −z side).

export const G = 4; // m: a cell (a foundation's side)
export const WALL_H = 3; // m: a storey
export const ROOF_RISE = WALL_H; // m: a roof's rise across a cell — a storey: from one wall's top to the next one's
export const FLAT_T = 0.2; // m: a flat roof's thickness (on the walls' tops)
const FOUND_LIFT = 0.3; // m: a foundation's top over the highest ground under it
const FOUND_DROP = 4; // m: the most its top may stand over the lowest ground under it (its stone base reaches down)
const CAMP_R = 14; // m: no building this close to the camp's middle
const STEP_UP = 0.7; // m: a surface counts as under her when it is at most this far above her feet (as the bridges)
const CREATURE_STEP = 0.8; // m: the most a creature steps up (pathfind.js STEP)
const TOL = 0.2, TOL_Y = 0.12; // m: two positions the same

// the pieces: what they cost, how much they take before they break (slimes attacking them: npcs.js)
export const PIECES = {
	foundation: { name: 'Foundation', icon: '🟫', cost: { log: 4, stone: 2 }, hp: 400, key: '1' },
	wall: { name: 'Wall', icon: '🧱', cost: { log: 3 }, hp: 250, key: '2' },
	doorway: { name: 'Doorway', icon: '🔳', cost: { log: 3 }, hp: 200, key: '3' },
	floor: { name: 'Floor', icon: '⬜', cost: { log: 3 }, hp: 200, key: '4' },
	stairs: { name: 'Stairs', icon: '🪜', cost: { log: 4 }, hp: 200, key: '5' },
	roof: { name: 'Roof', icon: '🛖', cost: { log: 3 }, hp: 150, key: '6' },
	window: { name: 'Window', icon: '🪟', cost: { log: 3 }, hp: 200, key: '7' },
	gable: { name: 'Gable', icon: '🔺', cost: { log: 2 }, hp: 150, key: '8' },
	flatroof: { name: 'Flat roof', icon: '⬛', cost: { log: 3 }, hp: 150, key: '9' },
	door: { name: 'Door', icon: '🚪', cost: { log: 2 }, hp: 150, key: '0' },
	// furniture: put down anywhere on the ground or a floor (no snapping), of what it's made of — no choice of
	// material. box: its solid box in its own frame [ x, y (middle, over its foot), z, half x, half y, half z ]
	table: { name: 'Table', icon: '🪑', cost: { log: 4 }, hp: 100, furniture: true, box: [ 0, 0.39, 0, 0.8, 0.39, 0.45 ] },
	chair: { name: 'Chair', icon: '🪑', cost: { log: 2 }, hp: 80, furniture: true, box: [ 0, 0.48, 0, 0.24, 0.48, 0.24 ] },
	bed: { name: 'Bed', icon: '🛏️', cost: { log: 5 }, hp: 120, furniture: true, box: [ 0, 0.3, 0, 0.55, 0.3, 1.05 ] },
	shelf: { name: 'Shelf', icon: '📚', cost: { log: 4 }, hp: 100, furniture: true, box: [ 0, 0.95, 0, 0.6, 0.95, 0.2 ] },
	// decorations: furniture too (new kinds go at the end: a piece travels and is saved by its place in this list).
	//   wall: hangs on a wall (its box out from the wall's face, its foot the box's bottom)
	//   soft: nothing bumps into it (a rug, what hangs flat on a wall)
	//   bars: stands in the creatures' way (they go round it, or attack it when shut out)
	//   light: { at: [ x, y, z ], color, power, reach } — burns at night (always: by day too)
	rug: { name: 'Rug', icon: '🟥', cost: { log: 2 }, hp: 40, furniture: true, soft: true, flat: true, box: [ 0, 0.015, 0, 1.2, 0.015, 0.8 ] },
	hearth: { name: 'Hearth', icon: '🔥', cost: { stone: 6, log: 1 }, hp: 300, furniture: true, box: [ 0, 0.75, 0, 0.8, 0.75, 0.35 ], light: { at: [ 0, 0.55, 0.55 ], color: 0xff8a3a, power: 5, reach: 8, always: true } },
	walllamp: { name: 'Wall lantern', icon: '🏮', cost: { log: 1, stone: 1 }, hp: 40, furniture: true, wall: true, soft: true, box: [ 0, 0.25, 0.16, 0.12, 0.25, 0.16 ], light: { at: [ 0, 0.2, 0.45 ], color: 0xffb45a, power: 4, reach: 8 } },
	painting: { name: 'Painting', icon: '🖼️', cost: { log: 1 }, hp: 40, furniture: true, wall: true, soft: true, box: [ 0, 0.4, 0.03, 0.55, 0.4, 0.03 ] },
	banner: { name: 'Banner', icon: '🚩', cost: { log: 2 }, hp: 40, furniture: true, wall: true, soft: true, box: [ 0, 0.75, 0.05, 0.35, 0.75, 0.05 ] },
	bench: { name: 'Bench', icon: '🪑', cost: { log: 3 }, hp: 80, furniture: true, box: [ 0, 0.24, 0, 0.8, 0.24, 0.2 ] },
	plant: { name: 'Potted plant', icon: '🪴', cost: { stone: 1, log: 1 }, hp: 40, furniture: true, box: [ 0, 0.4, 0, 0.22, 0.4, 0.22 ] },
	lamppost: { name: 'Lamp post', icon: '💡', cost: { log: 2, stone: 1 }, hp: 100, furniture: true, box: [ 0, 1.3, 0, 0.12, 1.3, 0.12 ], light: { at: [ 0.45, 2.0, 0 ], color: 0xffb45a, power: 7, reach: 12 } },
	fence: { name: 'Fence', icon: '🚧', cost: { log: 1 }, hp: 80, furniture: true, bars: true, box: [ 0, 0.5, 0, 1, 0.5, 0.06 ] },
	well: { name: 'Well', icon: '⛲', cost: { stone: 8, log: 3 }, hp: 300, furniture: true, bars: true, box: [ 0, 0.45, 0, 0.85, 0.45, 0.85 ] },
	stall: { name: 'Market stall', icon: '⛺', cost: { log: 6 }, hp: 150, furniture: true, bars: true, box: [ 0, 0.5, 0.35, 1.3, 0.5, 0.4 ] },
	hay: { name: 'Hay bale', icon: '🌾', cost: { log: 1 }, hp: 60, furniture: true, bars: true, box: [ 0, 0.4, 0, 0.7, 0.4, 0.45 ] },
	woodpile: { name: 'Woodpile', icon: '🪵', cost: { log: 6 }, hp: 120, furniture: true, bars: true, box: [ 0, 0.45, 0, 0.9, 0.45, 0.35 ] },
	// (flat: lies on the floor, one over another not allowed)
	firepit: { name: 'Fire pit', icon: '🔥', cost: { stone: 3, log: 2 }, hp: 150, furniture: true, bars: true, box: [ 0, 0.2, 0, 0.6, 0.2, 0.6 ], light: { at: [ 0, 0.9, 0 ], color: 0xff8a3a, power: 7, reach: 11, always: true } },
	// the desert's
	claypots: { name: 'Clay pots', icon: '🏺', cost: { stone: 2 }, hp: 40, furniture: true, box: [ 0, 0.35, 0, 0.45, 0.35, 0.32 ] },
	cactuspot: { name: 'Potted cactus', icon: '🌵', cost: { stone: 1, log: 1 }, hp: 40, furniture: true, box: [ 0, 0.5, 0, 0.24, 0.5, 0.24 ] },
	desertrug: { name: 'Woven rug', icon: '🟧', cost: { log: 2 }, hp: 40, furniture: true, soft: true, flat: true, box: [ 0, 0.015, 0, 1.2, 0.015, 0.8 ] },
	cushion: { name: 'Floor cushion', icon: '🟠', cost: { log: 1 }, hp: 40, furniture: true, box: [ 0, 0.12, 0, 0.32, 0.12, 0.32 ] },
	awning: { name: 'Shade cloth', icon: '⛱️', cost: { log: 4 }, hp: 80, furniture: true, soft: true, box: [ 0, 1.2, 0, 1.6, 1.2, 1.3 ] },
	brazier: { name: 'Brazier', icon: '🔥', cost: { stone: 2, log: 1 }, hp: 120, furniture: true, box: [ 0, 0.5, 0, 0.3, 0.5, 0.3 ], light: { at: [ 0, 1.35, 0 ], color: 0xff9a40, power: 6, reach: 10 } },
	// the snow's
	snowman: { name: 'Snowman', icon: '⛄', cost: { log: 1, stone: 1 }, hp: 50, furniture: true, bars: true, box: [ 0, 0.8, 0, 0.46, 0.8, 0.46 ] },
	sled: { name: 'Sled', icon: '🛷', cost: { log: 3 }, hp: 80, furniture: true, box: [ 0, 0.2, 0, 0.36, 0.2, 0.75 ] },
	skis: { name: 'Crossed skis', icon: '🎿', cost: { log: 2 }, hp: 40, furniture: true, wall: true, soft: true, box: [ 0, 0.75, 0.05, 0.5, 0.75, 0.05 ] },
	icelantern: { name: 'Ice lantern', icon: '🧊', cost: { stone: 2 }, hp: 60, furniture: true, box: [ 0, 0.4, 0, 0.28, 0.4, 0.28 ], light: { at: [ 0, 0.95, 0 ], color: 0x9fd8ff, power: 6, reach: 10 } },
	pelt: { name: 'Fur rug', icon: '🐻', cost: { log: 2 }, hp: 40, furniture: true, soft: true, flat: true, box: [ 0, 0.02, 0, 1.1, 0.02, 0.8 ] },
	// the shore's
	rodrack: { name: 'Fishing rods', icon: '🎣', cost: { log: 3 }, hp: 60, furniture: true, box: [ 0, 0.5, 0, 0.7, 0.5, 0.25 ] },
	fishnet: { name: 'Fishing net', icon: '🕸️', cost: { log: 1 }, hp: 40, furniture: true, wall: true, soft: true, box: [ 0, 0.65, 0.05, 0.85, 0.65, 0.05 ] },
	buoys: { name: 'Hanging buoys', icon: '🛟', cost: { log: 1 }, hp: 40, furniture: true, wall: true, soft: true, box: [ 0, 0.45, 0.1, 0.4, 0.45, 0.1 ] },
	fishrack: { name: 'Drying rack', icon: '🐟', cost: { log: 4 }, hp: 80, furniture: true, bars: true, box: [ 0, 0.9, 0, 1.2, 0.9, 0.2 ] },
	crabpot: { name: 'Crab pots', icon: '🦀', cost: { log: 2 }, hp: 50, furniture: true, box: [ 0, 0.35, 0, 0.45, 0.35, 0.35 ] },
	rowboat: { name: 'Rowing boat', icon: '🚣', cost: { log: 8 }, hp: 200, furniture: true, bars: true, box: [ 0, 0.3, 0, 0.65, 0.3, 1.6 ] },
	beachchair: { name: 'Beach umbrella', icon: '🏖️', cost: { log: 3 }, hp: 60, furniture: true, box: [ 0, 0.3, 0, 0.6, 0.3, 0.8 ] },
	tiki: { name: 'Tiki torch', icon: '🔥', cost: { log: 2 }, hp: 60, furniture: true, box: [ 0, 0.9, 0, 0.1, 0.9, 0.1 ], light: { at: [ 0, 2.1, 0 ], color: 0xff9a40, power: 6, reach: 10 } }
};
export const isFurniture = ( type ) => !! PIECES[ type ]?.furniture;
// the build menu (build-view.js): its tabs, each in groups
export const TABS = [
	{ name: 'Building pieces', mats: true, groups: [
		{ name: 'Foundations & floors', types: [ 'foundation', 'floor', 'stairs' ] },
		{ name: 'Walls', types: [ 'wall', 'doorway', 'window', 'door' ] },
		{ name: 'Roofs', types: [ 'roof', 'gable', 'flatroof' ] }
	] },
	{ name: 'Furniture', mats: false, groups: [
		{ name: 'Furniture', types: [ 'table', 'chair', 'bench', 'bed', 'shelf', 'hearth' ] },
		{ name: 'Decorations', types: [ 'rug', 'plant', 'painting', 'banner', 'walllamp' ] },
		{ name: 'Outdoors', types: [ 'lamppost', 'fence', 'well', 'stall', 'hay', 'woodpile', 'firepit' ] }
	] },
	{ name: 'Themed', mats: false, groups: [
		{ name: 'Desert', types: [ 'claypots', 'cactuspot', 'desertrug', 'cushion', 'awning', 'brazier' ] },
		{ name: 'Snow', types: [ 'snowman', 'sled', 'skis', 'icelantern', 'pelt' ] },
		{ name: 'Beach', types: [ 'rodrack', 'fishnet', 'buoys', 'fishrack', 'crabpot', 'rowboat', 'beachchair', 'tiki' ] }
	] }
];
// what a piece is made of. log: the part of its cost paid in logs, the rest in stone (none given: the piece's own cost)
export const MATS = {
	wood: { name: 'Wood', icon: '🪵', hp: 1 },
	stone: { name: 'Stone', icon: '🪨', hp: 2, log: 0 },
	// (plaster: whitewashed walls in a wooden frame, thatched roofs; brick: red walls, green shingles. New ones go at the end)
	plaster: { name: 'Plaster', icon: '⬜', hp: 1.25, log: 0.5, roof: 'Thatch' },
	brick: { name: 'Brick', icon: '🧱', hp: 1.75, log: 0.01, roof: 'Shingle' },
	adobe: { name: 'Adobe', icon: '🟧', hp: 1.25, log: 0.3, roof: 'Clay' },
	sandstone: { name: 'Sandstone', icon: '🟨', hp: 1.75, log: 0, roof: 'Tile' },
	pine: { name: 'Pine log', icon: '🌲', hp: 1.25, log: 1, roof: 'Snowy' },
	ice: { name: 'Ice', icon: '🧊', hp: 1.5, log: 0, roof: 'Snowy' },
	driftwood: { name: 'Driftwood', icon: '🪵', hp: 1, log: 1, roof: 'Palm' },
	seablue: { name: 'Blue board', icon: '🟦', hp: 1, log: 1, roof: 'Weathered' },
	coral: { name: 'Coral board', icon: '🟥', hp: 1, log: 1, roof: 'Blue shingle' }
};
// the build menu's packs: the materials that go together
export const PACKS = [
	{ name: 'Classic', mats: [ 'wood', 'stone', 'plaster', 'brick' ] },
	{ name: 'Desert', mats: [ 'adobe', 'sandstone' ] },
	{ name: 'Snow', mats: [ 'pine', 'ice' ] },
	{ name: 'Beach', mats: [ 'driftwood', 'seablue', 'coral' ] }
];
export const MAT_TYPES = Object.keys( MATS );
export const matOf = ( p ) => ( MATS[ p?.mat ] && ! isFurniture( p.type ) ? p.mat : 'wood' );
export const costOf = ( type, mat = 'wood' ) => {

	const c = PIECES[ type ].cost;
	const part = MATS[ mat ]?.log;
	if ( part === undefined || isFurniture( type ) ) return c;
	const n = Object.values( c ).reduce( ( a, k ) => a + k, 0 ), logs = Math.ceil( n * part );
	return { ...( logs ? { log: logs } : {} ), ...( n > logs ? { stone: n - logs } : {} ) };

};
export const hpOf = ( type, mat = 'wood' ) => PIECES[ type ].hp * ( isFurniture( type ) ? 1 : MATS[ mat ]?.hp ?? 1 );
export const PIECE_TYPES = Object.keys( PIECES );
const CELLS = new Set( [ 'foundation', 'floor' ] ), WALLS = new Set( [ 'wall', 'doorway', 'window' ] );
export const WALL_TYPES = WALLS;
const stopsCreatures = ( type ) => WALLS.has( type ) || type === 'stairs' || type === 'door' || !! PIECES[ type ].bars;
// how many cells a piece may reach out from one resting on a wall (cantilever)
const REACH = { floor: 1, flatroof: 1, roof: 2 };
// a doorway's opening: 1.6 m wide, 2.3 m high
export const DOOR_HW = 0.8, DOOR_H = 2.3;
// a window's: 1.4 m wide, from 1 m up to 2.2 m
export const WIN_HW = 0.7, WIN_Y0 = 1.0, WIN_Y1 = 2.2;

// ---------------------------------------------------------------- the frame
export const toWorld = ( rot, lx, lz ) => { const c = Math.cos( rot ), s = Math.sin( rot ); return [ lx * c + lz * s, - lx * s + lz * c ]; };
export const toLocal = ( rot, dx, dz ) => { const c = Math.cos( rot ), s = Math.sin( rot ); return [ dx * c - dz * s, dx * s + dz * c ]; };
const same = ( p, x, y, z, tol = TOL ) => Math.abs( p.x - x ) < tol && Math.abs( p.z - z ) < tol && Math.abs( p.y - y ) < TOL_Y;
const angDiff = ( a, b ) => Math.abs( Math.atan2( Math.sin( a - b ), Math.cos( a - b ) ) );
const wrap = ( a ) => Math.atan2( Math.sin( a ), Math.cos( a ) );
// a piece's top: what stands on it stands at this height
export const topOf = ( p ) => ( CELLS.has( p.type ) ? p.y : p.type === 'flatroof' ? p.y + FLAT_T : WALLS.has( p.type ) ? p.y + WALL_H : p.type === 'stairs' ? p.y + WALL_H : p.y + ROOF_RISE );
// a gable's top at lx along it
const gableTop = ( p, lx ) => p.y + ( Math.max( - 2, Math.min( 2, lx ) ) + G / 2 ) / G * ROOF_RISE;
// a cell piece's four edges: the middle of each, and the rot a wall there has
const edgesOf = ( p ) => [ [ 0, 2 ], [ 0, - 2 ], [ 2, 0 ], [ - 2, 0 ] ].map( ( [ lx, lz ] ) => {

	const [ dx, dz ] = toWorld( p.rot, lx, lz );
	return { x: p.x + dx, z: p.z + dz, rot: wrap( p.rot + ( lx ? Math.PI / 2 : 0 ) ) };

} );
// the four cells around a cell piece (its frame)
const neighboursOf = ( p ) => [ [ G, 0 ], [ - G, 0 ], [ 0, G ], [ 0, - G ] ].map( ( [ lx, lz ] ) => { const [ dx, dz ] = toWorld( p.rot, lx, lz ); return { x: p.x + dx, z: p.z + dz }; } );

// a piece of furniture's rectangle on the ground ( rectsOverlap's ), shrunk by m
const rectOf = ( p, m = 0 ) => { const [ x, , z, hx, , hz ] = PIECES[ p.type ].box, [ dx, dz ] = toWorld( p.rot, x, z ); return { x: p.x + dx, z: p.z + dz, rot: p.rot, hx: hx - m, hz: hz - m }; };

// a piece's solid boxes (local half sizes, centred; rot and pitch: turned about y, then tilted about its own x)
export function boxesOf( p ) {

	const box = ( lx, y, lz, hx, hy, hz, pitch = 0 ) => { const [ dx, dz ] = toWorld( p.rot, lx, lz ); return { c: [ p.x + dx, y, p.z + dz ], h: [ hx, hy, hz ], rot: p.rot, pitch }; };
	if ( isFurniture( p.type ) ) { const [ x, y, z, hx, hy, hz ] = PIECES[ p.type ].box; return [ box( x, p.y + y, z, hx, hy, hz ) ]; }
	switch ( p.type ) {

		case 'foundation': {

			const b = p.b ?? p.y - 1, out = [ box( 0, p.y - 0.15, 0, 2, 0.15, 2 ) ];
			if ( p.y - 0.3 - b > 0.02 ) out.push( box( 0, ( b + p.y - 0.3 ) / 2, 0, 1.9, ( p.y - 0.3 - b ) / 2, 1.9 ) );
			return out;

		}
		case 'floor': return [ box( 0, p.y - 0.1, 0, 2, 0.1, 2 ) ];
		case 'flatroof': return [ box( 0, p.y + FLAT_T / 2, 0, 2, FLAT_T / 2, 2 ) ];
		case 'wall': return [ box( 0, p.y + WALL_H / 2, 0, 2, WALL_H / 2, 0.1 ) ];
		case 'doorway': return [
			box( - ( 2 + DOOR_HW ) / 2, p.y + WALL_H / 2, 0, ( 2 - DOOR_HW ) / 2, WALL_H / 2, 0.1 ),
			box( ( 2 + DOOR_HW ) / 2, p.y + WALL_H / 2, 0, ( 2 - DOOR_HW ) / 2, WALL_H / 2, 0.1 ),
			box( 0, p.y + ( WALL_H + DOOR_H ) / 2, 0, DOOR_HW, ( WALL_H - DOOR_H ) / 2, 0.1 )
		];
		case 'window': return [
			box( - ( 2 + WIN_HW ) / 2, p.y + WALL_H / 2, 0, ( 2 - WIN_HW ) / 2, WALL_H / 2, 0.1 ),
			box( ( 2 + WIN_HW ) / 2, p.y + WALL_H / 2, 0, ( 2 - WIN_HW ) / 2, WALL_H / 2, 0.1 ),
			box( 0, p.y + WIN_Y0 / 2, 0, WIN_HW, WIN_Y0 / 2, 0.1 ),
			box( 0, p.y + ( WIN_Y1 + WALL_H ) / 2, 0, WIN_HW, ( WALL_H - WIN_Y1 ) / 2, 0.1 )
		];
		case 'door': return p.open
			? [ box( - DOOR_HW, p.y + DOOR_H / 2, - DOOR_HW + 0.02, 0.05, DOOR_H / 2 - 0.02, DOOR_HW - 0.04 ) ]
			: [ box( 0, p.y + DOOR_H / 2, 0, DOOR_HW - 0.02, DOOR_H / 2 - 0.02, 0.05 ) ];
		case 'gable': {

			// (as steps: 4 blocks a metre wide, each up to its middle's height)
			const out = [];
			for ( let k = 0; k < 4; k ++ ) { const h = ( k + 0.5 ) / 4 * ROOF_RISE; out.push( box( - 1.5 + k, p.y + h / 2, 0, 0.5, h / 2, 0.1 ) ); }
			return out;

		}
		case 'stairs': {

			// (as solid blocks: 4 steps of the 12 drawn, for the things that bump into them)
			const out = [];
			for ( let k = 0; k < 4; k ++ ) { const top = ( k + 1 ) * WALL_H / 4; out.push( box( 0, p.y + top / 2, - 2 + ( k + 0.5 ), 1.2, top / 2, 0.5 ) ); }
			return out;

		}
		case 'roof': {

			const a = Math.atan2( ROOF_RISE, G ), len = Math.hypot( G, ROOF_RISE );
			return [ box( 0, p.y + ROOF_RISE / 2 + 0.08, 0, 2.1, 0.08, len / 2 + 0.12, - a ) ];

		}

	}
	return [];

}

// a box's axes in the world (rot about y, then pitch about its own x)
export function axesOf( b ) {

	const cr = Math.cos( b.rot ), sr = Math.sin( b.rot ), cp = Math.cos( b.pitch ?? 0 ), sp = Math.sin( b.pitch ?? 0 );
	return [ [ cr, 0, - sr ], [ sp * sr, cp, sp * cr ], [ cp * sr, - sp, cp * cr ] ];

}
/** a box's rotation as a quaternion [ x, y, z, w ] (rot about y, then pitch about x) */
export function quatOf( b ) {

	const cy = Math.cos( b.rot / 2 ), sy = Math.sin( b.rot / 2 ), cx = Math.cos( ( b.pitch ?? 0 ) / 2 ), sx = Math.sin( ( b.pitch ?? 0 ) / 2 );
	return [ cy * sx, sy * cx, - sy * sx, cy * cx ];

}

// a ray (origin o, unit direction d) against a box: the distance in, or Infinity (slabs, in the box's frame)
function rayBox( o, d, b ) {

	const A = axesOf( b ), p = [ b.c[ 0 ] - o[ 0 ], b.c[ 1 ] - o[ 1 ], b.c[ 2 ] - o[ 2 ] ];
	let t0 = - Infinity, t1 = Infinity;
	for ( let i = 0; i < 3; i ++ ) {

		const e = A[ i ][ 0 ] * p[ 0 ] + A[ i ][ 1 ] * p[ 1 ] + A[ i ][ 2 ] * p[ 2 ], f = A[ i ][ 0 ] * d[ 0 ] + A[ i ][ 1 ] * d[ 1 ] + A[ i ][ 2 ] * d[ 2 ];
		if ( Math.abs( f ) > 1e-9 ) {

			let ta = ( e + b.h[ i ] ) / f, tb = ( e - b.h[ i ] ) / f;
			if ( ta > tb ) [ ta, tb ] = [ tb, ta ];
			t0 = Math.max( t0, ta ); t1 = Math.min( t1, tb );
			if ( t0 > t1 || t1 < 0 ) return Infinity;

		} else if ( Math.abs( e ) > b.h[ i ] ) return Infinity;

	}
	return t0 >= 0 ? t0 : 0;

}

// a point (x, z) inside a box's footprint (grown by m), with the box's height range [ y0, y1 ] (upright boxes only)
// a roof's top surface at lz along its slope (it rises along its local +z)
const roofTop = ( p, lz ) => p.y + ( lz + G / 2 ) / G * ROOF_RISE + 0.18;
// the climbable shapes of a piece: [ local x middle, half x, half z, top (a height, or ( lx, lz ) => height), bottom
// (where it starts: one far over her head is none of her climb — a roof over the room she stands in), local z middle ]
export const CLIMB_K = 16, CLIMB_PAD = 0.1;
const CLIMB_UP = 0.7; // m: a shape starting more than this over her feet: not there for her
function climbRects( p ) {

	if ( PIECES[ p.type ]?.soft || p.type === 'fence' ) return []; // (a fence: hopped over, vault.js)
	if ( PIECES[ p.type ]?.furniture ) { const [ x, y, z, hx, hy, hz ] = PIECES[ p.type ].box; return [ [ x, hx, hz, p.y + y + hy, p.y, z ] ]; }
	switch ( p.type ) {

		case 'foundation': return [ [ 0, 2, 2, p.y, - Infinity ] ];
		case 'floor': return [ [ 0, 2, 2, p.y, p.y - 0.25 ] ];
		case 'flatroof': return [ [ 0, 2, 2, p.y + FLAT_T, p.y - 0.05 ] ];
		case 'wall': case 'window': return [ [ 0, 2, 0.1, p.y + WALL_H, p.y ] ]; // (a window: climbed as a wall)
		case 'doorway': return [ [ - 1.4, 0.6, 0.1, p.y + WALL_H, p.y ], [ 1.4, 0.6, 0.1, p.y + WALL_H, p.y ] ]; // (its posts: the opening is no wall)
		case 'roof': return [ [ 0, 2.1, 2.1, ( lx, lz ) => roofTop( p, lz ), ( lx, lz ) => roofTop( p, lz ) - 0.4 ] ];
		case 'gable': return [ [ 0, 2, 0.1, ( lx ) => gableTop( p, lx ), p.y ] ];
		default: return [];

	}

}

// a segment (a → b) touching the rectangle |x| ≤ hx, |z| ≤ hz (slabs)
function segRect( ax, az, bx, bz, hx, hz ) {

	let t0 = 0, t1 = 1;
	for ( const [ a, d, hh ] of [ [ ax, bx - ax, hx ], [ az, bz - az, hz ] ] ) {

		if ( Math.abs( d ) < 1e-9 ) { if ( Math.abs( a ) > hh ) return false; continue; }
		let u = ( - hh - a ) / d, v = ( hh - a ) / d;
		if ( u > v ) [ u, v ] = [ v, u ];
		t0 = Math.max( t0, u ); t1 = Math.min( t1, v );
		if ( t0 > t1 ) return false;

	}
	return true;

}

function inFootprint( b, x, z, m = 0 ) {

	const [ lx, lz ] = toLocal( b.rot, x - b.c[ 0 ], z - b.c[ 2 ] );
	return Math.abs( lx ) <= b.h[ 0 ] + m && Math.abs( lz ) <= b.h[ 2 ] + m;

}

// two rectangles ( { x, z, rot, hx, hz } ) overlapping (separating axes)
function rectsOverlap( a, b ) {

	const corners = ( r ) => [ [ 1, 1 ], [ 1, - 1 ], [ - 1, 1 ], [ - 1, - 1 ] ].map( ( [ i, j ] ) => { const [ dx, dz ] = toWorld( r.rot, i * r.hx, j * r.hz ); return [ r.x + dx, r.z + dz ]; } );
	const A = corners( a ), B = corners( b );
	for ( const ax of [ toWorld( a.rot, 1, 0 ), toWorld( a.rot, 0, 1 ), toWorld( b.rot, 1, 0 ), toWorld( b.rot, 0, 1 ) ] ) {

		const pa = A.map( ( c ) => c[ 0 ] * ax[ 0 ] + c[ 1 ] * ax[ 1 ] ), pb = B.map( ( c ) => c[ 0 ] * ax[ 0 ] + c[ 1 ] * ax[ 1 ] );
		if ( Math.max( ...pa ) <= Math.min( ...pb ) || Math.max( ...pb ) <= Math.min( ...pa ) ) return false;

	}
	return true;

}

// two foundations' (or floors') squares overlapping (separating axes, a little shrunk: touching is fine)
function squaresOverlap( a, b, half = 2 - 0.08 ) {

	const axes = [ toWorld( a.rot, 1, 0 ), toWorld( a.rot, 0, 1 ), toWorld( b.rot, 1, 0 ), toWorld( b.rot, 0, 1 ) ];
	const corners = ( p ) => [ [ 1, 1 ], [ 1, - 1 ], [ - 1, 1 ], [ - 1, - 1 ] ].map( ( [ i, j ] ) => { const [ dx, dz ] = toWorld( p.rot, i * half, j * half ); return [ p.x + dx, p.z + dz ]; } );
	const A = corners( a ), B = corners( b );
	for ( const ax of axes ) {

		const pa = A.map( ( c ) => c[ 0 ] * ax[ 0 ] + c[ 1 ] * ax[ 1 ] ), pb = B.map( ( c ) => c[ 0 ] * ax[ 0 ] + c[ 1 ] * ax[ 1 ] );
		if ( Math.max( ...pa ) <= Math.min( ...pb ) || Math.max( ...pb ) <= Math.min( ...pa ) ) return false;

	}
	return true;

}

// ---------------------------------------------------------------- the layout
export function createLayout( env ) {

	let pieces = new Map();
	const B = 4, buckets = new Map(); // (4 m buckets of the pieces' middles)
	const bkey = ( i, j ) => i * 65536 + j;
	let stable = null; // id → cells reached out from a support (0: resting on one); computed when asked
	let boxCache = new Map();

	const L = {
		env,
		get pieces() { return pieces; },
		set( map ) {

			pieces = map;
			buckets.clear();
			for ( const p of pieces.values() ) {

				const k = bkey( Math.floor( p.x / B ), Math.floor( p.z / B ) );
				let l = buckets.get( k );
				if ( ! l ) buckets.set( k, l = [] );
				l.push( p );

			}
			stable = null;
			boxCache = new Map();

		},
		/** one more piece (houses.js, which builds a lot of them: what's worked out already is kept) */
		add( p ) {

			pieces.set( p.id, p );
			const k = bkey( Math.floor( p.x / B ), Math.floor( p.z / B ) );
			if ( ! buckets.has( k ) ) buckets.set( k, [] );
			buckets.get( k ).push( p );
			if ( ! stable ) return;
			// (only its own footing: nothing already there waits for it — each piece was held up when it was added)
			const reach = reachOf( p, stable );
			if ( reach < Infinity ) stable.set( p.id, reach );

		}
	};
	// how far out a piece reaches, given what's held up (st): 0 resting on something, Infinity not held
	const reachOf = ( p, st ) => {

		if ( restsOn( p, ( q ) => st.has( q.id ) ) ) return 0;
		const lim = REACH[ p.type ] ?? 0;
		let best = Infinity;
		if ( lim ) for ( const q of beside( p ) ) if ( st.has( q.id ) ) best = Math.min( best, st.get( q.id ) + 1 );
		return best <= lim ? best : Infinity;

	};

	L.near = ( x, z, r ) => {

		const out = [];
		for ( let i = Math.floor( ( x - r ) / B ); i <= Math.floor( ( x + r ) / B ); i ++ ) for ( let j = Math.floor( ( z - r ) / B ); j <= Math.floor( ( z + r ) / B ); j ++ ) {

			for ( const p of buckets.get( bkey( i, j ) ) ?? [] ) if ( ( p.x - x ) ** 2 + ( p.z - z ) ** 2 <= r * r ) out.push( p );

		}
		return out;

	};
	L.boxes = ( p ) => { let b = boxCache.get( p ); if ( ! b ) boxCache.set( p, b = boxesOf( p ) ); return b; };
	const find = ( x, y, z, types, tol = TOL ) => L.near( x, z, 1 ).find( ( q ) => types.has( q.type ) && same( q, x, y, z, tol ) ) ?? null;
	const anyType = ( ...t ) => new Set( t );
	const T_CELLS = anyType( 'foundation', 'floor' ), T_WALLS = anyType( 'wall', 'doorway', 'window' ), T_FLOOR = anyType( 'floor' ), T_ROOF = anyType( 'roof' );
	const T_SLABS = anyType( 'floor', 'flatroof' ); // (a cell's ceiling: one of them)
	const T_TOPS = anyType( 'wall', 'doorway', 'window', 'gable' ); // (what stands on a wall's top, one at a time)
	// a roof's cell built under it: a foundation or floor up to three storeys down
	const cellUnder = ( p ) => L.near( p.x, p.z, 1 ).some( ( q ) => T_CELLS.has( q.type ) && Math.hypot( q.x - p.x, q.z - p.z ) < TOL && q.y < p.y - 1 && q.y > p.y - 3 * WALL_H - ROOF_RISE - 0.5 );
	// the roof whose side runs along this wall's top (for a gable under it): its rise, as the gable's rot
	const gableRot = ( q ) => {

		for ( const r of L.near( q.x, q.z, 3.5 ) ) {

			if ( r.type !== 'roof' || Math.abs( r.y - ( q.y + WALL_H ) ) > TOL_Y ) continue;
			const [ lx, lz ] = toLocal( r.rot, q.x - r.x, q.z - r.z );
			if ( Math.abs( Math.abs( lx ) - 2 ) > TOL || Math.abs( lz ) > TOL ) continue;
			const [ ux, uz ] = toWorld( r.rot, 0, 1 ), [ wx, wz ] = toWorld( q.rot, 1, 0 );
			return wrap( q.rot + ( ux * wx + uz * wz > 0 ? 0 : Math.PI ) );

		}
		return null;

	};
	L.cellUnder = cellUnder;
	// the floor under (x, z) for furniture: the highest foundation, floor or flat roof top no more than a step over y
	// (null: none — the ground)
	const floorUnder = ( x, z, y ) => {

		let best = null, bh = - Infinity;
		for ( const q of L.near( x, z, 3 ) ) {

			if ( ! T_CELLS.has( q.type ) && q.type !== 'flatroof' ) continue;
			const [ lx, lz ] = toLocal( q.rot, x - q.x, z - q.z ), h = q.type === 'flatroof' ? q.y + FLAT_T : q.y;
			if ( Math.abs( lx ) <= 2 && Math.abs( lz ) <= 2 && h <= y + STEP_UP && h > bh ) { bh = h; best = q; }

		}
		return best ? { piece: best, h: bh } : null;

	};

	// the wall a hanging piece is on: its back (all four corners, a little into the wall) on solid wall, not across a
	// door's or window's opening; on either face
	const wallBehind = ( p, ok = () => true ) => {

		const [ bx, by, , hx, hy ] = PIECES[ p.type ].box;
		const back = [ [ 1, 1 ], [ 1, - 1 ], [ - 1, 1 ], [ - 1, - 1 ] ].map( ( [ i, j ] ) => { const [ dx, dz ] = toWorld( p.rot, bx + i * ( hx - 0.02 ), - 0.06 ); return [ p.x + dx, p.y + by + j * ( hy - 0.02 ), p.z + dz ]; } );
		for ( const q of L.near( p.x, p.z, 3 ) ) {

			if ( ! T_WALLS.has( q.type ) || ! ok( q ) ) continue;
			const [ , lz ] = toLocal( q.rot, p.x - q.x, p.z - q.z );
			if ( Math.abs( Math.abs( lz ) - 0.1 ) > 0.03 || angDiff( p.rot, q.rot + ( lz > 0 ? 0 : Math.PI ) ) > 0.05 ) continue;
			if ( back.every( ( [ x, y, z ] ) => L.boxes( q ).some( ( b ) => Math.abs( y - b.c[ 1 ] ) <= b.h[ 1 ] && inFootprint( b, x, z ) ) ) ) return q;

		}
		return null;

	};

	// ---- what holds a piece up (given who's held up already: `ok`)
	const restsOn = ( p, ok ) => {

		if ( PIECES[ p.type ].wall ) return !! wallBehind( p, ok );
		if ( isFurniture( p.type ) ) {

			// (on the ground, or on a floor that's held up)
			if ( Math.abs( p.y - env.heightAt( p.x, p.z ) ) < 0.15 && ! floorUnder( p.x, p.z, p.y ) ) return true;
			const f = floorUnder( p.x, p.z, p.y + 0.05 );
			return !! f && ok( f.piece ) && Math.abs( f.h - p.y ) < TOL_Y;

		}
		switch ( p.type ) {

			case 'foundation': return true;
			case 'wall': case 'doorway': case 'window': {

				for ( const q of L.near( p.x, p.z, 3 ) ) {

					if ( q === p || ! ok( q ) ) continue;
					if ( T_WALLS.has( q.type ) && same( q, p.x, p.y - WALL_H, p.z ) ) return true;
					if ( T_CELLS.has( q.type ) && Math.abs( q.y - p.y ) < TOL_Y && edgesOf( q ).some( ( e ) => Math.hypot( e.x - p.x, e.z - p.z ) < TOL ) ) return true;

				}
				return false;

			}
			case 'floor': case 'flatroof': case 'roof': {

				// (a roof: over a cell, on a wall's top along its low edge or a side, or its high edge at a wall's top —
				// leaning on it)
				const E = edgesOf( p );
				if ( p.type === 'roof' && ! cellUnder( p ) ) return false;
				const high = p.type === 'roof' ? E.shift() : null;
				for ( const q of L.near( p.x, p.z, 3.5 ) ) {

					if ( q === p || ! T_WALLS.has( q.type ) || ! ok( q ) ) continue;
					if ( Math.abs( q.y + WALL_H - p.y ) < TOL_Y && E.some( ( e ) => Math.hypot( e.x - q.x, e.z - q.z ) < TOL ) ) return true;
					if ( high && Math.abs( q.y + WALL_H - p.y - ROOF_RISE ) < TOL_Y && Math.hypot( high.x - q.x, high.z - q.z ) < TOL ) return true;

				}
				return false;

			}
			case 'gable': return L.near( p.x, p.z, 1 ).some( ( q ) => q !== p && T_WALLS.has( q.type ) && ok( q ) && same( q, p.x, p.y - WALL_H, p.z ) );
			case 'door': return L.near( p.x, p.z, 1 ).some( ( q ) => q !== p && q.type === 'doorway' && ok( q ) && same( q, p.x, p.y, p.z ) );
			case 'stairs': return L.near( p.x, p.z, 1 ).some( ( q ) => q !== p && T_CELLS.has( q.type ) && ok( q ) && same( q, p.x, p.y, p.z ) );

		}
		return false;

	};
	// the pieces a floor or roof may reach out from (the same kind, beside it in its frame; a roof also up or down its slope)
	const beside = ( p ) => {

		const out = [];
		if ( p.type === 'floor' || p.type === 'flatroof' ) for ( const n of neighboursOf( p ) ) { const q = find( n.x, p.y, n.z, anyType( p.type ) ); if ( q ) out.push( q ); }
		if ( p.type === 'roof' ) {

			const [ ux, uz ] = toWorld( p.rot, 0, G ), [ sx, sz ] = toWorld( p.rot, G, 0 );
			for ( const [ dx, dy, dz ] of [ [ sx, 0, sz ], [ - sx, 0, - sz ], [ ux, ROOF_RISE, uz ], [ - ux, - ROOF_RISE, - uz ] ] ) {

				const q = find( p.x + dx, p.y + dy, p.z + dz, T_ROOF );
				if ( q && angDiff( q.rot, p.rot ) < 0.05 && cellUnder( p ) ) out.push( q );

			}

		}
		return out;

	};
	// every piece held up, and how far out it reaches: from the foundations up, until nothing changes
	const stability = () => {

		if ( stable ) return stable;
		stable = new Map();
		for ( const p of pieces.values() ) if ( p.type === 'foundation' ) stable.set( p.id, 0 );
		const has = ( q ) => stable.has( q.id );
		for ( let changed = true, guard = 0; changed && guard < 200; guard ++ ) {

			changed = false;
			for ( const p of pieces.values() ) {

				if ( p.type === 'foundation' ) continue;
				let best = restsOn( p, has ) ? 0 : Infinity;
				if ( best > 0 && REACH[ p.type ] ) for ( const q of beside( p ) ) if ( stable.has( q.id ) ) best = Math.min( best, stable.get( q.id ) + 1 );
				if ( best <= ( REACH[ p.type ] ?? 0 ) && best < ( stable.get( p.id ) ?? Infinity ) ) { stable.set( p.id, best ); changed = true; }

			}

		}
		return stable;

	};
	L.held = ( id ) => stability().has( id );
	// a new piece held up by what's there now
	const supported = ( p ) => {

		const st = stability(), has = ( q ) => st.has( q.id );
		if ( restsOn( p, has ) ) return true;
		const lim = REACH[ p.type ] ?? 0;
		return lim > 0 && beside( p ).some( ( q ) => st.has( q.id ) && st.get( q.id ) + 1 <= lim );

	};

	// what comes down if this piece goes: it, and every piece then no longer held up
	L.fallsWithout = ( id ) => {

		if ( ! pieces.has( id ) ) return [];
		const keep = pieces, rest = new Map( pieces );
		rest.delete( id );
		L.set( rest );
		const st = stability(), out = [ id ];
		for ( const p of rest.values() ) if ( ! st.has( p.id ) ) out.push( p.id );
		L.set( keep );
		return out;

	};

	// ---- may it go there
	const ground = ( p ) => {

		let lo = Infinity, hi = - Infinity;
		for ( let i = - 2; i <= 2; i ++ ) for ( let j = - 2; j <= 2; j ++ ) {

			const [ dx, dz ] = toWorld( p.rot, i * 1.95 / 2 * 1, j * 1.95 / 2 * 1 );
			const h = env.heightAt( p.x + dx, p.z + dz );
			lo = Math.min( lo, h ); hi = Math.max( hi, h );

		}
		return { lo, hi };

	};
	L.groundUnder = ground;
	// a foundation's stone base: down to below the lowest ground under it
	const baseOf = ( p ) => Math.round( ( Math.min( p.y - 1, ground( p ).lo - 0.3 ) ) * 1000 ) / 1000;
	L.baseOf = baseOf;
	// a fence's two ends; two fences joined there (and not one over the other)
	const endsOf = ( p ) => [ 1, - 1 ].map( ( i ) => { const [ dx, dz ] = toWorld( p.rot, i * PIECES.fence.box[ 3 ], 0 ); return [ p.x + dx, p.z + dz ]; } );
	const fenceMeets = ( p, q ) => Math.hypot( p.x - q.x, p.z - q.z ) > 0.7 && endsOf( p ).some( ( [ ax, az ] ) => endsOf( q ).some( ( [ bx, bz ] ) => Math.hypot( ax - bx, az - bz ) < 0.1 ) );
	L.check = ( p ) => {

		if ( ! p || ! PIECES[ p.type ] || ! [ p.x, p.y, p.z, p.rot ].every( Number.isFinite ) ) return { ok: false, why: 'Nowhere to put it' };
		if ( Math.hypot( p.x - env.spawn.x, p.z - env.spawn.z ) < CAMP_R ) return { ok: false, why: 'Too close to the camp' };
		const near = L.near( p.x, p.z, 6 );
		if ( isFurniture( p.type ) ) {

			const D = PIECES[ p.type ], [ , by, , hx, hy, hz ] = D.box, me = rectOf( p, 0.02 );
			if ( D.wall ) {

				if ( ! wallBehind( p ) ) return { ok: false, why: 'Hang it flat on a wall' };
				for ( const q of near ) if ( PIECES[ q.type ].wall && Math.abs( q.y + PIECES[ q.type ].box[ 1 ] - p.y - by ) < PIECES[ q.type ].box[ 4 ] + hy && rectsOverlap( me, rectOf( q ) ) ) return { ok: false, why: 'Something hangs there' };

			}
			if ( env.heightAt( p.x, p.z ) < env.sea - 0.2 && ! floorUnder( p.x, p.z, p.y ) ) return { ok: false, why: 'In the water' };
			if ( D.soft && ! D.wall && near.some( ( q ) => ( q.type === p.type || ( D.flat && PIECES[ q.type ].flat ) ) && Math.abs( q.y - p.y ) < 0.3 && rectsOverlap( me, rectOf( q ) ) ) ) return { ok: false, why: 'Something is in the way' };
			// (nothing solid where it would stand: walls, doors, stairs, other furniture)
			for ( const q of near ) for ( const b of L.boxes( q ) ) {

				// (what's soft is in nothing's way, and a rug goes under the table; two fences meet at their ends)
				if ( PIECES[ q.type ].soft || ( D.soft && ! D.wall && isFurniture( q.type ) ) ) continue;
				if ( p.type === 'fence' && q.type === 'fence' && fenceMeets( p, q ) ) continue;
				if ( b.pitch || b.c[ 1 ] - b.h[ 1 ] >= p.y + by + hy - 0.02 || b.c[ 1 ] + b.h[ 1 ] <= p.y + 0.05 ) continue;
				if ( rectsOverlap( me, { x: b.c[ 0 ], z: b.c[ 2 ], rot: b.rot, hx: b.h[ 0 ], hz: b.h[ 2 ] } ) ) return { ok: false, why: 'Something is in the way' };

			}
			if ( ! D.wall && ! floorUnder( p.x, p.z, p.y ) ) for ( const [ ox, oz, r ] of env.obstaclesNear( p.x, p.z, 2 ) ) {

				const [ lx, lz ] = toLocal( p.rot, ox - me.x, oz - me.z );
				if ( Math.hypot( lx - Math.max( - hx, Math.min( hx, lx ) ), lz - Math.max( - hz, Math.min( hz, lz ) ) ) < r ) return { ok: false, why: 'Something is in the way' };

			}
			if ( ! supported( p ) ) return { ok: false, why: 'Put it on the ground or a floor' };
			return { ok: true };

		}
		switch ( p.type ) {

			case 'foundation': {

				const g = ground( p );
				if ( g.lo < env.sea - 1 ) return { ok: false, why: 'Too deep in the water' };
				if ( p.y - g.lo > FOUND_DROP + 0.01 ) return { ok: false, why: 'The ground drops away too far' };
				if ( g.hi > p.y + 1.0 ) return { ok: false, why: 'The ground is in the way' };
				for ( const q of near ) if ( T_CELLS.has( q.type ) && Math.abs( q.y - p.y ) < 2.5 && squaresOverlap( p, q ) ) return { ok: false, why: 'Something is built there' };
				for ( const [ ox, oz, r ] of env.obstaclesNear( p.x, p.z, 4 ) ) {

					const [ lx, lz ] = toLocal( p.rot, ox - p.x, oz - p.z );
					const cx = Math.max( - 2, Math.min( 2, lx ) ), cz = Math.max( - 2, Math.min( 2, lz ) );
					if ( Math.hypot( lx - cx, lz - cz ) < r - 0.05 ) return { ok: false, why: 'Something is in the way' };

				}
				return { ok: true };

			}
			case 'floor': case 'flatroof':
				for ( const q of near ) if ( ( T_CELLS.has( q.type ) || q.type === 'flatroof' ) && Math.abs( q.y - p.y ) < 1 && squaresOverlap( p, q ) ) return { ok: false, why: 'Something is built there' };
				if ( near.some( ( q ) => q.type === 'stairs' && Math.abs( q.y + WALL_H - p.y ) < 0.5 && Math.hypot( q.x - p.x, q.z - p.z ) < 0.5 ) ) return { ok: false, why: 'The stairs come up there' };
				break;
			case 'wall': case 'doorway': case 'window': case 'gable':
				if ( find( p.x, p.y, p.z, T_TOPS ) ) return { ok: false, why: 'Something is built there' };
				break;
			case 'stairs':
				if ( near.some( ( q ) => q.type === 'stairs' && same( q, p.x, p.y, p.z ) ) ) return { ok: false, why: 'Something is built there' };
				if ( near.some( ( q ) => T_SLABS.has( q.type ) && same( q, p.x, p.y + WALL_H, p.z, 0.5 ) ) ) return { ok: false, why: 'A floor is in the way' };
				break;
			case 'door':
				if ( near.some( ( q ) => q.type === 'door' && same( q, p.x, p.y, p.z ) ) ) return { ok: false, why: 'There\'s a door there' };
				break;
			case 'roof':
				if ( near.some( ( q ) => q.type === 'roof' && same( q, p.x, p.y, p.z ) ) ) return { ok: false, why: 'Something is built there' };
				if ( ! cellUnder( p ) ) return { ok: false, why: 'Needs a floor or foundation under it' };
				break;

		}
		if ( ! supported( p ) ) return { ok: false, why: p.type === 'roof' ? 'Needs a wall under its low edge or side, or one its top meets' : p.type === 'floor' || p.type === 'flatroof' || p.type === 'gable' ? 'Needs a wall under it' : p.type === 'door' ? 'Hang it in a doorway' : WALLS.has( p.type ) ? 'Needs a foundation or wall under it' : 'Needs a foundation or floor under it' };
		return { ok: true };

	};

	// ---- where it snaps
	L.snap = ( type, aim ) => {

		const A = aim, turn = A.turn ?? 0;
		const score = ( x, y, z ) => Math.hypot( x - A.x, z - A.z ) + 0.5 * Math.abs( y - A.y );
		let best = null, bs = Infinity;
		// (a cell already built over: not offered)
		const taken = ( c ) => ( T_SLABS.has( c.type ) ? !! find( c.x, c.y, c.z, T_SLABS ) : c.type === 'roof' ? !! find( c.x, c.y, c.z, T_ROOF ) || ! cellUnder( c ) : false );
		const offer = ( c, s, limit ) => { if ( s < limit && s < bs && ! taken( c ) ) { bs = s; best = c; } };
		const around = L.near( A.x, A.z, 9 );
		if ( PIECES[ type ].wall ) {

			// on the wall I look at, on the side I see (the nearest one otherwise), its middle where I look — kept on the
			// wall, an eighth of a metre a step along and up
			let q = A.hit && T_WALLS.has( A.hit.type ) ? A.hit : null;
			if ( ! q ) for ( const w of around ) { if ( ! T_WALLS.has( w.type ) || A.y < w.y - 0.5 || A.y > w.y + WALL_H + 0.5 ) continue; const d = L.distTo( w, A.x, A.z ); if ( d < 1.2 && d < bs ) { bs = d; q = w; } }
			if ( ! q ) return null;
			const [ , by, , hx, hy ] = PIECES[ type ].box, step = ( v ) => Math.round( v * 8 ) / 8;
			const [ lx, lz ] = toLocal( q.rot, A.x - q.x, A.z - q.z ), [ fx, fz ] = toWorld( q.rot, 0, 1 );
			// (looked at on its edge or top, or not at all: the face toward me — the yaw is where I face from: + π)
			const sg = Math.abs( lz ) > 0.05 ? Math.sign( lz ) : fx * Math.sin( A.yaw ) + fz * Math.cos( A.yaw ) > 0 ? 1 : - 1;
			const along = Math.max( - 2 + hx, Math.min( 2 - hx, step( lx ) ) ), foot = Math.max( 0, Math.min( WALL_H - 2 * hy, step( A.y - q.y - by ) ) );
			const [ dx, dz ] = toWorld( q.rot, along, sg * 0.1 );
			return { type, x: q.x + dx, y: Math.round( ( q.y + foot ) * 1000 ) / 1000, z: q.z + dz, rot: wrap( q.rot + ( sg > 0 ? 0 : Math.PI ) ) };

		}
		if ( type === 'fence' ) {

			// on from a fence's end, the way I aim (its line, or an eighth of a turn at a time; R: a turn more)
			let end = null, bd = 1.6;
			for ( const q of around ) if ( q.type === 'fence' ) for ( const [ ex, ez ] of endsOf( q ) ) {

				const d = Math.hypot( ex - A.x, ez - A.z );
				if ( d < bd && ! around.some( ( o ) => o !== q && o.type === 'fence' && endsOf( o ).some( ( [ x, z ] ) => Math.hypot( x - ex, z - ez ) < 0.1 ) ) ) { bd = d; end = { q, ex, ez }; }

			}
			if ( end ) {

				const { q, ex, ez } = end, [ ox, oz ] = [ ex - q.x, ez - q.z ], h = PIECES.fence.box[ 3 ];
				const want = bd > 0.25 ? Math.atan2( - ( A.z - ez ), A.x - ex ) : Math.atan2( - oz, ox ), out = Math.atan2( - oz, ox );
				const rot = wrap( out + Math.max( - 2, Math.min( 2, Math.round( wrap( want - out ) / ( Math.PI / 4 ) ) ) ) * Math.PI / 4 + turn * Math.PI / 4 ), [ dx, dz ] = toWorld( rot, h, 0 );
				const x = ex + dx, z = ez + dz, f = floorUnder( x, z, q.y );
				return { type, x, y: Math.round( ( f ? f.h : env.heightAt( x, z ) ) * 1000 ) / 1000, z, rot };

			}

		}
		if ( isFurniture( type ) ) {

			const f = floorUnder( A.x, A.z, A.y + 0.3 ), y = f ? f.h : env.heightAt( A.x, A.z );
			let rot = wrap( A.yaw + turn * Math.PI / 4 );
			if ( f ) rot = wrap( f.piece.rot + Math.round( wrap( rot - f.piece.rot ) / ( Math.PI / 4 ) ) * Math.PI / 4 );
			return { type, x: A.x, y: Math.round( y * 1000 ) / 1000, z: A.z, rot };

		}
		switch ( type ) {

			case 'foundation': {

				// beside a foundation (the nearest free side to where I look; looking at its top: the side nearest that)
				for ( const f of around ) {

					if ( f.type !== 'foundation' || Math.abs( f.y - A.y ) > 3 ) continue;
					for ( const n of neighboursOf( f ) ) {

						if ( around.some( ( q ) => q.type === 'foundation' && Math.hypot( q.x - n.x, q.z - n.z ) < 1 && Math.abs( q.y - f.y ) < 2.5 ) ) continue;
						offer( { type, x: n.x, y: f.y, z: n.z, rot: f.rot }, Math.hypot( n.x - A.x, n.z - A.z ), A.hit === f ? 9 : 3.2 );

					}

				}
				if ( best ) break;
				// on its own: where I look, turned as I face (R: a quarter turn more), its top over the highest ground
				const p = { type, x: A.x, y: 0, z: A.z, rot: wrap( A.yaw + turn * Math.PI / 4 ) };
				p.y = ground( p ).hi + FOUND_LIFT;
				best = p;
				break;

			}
			case 'wall': case 'doorway': case 'window': {

				for ( const q of around ) {

					if ( T_CELLS.has( q.type ) && Math.abs( q.y - A.y ) < 3 ) for ( const e of edgesOf( q ) ) {

						if ( find( e.x, q.y, e.z, T_TOPS ) ) continue;
						offer( { type, x: e.x, y: q.y, z: e.z, rot: e.rot }, score( e.x, q.y + 1, e.z ), 3 );

					}
					if ( T_WALLS.has( q.type ) && ! find( q.x, q.y + WALL_H, q.z, T_TOPS ) ) offer( { type, x: q.x, y: q.y + WALL_H, z: q.z, rot: q.rot }, score( q.x, q.y + WALL_H + 0.3, q.z ), 3 );

				}
				break;

			}
			case 'door': {

				for ( const q of around ) if ( q.type === 'doorway' && ! around.some( ( d ) => d.type === 'door' && same( d, q.x, q.y, q.z ) ) ) offer( { type, x: q.x, y: q.y, z: q.z, rot: q.rot }, score( q.x, q.y + 1.2, q.z ), 3 );
				break;

			}
			case 'gable': {

				// on a wall's top; rising as the roof over it does (none: R turns it round)
				for ( const q of around ) {

					if ( ! T_WALLS.has( q.type ) || find( q.x, q.y + WALL_H, q.z, T_TOPS ) ) continue;
					const rot = gableRot( q ) ?? wrap( q.rot + ( turn % 2 ) * Math.PI );
					offer( { type, x: q.x, y: q.y + WALL_H, z: q.z, rot }, score( q.x, q.y + WALL_H + 0.5, q.z ), 3.5 );

				}
				break;

			}
			case 'floor': case 'flatroof': case 'roof': {

				for ( const q of around ) {

					if ( T_WALLS.has( q.type ) ) {

						// the cells on either side of a wall, at its top (a roof rising away from the wall; R: leaning on
						// it instead, its high edge at the wall's top)
						for ( const sg of [ 1, - 1 ] ) {

							const [ dx, dz ] = toWorld( q.rot, 0, 2 * sg ), lean = type === 'roof' && turn % 2 === 1, y = q.y + WALL_H - ( lean ? ROOF_RISE : 0 );
							const rot = type === 'roof' ? wrap( q.rot + ( sg > 0 ? 0 : Math.PI ) + ( lean ? Math.PI : 0 ) ) : q.rot;
							offer( { type, x: q.x + dx, y, z: q.z + dz, rot }, score( q.x + dx, y + ( lean ? ROOF_RISE / 2 : 0 ), q.z + dz ), 3.5 );

						}

					}
					if ( type !== 'roof' && q.type === type ) for ( const n of neighboursOf( q ) ) offer( { type, x: n.x, y: q.y, z: n.z, rot: q.rot }, score( n.x, q.y, n.z ), 3.5 );
					if ( type === 'roof' && q.type === 'roof' ) {

						const [ ux, uz ] = toWorld( q.rot, 0, G ), [ sx, sz ] = toWorld( q.rot, G, 0 );
						for ( const [ dx, dy, dz ] of [ [ ux, ROOF_RISE, uz ], [ sx, 0, sz ], [ - sx, 0, - sz ] ] ) offer( { type, x: q.x + dx, y: q.y + dy, z: q.z + dz, rot: q.rot }, score( q.x + dx, q.y + dy, q.z + dz ), 3.5 );

					}

				}
				break;

			}
			case 'stairs': {

				for ( const q of around ) {

					if ( ! T_CELLS.has( q.type ) ) continue;
					// up the way I face (R: a quarter turn more), in the cell's frame
					const k = Math.round( wrap( A.yaw + Math.PI - q.rot ) / ( Math.PI / 2 ) ) + turn;
					offer( { type, x: q.x, y: q.y, z: q.z, rot: wrap( q.rot + k * Math.PI / 2 ) }, score( q.x, q.y, q.z ), 3 );

				}
				break;

			}

		}
		if ( best?.type === 'foundation' ) best.b = baseOf( best );
		if ( best && best.type !== 'foundation' ) best.y = Math.round( best.y * 1000 ) / 1000;
		return best;

	};

	// ---- what the pieces are to the rest of the world
	// floor-like tops under (x, z): foundations and floors flat, stairs a ramp (along their way up)
	L.surfaceAt = ( x, z, y = Infinity ) => {

		let best = - Infinity;
		for ( const p of L.near( x, z, 3 ) ) {

			let h;
			const [ lx, lz ] = toLocal( p.rot, x - p.x, z - p.z );
			if ( p.type === 'foundation' || p.type === 'floor' ) { if ( Math.abs( lx ) > 2 || Math.abs( lz ) > 2 ) continue; h = p.y; }
			else if ( p.type === 'flatroof' ) { if ( Math.abs( lx ) > 2 || Math.abs( lz ) > 2 ) continue; h = p.y + FLAT_T; }
			else if ( p.type === 'stairs' ) { if ( Math.abs( lx ) > 1.25 || Math.abs( lz ) > 2 ) continue; h = p.y + ( lz + 2 ) / G * WALL_H; }
			// (where a climb tops out: a wall's top, a roof)
			else if ( WALLS.has( p.type ) ) { if ( Math.abs( lx ) > 2 || Math.abs( lz ) > 0.16 ) continue; h = p.y + WALL_H; }
			else if ( p.type === 'roof' ) { if ( Math.abs( lx ) > 2.1 || Math.abs( lz ) > 2.1 ) continue; h = roofTop( p, lz ); }
			else if ( p.type === 'gable' ) { if ( Math.abs( lx ) > 2 || Math.abs( lz ) > 0.16 ) continue; h = gableTop( p, lx ); }
			else continue;
			if ( h <= y + STEP_UP && h > best ) best = h;

		}
		return best;

	};

	// the underside of what's built over (x, z) above y — a floor, a flat roof, a roof — or Infinity (game.js: the
	// camera indoors)
	L.ceilingAt = ( x, z, y ) => {

		let best = Infinity;
		for ( const p of L.near( x, z, 3.5 ) ) {

			const [ lx, lz ] = toLocal( p.rot, x - p.x, z - p.z );
			if ( Math.abs( lx ) > 2.1 || Math.abs( lz ) > 2.1 ) continue;
			const h = p.type === 'floor' ? p.y - 0.2 : p.type === 'flatroof' ? p.y : p.type === 'roof' ? roofTop( p, Math.max( - 2, Math.min( 2, lz ) ) ) - 0.4 : null;
			if ( h !== null && h > y && h < best ) best = h;

		}
		return best;

	};
	// for climbing (game.js): the built things as a steep height field — each solid piece's top, falling away
	// CLIMB_K m a metre from just outside its footprint (CLIMB_PAD: clear of her body) down to the ground, as if solid
	// from the ground up. A wall is then a face ~86° steep to climb, its top a ridge to stand on; a wall under a floor
	// or a roof, a face up to it. y: her feet — what starts well over her head isn't there (the roof over a room she
	// walks in, a floor a storey up: not a wall at the doorway). −Infinity: nothing built there
	L.climbAt = ( x, z, y = Infinity ) => {

		let best = - Infinity;
		for ( const p of L.near( x, z, 3.5 ) ) for ( const [ cx, hx, hz, top, bottom, cz = 0 ] of climbRects( p ) ) {

			const [ lx, lz ] = toLocal( p.rot, x - p.x, z - p.z );
			const clx = Math.max( - hx, Math.min( hx, lx - cx ) ) + cx, clz = Math.max( - hz, Math.min( hz, lz - cz ) ) + cz;
			if ( ( typeof bottom === 'function' ? bottom( clx, clz ) : bottom ) > y + CLIMB_UP ) continue;
			const d = Math.hypot( Math.max( 0, Math.abs( lx - cx ) - hx ), Math.max( 0, Math.abs( lz - cz ) - hz ) );
			const h = ( typeof top === 'function' ? top( clx, clz ) : top ) - CLIMB_K * Math.max( 0, d - CLIMB_PAD );
			if ( h > best ) best = h;

		}
		return best;

	};

	// the creatures' ground (the lowest storey only: they don't climb stairs): a foundation's top, walkable unless a
	// wall, a doorway's post or stairs stand there (a margin m: their size)
	L.navAt = ( x, z, groundY, m = 0.35 ) => {

		const near = L.near( x, z, 3.5 );
		let found = null;
		for ( const p of near ) {

			if ( p.type !== 'foundation' || p.y < groundY - 1.5 || p.y > groundY + FOUND_DROP + 0.5 ) continue;
			const [ lx, lz ] = toLocal( p.rot, x - p.x, z - p.z );
			if ( Math.abs( lx ) <= 2 && Math.abs( lz ) <= 2 && ( ! found || p.y > found.y ) ) found = p;

		}
		const h = found ? found.y : groundY;
		let wall = false;
		for ( const p of near ) {

			// (a foundation standing higher than a step over this cell's ground, close by: its side is a wall too)
			if ( p.type === 'foundation' && p !== found && p.y > h + CREATURE_STEP && L.distTo( p, x, z ) < 1.3 ) wall = true;
			if ( ! stopsCreatures( p.type ) ) continue;

			for ( const b of L.boxes( p ) ) {

				// (in its way: from below its knees to above its head — a wall on a foundation over low ground too)
				if ( b.c[ 1 ] - b.h[ 1 ] >= h + 1.2 || b.c[ 1 ] + b.h[ 1 ] <= h + 0.1 ) continue;
				if ( inFootprint( b, x, z, m ) ) return { h, blocked: true, wall: true };
				if ( inFootprint( b, x, z, 1.3 ) ) wall = true;

			}

		}
		// (wall: a wall stands by — so thin it may run between two cells' middles: a step across is checked, crosses)
		return found ? { h, blocked: false, wall } : wall ? { h, blocked: false, wall, ground: true } : null;

	};
	// a creature's step from (x0, z0) to (x1, z1), its feet at y: through a wall, a doorway's post or stairs? (a
	// segment against each box's rectangle, grown by m)
	L.crosses = ( x0, z0, x1, z1, y, m = 0.12 ) => {

		for ( const p of L.near( ( x0 + x1 ) / 2, ( z0 + z1 ) / 2, 3.5 + Math.hypot( x1 - x0, z1 - z0 ) / 2 ) ) {

			// (onto a foundation higher than a step, from outside it: its side)
			if ( p.type === 'foundation' ) {

				if ( p.y <= y + CREATURE_STEP || L.distTo( p, x0, z0 ) <= 0 ) continue;
				const [ ax, az ] = toLocal( p.rot, x0 - p.x, z0 - p.z ), [ bx, bz ] = toLocal( p.rot, x1 - p.x, z1 - p.z );
				if ( segRect( ax, az, bx, bz, G / 2 + m, G / 2 + m ) ) return true;
				continue;

			}
			if ( ! stopsCreatures( p.type ) ) continue;
			for ( const b of L.boxes( p ) ) {

				if ( b.c[ 1 ] - b.h[ 1 ] >= y + 1.2 || b.c[ 1 ] + b.h[ 1 ] <= y + 0.1 ) continue;
				const [ ax, az ] = toLocal( b.rot, x0 - b.c[ 0 ], z0 - b.c[ 2 ] ), [ bx, bz ] = toLocal( b.rot, x1 - b.c[ 0 ], z1 - b.c[ 2 ] );
				if ( segRect( ax, az, bx, bz, b.h[ 0 ] + m, b.h[ 2 ] + m ) ) return true;

			}

		}
		return false;

	};
	// the pieces whose footprint (grown by r) covers (x, z): the ground a tree or rock would grow back into
	// how far (x, z) is from a piece's footprint (0: on it)
	L.distTo = ( p, x, z ) => {

		const F = isFurniture( p.type ) ? rectOf( p ) : null;
		const [ lx, lz ] = toLocal( p.rot, x - ( F ?? p ).x, z - ( F ?? p ).z ), hx = F ? F.hx : G / 2, hz = F ? F.hz : WALLS.has( p.type ) ? 0.1 : G / 2;
		return Math.hypot( Math.max( 0, Math.abs( lx ) - hx ), Math.max( 0, Math.abs( lz ) - hz ) );

	};
	L.covers = ( x, z, r = 0 ) => L.near( x, z, 3 + r ).some( ( p ) => p.type === 'foundation' && L.boxes( p ).some( ( b ) => inFootprint( b, x, z, r ) ) );

	L.raycast = ( o, d, max = 30 ) => {

		let best = null;
		const steps = Math.ceil( max / 2 );
		const seen = new Set();
		for ( let i = 0; i <= steps; i ++ ) {

			const t = i * 2, x = o[ 0 ] + d[ 0 ] * t, z = o[ 2 ] + d[ 2 ] * t;
			for ( const p of L.near( x, z, 5 ) ) {

				if ( seen.has( p ) ) continue;
				seen.add( p );
				for ( const b of L.boxes( p ) ) { const h = rayBox( o, d, b ); if ( h < max && ( ! best || h < best.t ) ) best = { t: h, piece: p }; }

			}

		}
		return best;

	};

	return L;

}
