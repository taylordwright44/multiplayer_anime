// Over a fence: a quick hop from one side to the other, not a climb. No three.js.
//
//   vaultAt( L, { x, y, z, dx, dz }, { ground, clear, far } )   feet, and the way she pushes (unit)
//     → { x0, y0, z0, x1, y1, z1, peak, rail } or null            L: building.js createLayout's
//       ground( x, z, y ): what she'd stand on there; clear( x, z, y ): room for her there; far: over a long drop too
//   vaultPose( V, u )  → { x, y, z }                              u: 0 … 1

import { PIECES, toLocal, toWorld } from './building.js';

const REACH = 0.62, LAND = 0.62; // m from the fence's middle: how close she is as it starts, how far past it she lands
const DROP = 1.3, RISE = 0.7; // m: the most it goes down unasked (a balcony's rail), and up

export function vaultAt( L, { x, y, z, dx, dz }, { ground, clear = () => true, far = false } ) {

	let best = null;
	for ( const p of L.near( x, z, 2.5 ) ) {

		if ( p.type !== 'fence' ) continue;
		const [ , , , hx, hy ] = PIECES.fence.box, top = p.y + hy * 2;
		if ( top < y + 0.3 || p.y > y + 0.8 || y < p.y - 1 ) continue;
		const [ lx, lz ] = toLocal( p.rot, x - p.x, z - p.z ), [ ux, uz ] = toLocal( p.rot, dx, dz ), side = lz > 0 ? 1 : - 1;
		const across = - uz * side; // (1: straight at it)
		if ( Math.abs( lz ) > REACH || across < 0.6 || Math.abs( lx + ux / across * Math.abs( lz ) ) > hx + 0.05 ) continue;
		const tx = Math.max( - hx, Math.min( hx, lx + ux / across * 0.5 ) ), [ wx, wz ] = toWorld( p.rot, tx, - side * LAND ), x1 = p.x + wx, z1 = p.z + wz;
		const y1 = ground( x1, z1, Math.max( y, p.y ) + 0.5 );
		if ( y1 - y > RISE || ( y - y1 > DROP && ! far ) || ! clear( x1, z1, y1 ) ) continue;
		if ( best && best.near <= Math.abs( lz ) ) continue;
		best = { near: Math.abs( lz ), rail: top, x0: x, y0: y, z0: z, x1, z1, y1: Math.max( y1, y - DROP ) }; // (further down: she falls the rest)

	}
	if ( best ) best.peak = Math.max( 0.25, best.rail + 0.12 - ( best.y0 + best.y1 ) / 2 );
	return best;

}

export const vaultPose = ( V, u ) => ( { x: V.x0 + ( V.x1 - V.x0 ) * u, z: V.z0 + ( V.z1 - V.z0 ) * u, y: V.y0 + ( V.y1 - V.y0 ) * u + V.peak * 4 * u * ( 1 - u ) } );
