// What grows and lies about the world (trees, bushes, cacti, rocks), kept two ways:
//
//   - packed: every one of them, from a scan at load, in typed arrays sorted by 48 m chunk (a few MB, no objects):
//     what's drawn from afar (forest.js's cards, the rock meshes), the map, the counts;
//   - near: a chunk's objects (each tree's { x, y, z, s, … }, the colliders, what can be cut down) made the first time
//     anything asks for them (the ring of real trees, the movers, physics, paths, a blow), and dropped once nothing
//     has asked for a while and the camera is far: the memory doesn't grow with the world.
//
// Every machine makes the same of a chunk (the scan is the seed's alone, each grid cell its own random numbers), so a
// thing's key — its kind, its chunk and its place in the chunk — names the same tree or rock for everyone.
//
//   const P = createPacked( fields )            P.push( … ), then P.sortBy( chunkOf ): P.start[ c ] … P.start[ c + 1 ]
//   const sc = createScatter( { chunk, half, plants, rocks, make } )
//   sc.chunk( c )                               the chunk's objects: { plants, rocks, colliders, nodes, byKind }
//   sc.obstacles                                inRect( x0, z0, x1, z1 ), near( x, z, r ), add( [ x, z, r ] ) (see below)
//   sc.node( key ), sc.nodesIn( x0, z0, x1, z1 )
//   sc.sweep( x, z, keep )                      drop the chunks not asked for lately, farther than keep chunks
//
// Colliders: [ x, z, r, shape? ] (shape: a rock's hull), off: true while cut down. obstacles.inRect gives those whose
// middle is in the rectangle (off ones too: callers check), near those reaching within r of the point (on ones only).

/** a cell's random numbers: the seed, a salt and the cell's indices hashed into a mulberry32 state */
export function cellRandom( seed ) {

	let st = 0;
	const rnd = () => {

		st = ( st + 0x6d2b79f5 ) | 0;
		let t = Math.imul( st ^ ( st >>> 15 ), 1 | st );
		t = ( t + Math.imul( t ^ ( t >>> 7 ), 61 | t ) ) ^ t;
		return ( ( t ^ ( t >>> 14 ) ) >>> 0 ) / 4294967296;

	};
	rnd.at = ( salt, i, j ) => {

		let h = Math.imul( seed ^ Math.imul( salt, 0x9e3779b9 ), 0x85ebca6b );
		h = Math.imul( h ^ ( i + 0x7f4a7c15 ), 0xc2b2ae35 ); h ^= h >>> 13;
		h = Math.imul( h ^ ( j + 0x165667b1 ), 0x27d4eb2f ); h ^= h >>> 16;
		st = h | 0;
		return rnd;

	};
	return rnd;

}

/** struct-of-arrays records: fields { name: TypedArrayClass }; push( values in the fields' order ), then sortBy */
export function createPacked( fields ) {

	const names = Object.keys( fields );
	let cap = 4096, n = 0;
	const P = { n: 0, start: null, names };
	for ( const k of names ) P[ k ] = new fields[ k ]( cap );
	P.push = ( ...v ) => {

		if ( n === cap ) { cap *= 2; for ( const k of names ) { const a = new fields[ k ]( cap ); a.set( P[ k ] ); P[ k ] = a; } }
		for ( let i = 0; i < names.length; i ++ ) P[ names[ i ] ][ n ] = v[ i ];
		P.n = ++ n;

	};
	// sorted by chunk (chunkOf( x, z ) → 0 … chunks − 1, by the record's own place), the arrays trimmed to n
	P.sortBy = ( chunks, chunkOf ) => {

		const key = new Int32Array( n ), start = new Int32Array( chunks + 1 );
		for ( let i = 0; i < n; i ++ ) start[ ( key[ i ] = chunkOf( P.x[ i ], P.z[ i ] ) ) + 1 ] ++;
		for ( let c = 0; c < chunks; c ++ ) start[ c + 1 ] += start[ c ];
		const at = start.slice( 0, chunks ), order = new Int32Array( n );
		for ( let i = 0; i < n; i ++ ) order[ at[ key[ i ] ] ++ ] = i;
		for ( const k of names ) { const a = new fields[ k ]( n ); for ( let i = 0; i < n; i ++ ) a[ i ] = P[ k ][ order[ i ] ]; P[ k ] = a; }
		P.chunk = new Int32Array( n );
		for ( let c = 0; c < chunks; c ++ ) P.chunk.fill( c, start[ c ], start[ c + 1 ] );
		P.start = start;
		delete P.push;

	};
	return P;

}

const MAXR = 9; // m: the widest collider (a big boulder's circle)

/** a plain list of colliders as an index (the same calls as the streamed one): for tests and small worlds */
export function obstacleIndex( list = [] ) {

	if ( ! Array.isArray( list ) ) return list;
	const B = 16, cells = new Map(), key = ( i, j ) => ( i + 32768 ) * 65536 + j + 32768;
	const put = ( c ) => { const k = key( Math.floor( c[ 0 ] / B ), Math.floor( c[ 1 ] / B ) ); let l = cells.get( k ); if ( ! l ) cells.set( k, l = [] ); l.push( c ); };
	for ( const c of list ) put( c );
	const inRect = ( x0, z0, x1, z1, out = [] ) => {

		for ( let i = Math.floor( x0 / B ); i <= Math.floor( x1 / B ); i ++ ) for ( let j = Math.floor( z0 / B ); j <= Math.floor( z1 / B ); j ++ ) {

			for ( const c of cells.get( key( i, j ) ) ?? [] ) if ( c[ 0 ] >= x0 && c[ 0 ] < x1 && c[ 1 ] >= z0 && c[ 1 ] < z1 ) out.push( c );

		}
		return out;

	};
	return {
		inRect,
		near: ( x, z, r, out = [] ) => { for ( const c of inRect( x - r - MAXR, z - r - MAXR, x + r + MAXR, z + r + MAXR ) ) if ( ! c.off && Math.hypot( c[ 0 ] - x, c[ 1 ] - z ) < r + c[ 2 ] ) out.push( c ); return out; },
		add: ( c ) => { list.push( c ); put( c ); }
	};

}

/**
 * @param {Object} o
 * @param {number} o.chunk — m (the chunks: as forest.js's)
 * @param {number} o.half — the world's half width, m
 * @param {Object} o.plants, o.rocks — packed (sorted by chunk)
 * @param {Function} o.make — ( chunk, cx, cz ) → { plants: [ t ], rocks: [ t ], colliders, nodes: [ node ], byKind: Map }
 *   (the world's: what each record becomes)
 * @param {boolean} [o.keepAll=false] — never drop a chunk (every tree real: forest.js without impostors)
 */
export function createScatter( { chunk, half, make, keepAll = false } ) {

	const C0 = Math.floor( - half / chunk ), CN = Math.floor( half / chunk ) - C0 + 1;
	const chunkOf = ( x, z ) => ( Math.min( CN - 1, Math.max( 0, Math.floor( z / chunk ) - C0 ) ) ) * CN + Math.min( CN - 1, Math.max( 0, Math.floor( x / chunk ) - C0 ) );
	const cache = new Map(); // chunk → its objects (and .used, ms)
	const statics = new Map(); // chunk → colliders added (the camp, lanterns: kept for good)
	let now = 0;
	const stats = { made: 0, dropped: 0, get cached() { return cache.size; } };

	const get = ( c ) => {

		let o = cache.get( c );
		if ( ! o ) {

			const cx = c % CN, cz = ( c - cx ) / CN;
			o = make( c, cx + C0, cz + C0 );
			o.nodeMap = new Map( o.nodes.map( ( n ) => [ n.key, n ] ) );
			for ( const s of statics.get( c ) ?? [] ) o.colliders.push( s );
			cache.set( c, o );
			stats.made ++;

		}
		o.used = now = performance.now();
		return o;

	};
	// the chunks a rectangle (m) touches, each once
	const eachChunk = ( x0, z0, x1, z1, fn ) => {

		const i0 = Math.max( 0, Math.floor( x0 / chunk ) - C0 ), i1 = Math.min( CN - 1, Math.floor( x1 / chunk ) - C0 );
		const j0 = Math.max( 0, Math.floor( z0 / chunk ) - C0 ), j1 = Math.min( CN - 1, Math.floor( z1 / chunk ) - C0 );
		for ( let j = j0; j <= j1; j ++ ) for ( let i = i0; i <= i1; i ++ ) fn( get( j * CN + i ) );

	};
	const inRect = ( x0, z0, x1, z1, out = [] ) => {

		eachChunk( x0, z0, x1, z1, ( o ) => { for ( const c of o.colliders ) if ( c[ 0 ] >= x0 && c[ 0 ] < x1 && c[ 1 ] >= z0 && c[ 1 ] < z1 ) out.push( c ); } );
		return out;

	};
	const obstacles = {
		inRect,
		near: ( x, z, r, out = [] ) => { for ( const c of inRect( x - r - MAXR, z - r - MAXR, x + r + MAXR, z + r + MAXR ) ) if ( ! c.off && Math.hypot( c[ 0 ] - x, c[ 1 ] - z ) < r + c[ 2 ] ) out.push( c ); return out; },
		add: ( c ) => {

			const k = chunkOf( c[ 0 ], c[ 1 ] );
			if ( ! statics.has( k ) ) statics.set( k, [] );
			statics.get( k ).push( c );
			cache.get( k )?.colliders.push( c );

		}
	};
	// a key's chunk: 't' or 'r', the chunk's indices, '.', its place ( 't-12,40.7' )
	const KEY = /^[tr](-?\d+),(-?\d+)\.\d+$/;
	const node = ( key ) => {

		const m = typeof key === 'string' && KEY.exec( key );
		if ( ! m ) return null;
		const i = + m[ 1 ] - C0, j = + m[ 2 ] - C0;
		if ( i < 0 || j < 0 || i >= CN || j >= CN ) return null;
		return get( j * CN + i ).nodeMap.get( key ) ?? null;

	};
	const nodesIn = ( x0, z0, x1, z1, out = [] ) => {

		eachChunk( x0, z0, x1, z1, ( o ) => { for ( const n of o.nodes ) if ( n.x >= x0 && n.x < x1 && n.z >= z0 && n.z < z1 ) out.push( n ); } );
		return out;

	};
	let swept = 0;
	const sweep = ( x, z, keep ) => {

		const t = performance.now();
		if ( keepAll || t - swept < 2000 ) return;
		swept = t;
		const ci = Math.floor( x / chunk ) - C0, cj = Math.floor( z / chunk ) - C0;
		for ( const [ c, o ] of cache ) {

			const i = c % CN, j = ( c - i ) / CN;
			if ( t - o.used > 20000 && Math.max( Math.abs( i - ci ), Math.abs( j - cj ) ) > keep ) { cache.delete( c ); stats.dropped ++; }

		}

	};
	return { C0, CN, chunkOf, chunk: get, obstacles, node, nodesIn, sweep, stats, keyOf: ( kind, c, n ) => `${ kind }${ c % CN + C0 },${ Math.floor( c / CN ) + C0 }.${ n }` };

}
