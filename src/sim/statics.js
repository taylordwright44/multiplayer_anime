// The solid boxes of what's built, made into colliders only near where they matter (players, moving bodies): a world
// has thousands of pieces, and a physics world pays for each collider in it, every step, however far off.
//
//   const S = createStatics( { make( box ) → collider, drop( collider ) } )
//   S.add( key, boxes )     boxes: [ { c: [ x, y, z ], … } ]; one key's boxes all within a few meters of each other
//   S.remove( key ) → the colliders it had (still there: the caller's to drop)
//   S.keep( [ [ x, z, reach ], … ] )     colliders for every piece within reach; those of cells no longer near dropped

const CELL = 16; // m
const SPREAD = 4; // m: how far a piece's boxes reach from the first one's middle, at most

export function createStatics( { make, drop } ) {

	const pieces = new Map(); // key → { boxes, cell, colliders | null }
	const cells = new Map(); // cell → Set of keys
	const live = new Set(); // cells with colliders
	const cellOf = ( i, j ) => ( i + 4096 ) * 8192 + j + 4096;
	const wake = ( k ) => { const p = pieces.get( k ); p.colliders ??= p.boxes.map( make ); };

	const remove = ( key ) => {

		const p = pieces.get( key );
		if ( ! p ) return [];
		pieces.delete( key );
		const set = cells.get( p.cell );
		set.delete( key );
		if ( ! set.size ) cells.delete( p.cell );
		return p.colliders ?? [];

	};

	return {
		add( key, boxes ) {

			if ( ! boxes.length ) return;
			const [ x, , z ] = boxes[ 0 ].c, cell = cellOf( Math.floor( x / CELL ), Math.floor( z / CELL ) );
			pieces.set( key, { boxes, cell, colliders: null } );
			if ( ! cells.has( cell ) ) cells.set( cell, new Set() );
			cells.get( cell ).add( key );
			if ( live.has( cell ) ) wake( key );

		},
		remove,
		keep( points ) {

			const want = new Set();
			for ( const [ x, z, reach ] of points ) {

				const r = reach + SPREAD;
				for ( let i = Math.floor( ( x - r ) / CELL ); i <= Math.floor( ( x + r ) / CELL ); i ++ ) for ( let j = Math.floor( ( z - r ) / CELL ); j <= Math.floor( ( z + r ) / CELL ); j ++ ) want.add( cellOf( i, j ) );

			}
			for ( const c of want ) if ( ! live.has( c ) ) { live.add( c ); for ( const k of cells.get( c ) ?? [] ) wake( k ); }
			for ( const c of live ) if ( ! want.has( c ) ) {

				live.delete( c );
				for ( const k of cells.get( c ) ?? [] ) { const p = pieces.get( k ); for ( const q of p.colliders ?? [] ) drop( q ); p.colliders = null; }

			}

		},
		get size() { return pieces.size; },
		get active() { let n = 0; for ( const p of pieces.values() ) n += p.colliders?.length ?? 0; return n; }
	};

}
