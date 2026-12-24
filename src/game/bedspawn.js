// Where she comes back to: beside the bed she last slept in, while it stands; else the world's spawn. No three.js.
//
//   bedOf( home, pieces )                the bed itself, or null (none, or it's gone): home { id, x, y, z } as saved
//   besideBed( bed, { ground, room } )   → [ x, y, z ]: at its side or its foot where there's room, else on top of it

import { PIECES, toWorld } from './building.js';

export function bedOf( home, pieces ) {

	const p = home ? pieces.get( home.id ) : null;
	// (the same bed: not something else built since under its number)
	return p?.type === 'bed' && Math.hypot( p.x - home.x, p.y - home.y, p.z - home.z ) < 0.05 ? p : null;

}

export function besideBed( bed, { ground, room } ) {

	for ( const [ lx, lz ] of [ [ 1, 0 ], [ - 1, 0 ], [ 0, 1.55 ], [ 1, 0.8 ], [ - 1, 0.8 ], [ 1, - 0.8 ], [ - 1, - 0.8 ] ] ) {

		const [ dx, dz ] = toWorld( bed.rot, lx, lz ), x = bed.x + dx, z = bed.z + dz, y = ground( x, z, bed.y + 0.3 );
		if ( Math.abs( y - bed.y ) < 0.6 && room( x, z, y ) ) return [ x, y, z ];

	}
	const [ , y, , , hy ] = PIECES.bed.box;
	return [ bed.x, Math.round( ( bed.y + y + hy ) * 1000 ) / 1000, bed.z ];

}
