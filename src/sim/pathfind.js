// Ground pathfinding for creatures (npcs.js): A* over a 1 m grid of the terrain, built lazily.
//
//   const pf = createPathfinder( { heightAt, colliders, sea, maxSlope, clearance } )
//   pf.walkable( x, z )                 can a creature stand here (dry, not too steep, not in a trunk or rock)
//   pf.heightAt( x, z )                 the ground a creature stands on there (a building's foundation, or the terrain)
//   pf.step( x0, z0, x1, z1 )           a move between two neighbouring places allowed (onto a foundation: a low edge
//                                       only, as a step)
//   pf.invalidate( x, z, r )            what's walkable around there worked out again (a tree cut, a piece built)
//   pf.clear( x0, z0, x1, z1 )          a straight walk between the two, every cell on the way walkable
//   pf.find( x0, z0, x1, z1, budget )   [ x0, z0, x1, z1, … ] (corner points, smoothed), or null: no way at all;
//                                       when the goal can't be reached in budget expansions, the way to the nearest
//                                       place to it that was found
//
// Speed: what's walkable is worked out per 16 × 16 m chunk the first time a search touches it (heights, slope, the
// trunks and rocks from a bucket grid) and kept (a few hundred chunks; the oldest dropped). The search runs over flat
// typed arrays in a window around the start (no objects per node), a binary heap, octile distance, no corner cutting,
// a cap on expansions; the corners are then pulled tight (a straight walk wherever one is clear). Callers try clear()
// first: in the open, most chases need no search at all.
//
// Buildings (nav: building.js navAt): a cell on a foundation is ground at the foundation's top (2 in the chunk; 1 is
// the terrain's); walls, doorways' posts and stairs block their cells; a doorway's opening doesn't. Between two cells
// where either is a building's, the step up or down must be at most STEP: a foundation low on the ground is walked
// onto, a high one (on a slope) only where the ground meets it. So the creatures come in through doorways and round
// walls; a base walled all round can't be reached at all (npcs.js: they then attack the walls).

const CHUNK = 16, WIN = 96; // (m: a chunk; the search window's side, around the start)
const SQ2 = Math.SQRT2;
const STEP = 0.8; // m: the most a creature steps up or down onto or off a building's foundation

export function createPathfinder( { heightAt, colliders = [], sea = 0, maxSlope = 0.75, clearance = 0.45, maxChunks = 600, nav = null, cross = null } ) {

	// the trunks and rocks, bucketed (8 m)
	const B = 8, buckets = new Map();
	for ( const c of colliders ) {

		const r = c[ 2 ] + clearance;
		for ( let bx = Math.floor( ( c[ 0 ] - r ) / B ); bx <= Math.floor( ( c[ 0 ] + r ) / B ); bx ++ )
			for ( let bz = Math.floor( ( c[ 1 ] - r ) / B ); bz <= Math.floor( ( c[ 1 ] + r ) / B ); bz ++ ) {

				const k = bx * 73856093 ^ bz * 19349663;
				let l = buckets.get( k );
				if ( ! l ) buckets.set( k, l = [] );
				l.push( c );

			}

	}
	const blockedByThing = ( x, z ) => {

		const l = buckets.get( Math.floor( x / B ) * 73856093 ^ Math.floor( z / B ) * 19349663 );
		if ( l ) for ( const c of l ) { if ( c.off ) continue; const r = c[ 2 ] + clearance; if ( ( c[ 0 ] - x ) ** 2 + ( c[ 1 ] - z ) ** 2 < r * r ) return true; }
		return false;

	};

	// chunks: 1 = walkable, 0 = not, 2 = walkable, on a building (its height in c.h); Map keeps insertion order (the
	// oldest dropped first)
	const chunks = new Map();
	const chunk = ( cx, cz ) => {

		const key = cx * 100003 + cz;
		let c = chunks.get( key );
		if ( c ) return c;
		c = new Uint8Array( CHUNK * CHUNK );
		c.h = null; c.w = null; // (c.w: cells by a wall — a step to or from them checked against it)
		const x0 = cx * CHUNK, z0 = cz * CHUNK;
		// heights on the cell corners (17 × 17), once
		const H = new Float32Array( ( CHUNK + 1 ) ** 2 );
		for ( let j = 0; j <= CHUNK; j ++ ) for ( let i = 0; i <= CHUNK; i ++ ) H[ j * ( CHUNK + 1 ) + i ] = heightAt( x0 + i, z0 + j );
		for ( let j = 0; j < CHUNK; j ++ ) for ( let i = 0; i < CHUNK; i ++ ) {

			const k = j * ( CHUNK + 1 ) + i, h00 = H[ k ], h10 = H[ k + 1 ], h01 = H[ k + CHUNK + 1 ], h11 = H[ k + CHUNK + 2 ];
			const gx = ( h10 + h11 - h00 - h01 ) / 2, gz = ( h01 + h11 - h00 - h10 ) / 2;
			const dry = Math.min( h00, h10, h01, h11 ) > sea + 0.15;
			c[ j * CHUNK + i ] = dry && Math.hypot( gx, gz ) < maxSlope && ! blockedByThing( x0 + i + 0.5, z0 + j + 0.5 ) ? 1 : 0;
			const b = nav?.( x0 + i + 0.5, z0 + j + 0.5, ( h00 + h10 + h01 + h11 ) / 4 );
			if ( b?.wall ) ( c.w ??= new Uint8Array( CHUNK * CHUNK ) )[ j * CHUNK + i ] = 1;
			if ( b && ! b.ground ) {

				c.h ??= new Float32Array( CHUNK * CHUNK ).fill( NaN );
				c[ j * CHUNK + i ] = b.blocked ? 0 : 2;
				c.h[ j * CHUNK + i ] = b.h;

			}

		}

		chunks.set( key, c );
		if ( chunks.size > maxChunks ) chunks.delete( chunks.keys().next().value );
		return c;

	};
	// a cell (integer metres: the cell [i, i+1) × [j, j+1))
	const cell = ( i, j ) => {

		const cx = Math.floor( i / CHUNK ), cz = Math.floor( j / CHUNK );
		return chunk( cx, cz )[ ( j - cz * CHUNK ) * CHUNK + ( i - cx * CHUNK ) ];

	};
	const walkable = ( x, z ) => cell( Math.floor( x ), Math.floor( z ) ) > 0;
	// a cell's ground height: a building's (cells marked 2), else the terrain's at (x, z)
	const cellH = ( i, j ) => {

		const cx = Math.floor( i / CHUNK ), cz = Math.floor( j / CHUNK ), c = chunk( cx, cz );
		return c.h ? c.h[ ( j - cz * CHUNK ) * CHUNK + ( i - cx * CHUNK ) ] : NaN;

	};
	const byWall = ( i, j ) => {

		if ( ! cross ) return false;
		const cx = Math.floor( i / CHUNK ), cz = Math.floor( j / CHUNK ), c = chunk( cx, cz );
		return !! c.w?.[ ( j - cz * CHUNK ) * CHUNK + ( i - cx * CHUNK ) ];

	};
	const navHeight = ( x, z ) => { const i = Math.floor( x ), j = Math.floor( z ); return cell( i, j ) === 2 ? cellH( i, j ) : heightAt( x, z ); };
	// from cell a to its neighbour b: both walkable, and a building's edge only as a step
	const pass = ( ai, aj, bi, bj ) => {

		const va = cell( ai, aj ), vb = cell( bi, bj );
		if ( ! vb || ! va ) return false;
		if ( ( byWall( ai, aj ) || byWall( bi, bj ) ) && cross( ai + 0.5, aj + 0.5, bi + 0.5, bj + 0.5, Math.min( navHeight( ai + 0.5, aj + 0.5 ), navHeight( bi + 0.5, bj + 0.5 ) ) ) ) return false;
		if ( va !== 2 && vb !== 2 ) return true;
		const ha = va === 2 ? cellH( ai, aj ) : heightAt( ai + 0.5, aj + 0.5 ), hb = vb === 2 ? cellH( bi, bj ) : heightAt( bi + 0.5, bj + 0.5 );
		return Math.abs( ha - hb ) <= STEP;

	};
	const step = ( x0, z0, x1, z1 ) => {

		const ai = Math.floor( x0 ), aj = Math.floor( z0 ), bi = Math.floor( x1 ), bj = Math.floor( z1 );
		// (by a wall: the very step, not the cells' middles)
		if ( ( byWall( ai, aj ) || byWall( bi, bj ) ) && cross( x0, z0, x1, z1, Math.min( navHeight( x0, z0 ), navHeight( x1, z1 ) ) ) ) return false;
		if ( ai === bi && aj === bj ) return cell( bi, bj ) > 0;
		return pass( ai, aj, bi, bj ) && ( ai === bi || aj === bj || ( pass( ai, aj, bi, aj ) && pass( ai, aj, ai, bj ) ) );

	};
	const invalidate = ( x, z, r = 4 ) => {

		for ( let cx = Math.floor( ( x - r - 1 ) / CHUNK ); cx <= Math.floor( ( x + r + 1 ) / CHUNK ); cx ++ ) for ( let cz = Math.floor( ( z - r - 1 ) / CHUNK ); cz <= Math.floor( ( z + r + 1 ) / CHUNK ); cz ++ ) chunks.delete( cx * 100003 + cz );

	};

	// a straight walk: the cells the line passes through (a grid walk, Amanatides & Woo), all walkable
	const clear = ( x0, z0, x1, z1 ) => {

		let i = Math.floor( x0 ), j = Math.floor( z0 );
		const ie = Math.floor( x1 ), je = Math.floor( z1 ), dx = x1 - x0, dz = z1 - z0;
		const si = Math.sign( dx ), sj = Math.sign( dz );
		const tdx = si ? Math.abs( 1 / dx ) : Infinity, tdz = sj ? Math.abs( 1 / dz ) : Infinity;
		let tx = si ? ( si > 0 ? i + 1 - x0 : x0 - i ) * tdx : Infinity, tz = sj ? ( sj > 0 ? j + 1 - z0 : z0 - j ) * tdz : Infinity;
		if ( cell( i, j ) === 0 ) return false;
		for ( let n = 0; n < 400; n ++ ) {

			if ( i === ie && j === je ) return true;
			const pi = i, pj = j;
			if ( tx < tz ) { tx += tdx; i += si; } else { tz += tdz; j += sj; }
			if ( ! pass( pi, pj, i, j ) ) return false;

		}
		return false;

	};

	// the search's arrays, reused: the window's cells
	const N = WIN * WIN;
	const g = new Float32Array( N ), from = new Int32Array( N ), stamp = new Uint32Array( N ), closed = new Uint32Array( N );
	const heap = new Int32Array( N ), hf = new Float32Array( N );
	let gen = 0;
	const DI = [ 1, - 1, 0, 0, 1, 1, - 1, - 1 ], DJ = [ 0, 0, 1, - 1, 1, - 1, 1, - 1 ];

	const find = ( x0, z0, x1, z1, budget = 1500 ) => {

		const si = Math.floor( x0 ), sj = Math.floor( z0 );
		let gi = Math.floor( x1 ), gj = Math.floor( z1 );
		const oi = si - WIN / 2, oj = sj - WIN / 2; // (the window's corner)
		// (a goal outside the window: aimed at its edge, the way to it)
		gi = Math.min( Math.max( gi, oi + 1 ), oi + WIN - 2 ); gj = Math.min( Math.max( gj, oj + 1 ), oj + WIN - 2 );
		if ( cell( si, sj ) === 0 ) return null;
		if ( ++ gen === 0xffffffff ) { gen = 1; stamp.fill( 0 ); closed.fill( 0 ); }
		const h = ( i, j ) => { const a = Math.abs( i - gi ), b = Math.abs( j - gj ); return a + b + ( SQ2 - 2 ) * Math.min( a, b ); };
		let n = 0;
		const push = ( k, f ) => {

			let p = n ++;
			while ( p > 0 ) { const q = ( p - 1 ) >> 1; if ( hf[ q ] <= f ) break; heap[ p ] = heap[ q ]; hf[ p ] = hf[ q ]; p = q; }
			heap[ p ] = k; hf[ p ] = f;

		};
		const pop = () => {

			const top = heap[ 0 ], lk = heap[ -- n ], lf = hf[ n ];
			let p = 0;
			for ( ;; ) {

				let c = 2 * p + 1;
				if ( c >= n ) break;
				if ( c + 1 < n && hf[ c + 1 ] < hf[ c ] ) c ++;
				if ( hf[ c ] >= lf ) break;
				heap[ p ] = heap[ c ]; hf[ p ] = hf[ c ]; p = c;

			}
			heap[ p ] = lk; hf[ p ] = lf;
			return top;

		};
		const start = ( sj - oj ) * WIN + ( si - oi ), goal = ( gj - oj ) * WIN + ( gi - oi );
		g[ start ] = 0; from[ start ] = - 1; stamp[ start ] = gen;
		push( start, h( si, sj ) );
		let best = start, bestH = h( si, sj ), found = false;
		while ( n && budget -- > 0 ) {

			const k = pop();
			if ( closed[ k ] === gen ) continue;
			closed[ k ] = gen;
			if ( k === goal ) { found = true; best = k; break; }
			const li = k % WIN, lj = ( k - li ) / WIN, ci = li + oi, cj = lj + oj;
			const hk = h( ci, cj );
			if ( hk < bestH ) { bestH = hk; best = k; }
			for ( let d = 0; d < 8; d ++ ) {

				const ni = li + DI[ d ], nj = lj + DJ[ d ];
				if ( ni < 0 || nj < 0 || ni >= WIN || nj >= WIN ) continue;
				const nk = nj * WIN + ni;
				if ( closed[ nk ] === gen || ! pass( ci, cj, ni + oi, nj + oj ) ) continue;
				// (diagonals: both sides open — no cutting a trunk's corner)
				if ( d >= 4 && ( ! pass( ci, cj, ci + DI[ d ], cj ) || ! pass( ci, cj, ci, cj + DJ[ d ] ) ) ) continue;
				const ng = g[ k ] + ( d >= 4 ? SQ2 : 1 );
				if ( stamp[ nk ] === gen && ng >= g[ nk ] ) continue;
				stamp[ nk ] = gen; g[ nk ] = ng; from[ nk ] = k;
				push( nk, ng + h( ni + oi, nj + oj ) );

			}

		}

		// the cells back from the end, then pulled tight: from each corner, the furthest one a straight walk reaches
		const cells = [];
		for ( let k = best; k !== - 1; k = from[ k ] ) cells.push( k );
		cells.reverse();
		const pts = [ x0, z0 ];
		const cx = ( k ) => ( k % WIN ) + oi + 0.5, cz = ( k ) => Math.floor( k / WIN ) + oj + 0.5;
		let at = 0, px = x0, pz = z0;
		while ( at < cells.length - 1 ) {

			let next = at + 1;
			for ( let t = cells.length - 1; t > at + 1; t -- ) if ( clear( px, pz, cx( cells[ t ] ), cz( cells[ t ] ) ) ) { next = t; break; }
			px = cx( cells[ next ] ); pz = cz( cells[ next ] );
			pts.push( px, pz );
			at = next;

		}
		// (reached: the exact goal, if a straight walk gets there from the last corner)
		if ( found && clear( px, pz, x1, z1 ) ) { if ( pts.length > 2 ) { pts[ pts.length - 2 ] = x1; pts[ pts.length - 1 ] = z1; } else pts.push( x1, z1 ); }
		pts.reached = found;
		return pts;

	};

	return { walkable, clear, find, step, invalidate, heightAt: navHeight, get chunks() { return chunks.size; } };

}
