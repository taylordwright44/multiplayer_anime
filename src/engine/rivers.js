// Rivers and the lakes some of them rise in (terrain-gen.js): traced once from their sources, as water would find its
// way — step by step south, turning toward the lowest ground ahead (threading the valleys between hills), with a
// slow meander of their own. A river starts at the north coast (out of the sea) or at a lake's south shore; it ends
// in the south sea or where it meets another river (a tributary). Where mountains close every way ahead it runs on
// to the mountain's face and into it (a cave's mouth over it: world.js), through, and out of another cave on the far
// side — on from there (or, with no way through found, it's gone).
//
// Water has one level (the sea's), so a river is a channel just under it, in a valley that eases the land down to it
// — wider the higher the land round it. The trace reads the land without rivers (base: its own lakes carved), the
// same on every machine (the seed's noise and random numbers only).
//
//   const R = createRivers( { base, fields, half, noise, seed } )
//   R.carve( x, z, h ) → h with the lakes and rivers cut in        R.flowAt( x, z ) → { x, z, k } (downstream, 0…1)
//   R.rivers: [ { pts: [ x, z, … ], w: [ half widths ], end: 'sea' | 'cave' | 'join', cave, exit: { x, z, dx, dz } | null } ]
//   (each reach of a river between caves is one)    R.caves: [ { x, z, dx, dz (into the mountain), w } ]
//   R.lakes: [ { x, z, r } ]    R.bridgesFor( height ) → [ [ x, z, a, span, mid, y ] ]

import { fbm, mulberry32 } from './lib/noise.js';
import { SEA } from './terrain-gen.js';

const sm = ( a, b, x ) => { const t = Math.min( 1, Math.max( 0, ( x - a ) / ( b - a ) ) ); return t * t * ( 3 - 2 * t ); };

const STEP = 16; // m between a river's points
const LOOK = [ [ 50, 0.4 ], [ 100, 0.35 ], [ 170, 0.25 ] ]; // (m ahead, weight: the ground it heads for)
const TURN = Math.PI / 15; // (12°) between the headings tried
const MOUNTAIN = 120; // m: the ground ahead higher than this every way, in the mountains — a cave
const VALLEY = 320; // m: a valley's widest reach past its river's bank
const MAX_TUNNEL = 2600; // m: the longest way through a mountain looked for (else the cave's a dead end)
const TUNNEL = 10; // m: how far a river runs on into the mountain at a cave (under its mouth's roof: world.js)
const CIRQUE = 28; // m: how far round a cave's slot its cut reaches
const MOUTH_WALL = 3; // the slope of a cave's slot's walls (m up a m)
const RAVINE = 140; // m: over its last this many before a cave, a river's valley narrows to a ravine
const SPAWN_CLEAR = 450; // m: rivers keep this far from the spawn (0, 6) — and their valleys narrow near it
const CELL = 128; // m: the lookup grid's cells

export function createRivers( { base, fields, half, noise, seed } ) {

	const rand = mulberry32( seed * 31 + 7 );

	// ---- lakes some rivers rise in: round basins (a wavering shore) in the low ground of the island's north half
	const lakes = [];
	const nLakes = Math.max( 1, Math.round( half / 1400 ) );
	for ( let tries = 0; tries < 400 && lakes.length < nLakes; tries ++ ) {

		const x = ( rand() * 1.5 - 0.75 ) * half, z = ( rand() * 0.9 - 0.75 ) * half, r = 70 + rand() * 80;
		if ( Math.hypot( x, z ) < 700 || lakes.some( ( l ) => Math.hypot( l.x - x, l.z - z ) < 900 ) ) continue;
		const f = fields( x, z );
		if ( f.seaward > - 900 || f.mtn > 0.15 || f.dry > 0.4 || base( x, z, f ) > 70 ) continue;
		lakes.push( { x, z, r, ph: rand() * 10 } );

	}
	const lakeCarve = ( x, z, h ) => {

		for ( const l of lakes ) {

			const dx = x - l.x, dz = z - l.z, dist = Math.hypot( dx, dz ), reach = l.r * 1.3 + Math.min( VALLEY, 30 + Math.max( 0, h ) * 3.2 );
			if ( dist > reach ) continue;
			const a = Math.atan2( dz, dx ), R = l.r * ( 1 + 0.18 * Math.sin( 3 * a + l.ph ) + 0.1 * Math.sin( 5 * a + 2 * l.ph ) );
			const target = dist < R ? SEA - 5 * ( 1 - ( dist / R ) ** 2 ) - 0.3 : SEA + 0.4 + ( dist - R ) * 0.1;
			h = Math.min( h, h + ( target - h ) * ( dist < R ? 1 : sm( reach, R, dist ) ) );

		}
		return h;

	};
	const land = ( x, z, f = fields( x, z ) ) => lakeCarve( x, z, base( x, z, f ) );

	// ---- the lookup grid: every segment in the cells its valley can reach
	const grid = new Map(), key = ( i, j ) => ( i + 4096 ) * 8192 + j + 4096;
	const segs = []; // [ x0, z0, x1, z1, w0, w1, valley (0: a cave's slot — no valley), river, its index along the river ]
	const addSeg = ( s ) => {

		const id = segs.length;
		segs.push( s );
		const reach = Math.max( s[ 4 ], s[ 5 ] ) + ( s[ 6 ] ? VALLEY : CIRQUE ) + 8;
		const i0 = Math.floor( ( Math.min( s[ 0 ], s[ 2 ] ) - reach ) / CELL ), i1 = Math.floor( ( Math.max( s[ 0 ], s[ 2 ] ) + reach ) / CELL );
		const j0 = Math.floor( ( Math.min( s[ 1 ], s[ 3 ] ) - reach ) / CELL ), j1 = Math.floor( ( Math.max( s[ 1 ], s[ 3 ] ) + reach ) / CELL );
		for ( let j = j0; j <= j1; j ++ ) for ( let i = i0; i <= i1; i ++ ) {

			const k = key( i, j );
			let l = grid.get( k );
			if ( ! l ) grid.set( k, l = [] );
			l.push( id );

		}

	};
	// the nearest segment to ( x, z ): { s, d, t } (t: along it, 0…1), or null
	const nearest = ( x, z ) => {

		const l = grid.get( key( Math.floor( x / CELL ), Math.floor( z / CELL ) ) );
		if ( ! l ) return null;
		let best = null, bd = Infinity, bt = 0;
		for ( const id of l ) {

			const s = segs[ id ], ex = s[ 2 ] - s[ 0 ], ez = s[ 3 ] - s[ 1 ], L2 = ex * ex + ez * ez || 1e-9;
			const t = Math.min( 1, Math.max( 0, ( ( x - s[ 0 ] ) * ex + ( z - s[ 1 ] ) * ez ) / L2 ) );
			const d = Math.hypot( x - s[ 0 ] - ex * t, z - s[ 1 ] - ez * t );
			if ( d < bd ) { bd = d; best = s; bt = t; }

		}
		return best && { s: best, d: bd, t: bt };

	};

	// ---- tracing
	const rivers = [], caves = []; // (caves: each mouth — x, z, the way into the mountain dx, dz, and w: the river's half width)
	const near = ( x, z, r ) => { const n = nearest( x, z ); return n && n.d < r; };
	const widthAt = ( len ) => 3 + Math.min( 7, len / 700 ); // (half: a brook at its source, ~20 m across where it's long)
	// a cave mouth needs a wall round it, higher than its arch: the ground past the end of its slot, into the mountain
	const wallH = ( w ) => SEA + 1.7 * ( w + 6 ) + 10;
	// — and either side of its arch
	const wallAt = ( x, z, dx, dz, w ) => {

		if ( land( x + dx * ( TUNNEL + 12 ), z + dz * ( TUNNEL + 12 ) ) < wallH( w ) || land( x + dx * ( TUNNEL + 34 ), z + dz * ( TUNNEL + 34 ) ) < wallH( w ) ) return false;
		const u = w + 20, top = SEA + ( w + 6 ) * 0.85 + 4;
		return land( x + dx * 6 - dz * u, z + dz * 6 + dx * u ) > top && land( x + dx * 6 + dz * u, z + dz * 6 - dx * u ) > top;

	};
	// through the mountain from a cave at ( x, z ), heading a: the first way out — where the ground has fallen away and
	// stays down — trying headings near a; its mouth as close under the mountain's far face as has a wall round it
	const findExit = ( x, z, a, w ) => {

		let best = null;
		for ( const k of [ 0, 1, - 1, 2, - 2, 3, - 3 ] ) {

			const c = a + k * TURN * 0.75, sx = Math.sin( c ), sz = Math.cos( c );
			if ( Math.abs( c ) > 1.45 ) continue;
			let lastHigh = 0;
			for ( let t = TUNNEL; t < MAX_TUNNEL; t += 8 ) {

				const h = land( x + sx * t, z + sz * t );
				if ( h > wallH( w ) ) { lastHigh = t; continue; }
				if ( h > 60 || t - lastHigh < 90 ) continue;
				for ( let e = lastHigh + TUNNEL + 16; e > TUNNEL + 20; e -= 4 ) {

					const ex = x + sx * e, ez = z + sz * e;
					if ( Math.abs( ex ) > half - 300 || Math.abs( ez ) > half - 300 || Math.hypot( ex, ez - 6 ) < SPAWN_CLEAR ) break;
					if ( ! wallAt( ex, ez, - sx, - sz, w ) ) continue;
					const score = e + 40 * Math.abs( k );
					if ( ! best || score < best.score ) best = { x: ex, z: ez, a: c, t: e, score };
					break;

				}
				break;

			}

		}
		return best;

	};
	const trace = ( x, z, startLen, a, exit ) => {

		const pts = [ x, z ], w = [], river = { pts, w, end: null, cave: null, exit, next: null };
		let len = startLen, calm = 0; // (heading a: 0 south, + toward −x … as atan2( dx, dz ))
		const ph = rand() * 100;
		const ahead = ( px, pz, h ) => { const s = Math.sin( h ), c = Math.cos( h ); let v = 0; for ( const [ d, wt ] of LOOK ) v += Math.max( SEA - 2, land( px + s * d, pz + c * d ) ) * wt; return v; };
		for ( let step = 0; step < ( 3 * half ) / STEP; step ++ ) {

			const f = fields( x, z );
			// the south sea: done
			if ( z > 0 && f.seaward > 120 ) { river.end = 'sea'; break; }
			// the slow meander: a heading it leans to, wandering with its length
			const lean = 1.1 * fbm( noise, len / 650 + ph, 31.7, 2.3, { octaves: 2 } );
			let best = a, bs = Infinity, lowest = Infinity, mtnAhead = 1;
			for ( let k = - 3; k <= 3; k ++ ) {

				const c = a + k * TURN;
				if ( Math.abs( c ) > 1.35 ) continue;
				const h = ahead( x, z, c );
				lowest = Math.min( lowest, h );
				const tx = x + Math.sin( c ) * 80, tz = z + Math.cos( c ) * 80, ft = fields( tx, tz );
				mtnAhead = Math.min( mtnAhead, ft.mtn );
				let score = h + 10 * ( 1 - Math.cos( c ) ) + 1.5 * Math.abs( k ) + 30 * ( c - lean ) ** 2;
				// (not along the coasts, away in the north and the middle; not through the spawn)
				if ( ft.seaward > - 260 && tz < half * 0.35 && step > 12 ) score += 300;
				const sp = Math.min( Math.hypot( tx, tz - 6 ), Math.hypot( x + Math.sin( c ) * 40, z + Math.cos( c ) * 40 - 6 ) );
				if ( sp < SPAWN_CLEAR ) score += 1e4 * ( SPAWN_CLEAR - sp ); // (and if every way's near it: the way furthest from it)
				if ( score < bs ) { bs = score; best = c; }

			}
			// mountains every way ahead (mere hills: it cuts its way through, in a gorge): on, straight, to the mountain's
			// face, and in — a cave; through the mountain, out of another on the far side
			if ( step > 20 && step > calm && ( ( lowest > MOUNTAIN && mtnAhead > 0.3 ) || f.mtn > 0.55 ) ) {

				const sx = Math.sin( a ), sz = Math.cos( a );
				let face = - 1;
				for ( let t = 0; t <= 320 && face < 0; t += STEP ) if ( wallAt( x + sx * t, z + sz * t, sx, sz, widthAt( len + t ) ) ) face = t;
				if ( face < 0 ) { calm = step + 15; } else {

					for ( let t = STEP; t <= face; t += STEP ) pts.push( x + sx * t, z + sz * t );
					x += sx * face; z += sz * face; len += face;
					// (where another river already goes into the mountain near here: into that one)
					const other = rivers.find( ( r ) => r.cave && Math.hypot( r.cave.x - x, r.cave.z - z ) < 350 );
					if ( other ) {

						const p = other.pts, k = Math.max( 0, p.length - 22 ); // (it meets it ~160 m before its cave, in its ravine)
						pts.push( ( x + p[ k ] ) / 2, ( z + p[ k + 1 ] ) / 2, p[ k ], p[ k + 1 ] );
						river.end = 'join'; river.intoCave = other.cave;

					} else {

						river.end = 'cave';
						river.cave = { x, z, dx: sx, dz: sz };
						const out = findExit( x, z, a, widthAt( len ) );
						if ( out ) river.next = { x: out.x, z: out.z, a: out.a, len: len + out.t, exit: { x: out.x, z: out.z, dx: - Math.sin( out.a ), dz: - Math.cos( out.a ) } };

					}
					break;

				}

			}
			a += ( best - a ) * 0.45;
			x += Math.sin( a ) * STEP; z += Math.cos( a ) * STEP; len += STEP;
			if ( Math.abs( x ) > half - 60 || z > half - 60 ) { river.end = 'sea'; break; }
			// another river: it joins it there — and near where one goes into a mountain, it joins that one short of its
			// cave (in its ravine: not at the mouth beside it)
			if ( step > 6 && near( x, z, 18 ) ) { pts.push( x, z ); river.end = 'join'; break; }
			const into = step > 6 && rivers.find( ( r ) => r.cave && Math.hypot( r.cave.x - x, r.cave.z - z ) < 220 );
			if ( into ) {

				const p = into.pts, m = p.length / 2 - 9;
				let bj = - 1, bd = 170;
				for ( let i = 0; i < m; i ++ ) { const d = Math.hypot( p[ 2 * i ] - x, p[ 2 * i + 1 ] - z ); if ( d < bd ) { bd = d; bj = i; } }
				if ( bj >= 0 ) { pts.push( x, z, p[ 2 * bj ], p[ 2 * bj + 1 ] ); river.end = 'join'; river.intoCave = into.cave; break; }

			}
			pts.push( x, z );

		}
		if ( ! river.end ) river.end = 'sea';
		// the smaller bends (every ~150–600 m) over the big ones the ground gave it: each point moved across its way —
		// none at its ends (a source, a cave's mouth, where it joins another river: those stay where they are)
		{

			const n = pts.length / 2, src = pts.slice(), ph2 = rand() * 100;
			for ( let i = 1; i < n - 1; i ++ ) {

				const i0 = Math.max( 0, i - 3 ), i1 = Math.min( n - 1, i + 3 );
				const tx = src[ 2 * i1 ] - src[ 2 * i0 ], tz = src[ 2 * i1 + 1 ] - src[ 2 * i0 + 1 ], tl = Math.hypot( tx, tz ) || 1;
				const L = i * STEP, fade = sm( 0, 120, L ) * sm( 0, 100, ( n - 1 - i ) * STEP );
				const off = ( 36 * fbm( noise, L / 330 + ph2, 4.1, 7.7, { octaves: 2 } ) + 12 * fbm( noise, L / 110 + ph2, 9.3, 1.1, { octaves: 2 } ) ) * fade;
				pts[ 2 * i ] = src[ 2 * i ] - tz / tl * off; pts[ 2 * i + 1 ] = src[ 2 * i + 1 ] + tx / tl * off;

			}

		}
		const n = pts.length / 2;
		for ( let i = 0; i < n; i ++ ) w.push( widthAt( startLen + i * STEP ) );
		return river;

	};
	const keep = ( river ) => {

		const p = river.pts, n = p.length / 2;
		rivers.push( river );
		for ( let i = 0; i + 1 < n; i ++ ) addSeg( [ p[ 2 * i ], p[ 2 * i + 1 ], p[ 2 * i + 2 ], p[ 2 * i + 3 ], river.w[ i ], river.w[ i + 1 ], 1, river, i ] );
		// each mouth's slot: the water on a few metres into the mountain, no valley round it (a steep bowl: the face)
		if ( river.cave ) {

			const c = river.cave, wl = river.w[ n - 1 ];
			addSeg( [ c.x, c.z, c.x + c.dx * TUNNEL, c.z + c.dz * TUNNEL, wl, wl * 0.8, 0, river, n - 1 ] );
			caves.push( { ...c, w: wl, river, at: 'end' } );

		}
		if ( river.exit ) {

			const c = river.exit, wl = river.w[ 0 ];
			addSeg( [ c.x + c.dx * TUNNEL, c.z + c.dz * TUNNEL, c.x, c.z, wl * 0.8, wl, 0, river, - TUNNEL / STEP ] );
			caves.push( { ...c, w: wl, river, at: 'start' } );

		}

	};
	// a river from its source, and on out of each mountain it goes into (up to three)
	const run = ( x, z, len, source ) => {

		let r = trace( x, z, len, 0, null );
		if ( r.pts.length / 2 < 25 ) return;
		r.source = source;
		// (out of the sea: a wide mouth at the coast, narrowing over its first ~600 m to the river's own width)
		if ( source === 'sea' ) for ( let i = 0; i < r.w.length; i ++ ) r.w[ i ] += 10 * ( 1 - sm( 40, 640, i * STEP ) );
		for ( let k = 0; ; k ++ ) {

			if ( k === 3 ) r.next = null;
			keep( r );
			if ( ! r.next ) break;
			r = trace( r.next.x, r.next.z, r.next.len, r.next.a, r.next.exit );

		}

	};
	// out of the north sea: spread across the north coast
	const nCoast = Math.max( 2, Math.round( half / 1100 ) );
	for ( let i = 0; i < nCoast; i ++ ) {

		const x0 = ( ( i + 0.5 ) / nCoast * 1.5 - 0.75 + ( rand() - 0.5 ) * 0.5 / nCoast ) * half;
		// the coast: the first land south from the edge; the river starts a little out in the sea
		let z0 = - half + 40;
		while ( z0 < 0 && land( x0, z0 ) < 0.3 ) z0 += 8;
		if ( z0 >= 0 ) continue;
		run( x0, z0 - 40, 0, 'sea' );

	}
	// out of the lakes, from their south shores
	for ( const l of lakes ) run( l.x, l.z + l.r * 0.9, 1400, l );
	for ( const r of rivers ) r.sOff = rand() * 1000; // (where along its streaks' pattern each river starts)

	// ---- rocks in the water: a scatter round each cave's mouth (the rapids there), and now and then a few along a
	// river, by a bank. Each stands on a mound of the riverbed that comes up just out of the water (the shallows round
	// it foam): { x, z, r }
	const rocks = [], rr = mulberry32( seed * 31 + 55 );
	const rockAt = ( r, i, u, size ) => {

		const p = r.pts, n = p.length / 2, i0 = Math.max( 0, i - 1 ), i1 = Math.min( n - 1, i + 1 );
		const tx = p[ 2 * i1 ] - p[ 2 * i0 ], tz = p[ 2 * i1 + 1 ] - p[ 2 * i0 + 1 ], tl = Math.hypot( tx, tz ) || 1;
		rocks.push( { x: p[ 2 * i ] - tz / tl * u, z: p[ 2 * i + 1 ] + tx / tl * u, r: size } );

	};
	for ( const c of caves ) {

		const r = c.river, n = r.pts.length / 2;
		for ( let k = 1; k <= 5; k ++ ) {

			const i = c.at === 'end' ? n - 1 - k : k;
			if ( i < 0 || i >= n ) break;
			const m = k <= 2 ? 2 : 1 + ( rr() < 0.5 ? 1 : 0 );
			for ( let j = 0; j < m; j ++ ) rockAt( r, i, ( rr() * 2 - 1 ) * r.w[ i ] * 0.8, 0.9 + rr() * 1.3 );

		}

	}
	for ( const r of rivers ) {

		const n = r.pts.length / 2;
		let next = 200 + rr() * 400;
		for ( let i = 1; i < n - 2; i ++ ) {

			const L = i * STEP;
			if ( L < next ) continue;
			if ( ( n - 1 - i ) * STEP < 80 ) break;
			next = L + 300 + rr() * 500;
			const side = rr() < 0.5 ? - 1 : 1, m = 1 + Math.floor( rr() * 3 );
			for ( let j = 0; j < m; j ++ ) rockAt( r, i + ( j & 1 ), side * r.w[ i ] * ( 0.4 + rr() * 0.45 ), 0.6 + rr() * 1.0 );

		}

	}
	const RC = 16, rockGrid = new Map();
	for ( const k of rocks ) {

		const e = k.r * 1.4;
		for ( let j = Math.floor( ( k.z - e ) / RC ); j <= Math.floor( ( k.z + e ) / RC ); j ++ ) for ( let i = Math.floor( ( k.x - e ) / RC ); i <= Math.floor( ( k.x + e ) / RC ); i ++ ) {

			const kk = key( i, j );
			let l = rockGrid.get( kk );
			if ( ! l ) rockGrid.set( kk, l = [] );
			l.push( k );

		}

	}
	const rockUp = ( x, z, h ) => {

		const l = rockGrid.get( key( Math.floor( x / RC ), Math.floor( z / RC ) ) );
		if ( l ) for ( const k of l ) { const d = Math.hypot( x - k.x, z - k.z ); if ( d < k.r * 1.4 ) h = Math.max( h, SEA + 0.4 - 1.6 * ( d / k.r ) ** 2 ); }
		return h;

	};

	// ---- bridges: now and then along each river (every ~1–2 km), straight across it where it's narrowest nearby and
	// the banks either side are ground to walk on, of about one height — [ x, z, a (its way: cos a, sin a), span, mid
	// (m along it from ( x, z ) to the middle), y (the lower bank) ] each, as world.js builds them. Wants the finished
	// height (the rivers carved), so made when first asked for
	const bridgesFor = ( height ) => {

		const br = mulberry32( seed * 31 + 99 ), out = [];
		for ( const r of rivers ) {

			const p = r.pts, n = p.length / 2;
			let next = 250 + br() * 600;
			for ( let i = 1; i < n - 1; i ++ ) {

				const L = i * STEP;
				if ( L < next ) continue;
				if ( ( n - 1 - i ) * STEP < 150 ) break;
				let best = null;
				for ( let j = Math.max( 1, i - 6 ); j <= Math.min( n - 2, i + 6 ); j ++ ) {

					const x = p[ 2 * j ], z = p[ 2 * j + 1 ], tx = p[ 2 * j + 2 ] - p[ 2 * j - 2 ], tz = p[ 2 * j + 3 ] - p[ 2 * j - 1 ], tl = Math.hypot( tx, tz ) || 1;
					const dx = - tz / tl, dz = tx / tl;
					if ( height( x, z ) > SEA - 0.4 || out.some( ( b ) => Math.hypot( b[ 0 ] - x, b[ 1 ] - z ) < 600 ) || rocks.some( ( k ) => Math.hypot( k.x - x, k.z - z ) < 30 ) ) continue;
					const bank = ( sg ) => { for ( let t = 0.5; t < 40; t += 0.5 ) { const h = height( x + dx * t * sg, z + dz * t * sg ); if ( h > SEA + 0.35 ) return [ t, h ]; } return null; };
					const b1 = bank( 1 ), b2 = bank( - 1 );
					if ( ! b1 || ! b2 ) continue;
					const span = b1[ 0 ] + b2[ 0 ];
					if ( span < 6 || span > 40 || Math.abs( b1[ 1 ] - b2[ 1 ] ) > 3 ) continue;
					if ( height( x + dx * ( b1[ 0 ] + 10 ), z + dz * ( b1[ 0 ] + 10 ) ) < SEA + 0.5 || height( x - dx * ( b2[ 0 ] + 10 ), z - dz * ( b2[ 0 ] + 10 ) ) < SEA + 0.5 ) continue;
					if ( ! best || span < best[ 3 ] ) best = [ x, z, Math.atan2( dz, dx ), span, ( b1[ 0 ] - b2[ 0 ] ) / 2, Math.min( b1[ 1 ], b2[ 1 ] ) ];

				}
				if ( best ) { out.push( best ); next = L + 1000 + br() * 1000; } else next = L + 160;

			}

		}
		return out;

	};

	// ---- the carve
	const carve = ( x, z, h ) => rockUp( x, z, carveRiver( x, z, h ) );
	const carveRiver = ( x, z, h ) => {

		h = lakeCarve( x, z, h );
		const nr = nearest( x, z );
		if ( ! nr ) return h;
		const { s, d, t } = nr, w = s[ 4 ] + ( s[ 5 ] - s[ 4 ] ) * t;
		const bed = d < w ? SEA - ( 1.2 + 0.08 * w ) * ( 1 - ( d / w ) ** 2 ) - 0.15 : SEA + 0.4 + ( d - w ) * 0.1;
		// a cave's slot: cut straight down into the rock, its walls (and the one at its end, past the dark) steep
		if ( ! s[ 6 ] ) return Math.min( h, d < w ? bed : SEA + 0.4 + ( d - w ) * MOUTH_WALL );
		// (m along to the nearest cave mouth: the valley narrows to a ravine there)
		const r = s[ 7 ], L = ( s[ 8 ] + t ) * STEP, ic = r.intoCave;
		const toCave = Math.min( r.cave ? ( r.pts.length / 2 - 1 ) * STEP - L : Infinity, r.exit ? L : Infinity, ic ? Math.hypot( x - ic.x, z - ic.z ) : Infinity );
		const valley = Math.min( VALLEY, 30 + Math.max( 0, h ) * 3.2 ) * ( 0.12 + 0.88 * sm( 0, RAVINE, toCave ) ) * ( 0.25 + 0.75 * sm( 120, SPAWN_CLEAR, Math.hypot( x, z - 6 ) ) );
		if ( d > w + valley ) return h;
		const k = d < w ? 1 : sm( w + valley, w, d );
		return Math.min( h, h + ( bed - h ) * k );

	};
	// which way a river flows at ( x, z ): its segment's way, and how much (1 in its channel, 0 past its banks)
	const flowAt = ( x, z ) => {

		const nr = nearest( x, z );
		if ( ! nr ) return { x: 0, z: 0, k: 0 };
		const { s, d, t } = nr, w = s[ 4 ] + ( s[ 5 ] - s[ 4 ] ) * t, l = Math.hypot( s[ 2 ] - s[ 0 ], s[ 3 ] - s[ 1 ] ) || 1;
		return { x: ( s[ 2 ] - s[ 0 ] ) / l, z: ( s[ 3 ] - s[ 1 ] ) / l, k: 1 - sm( w - 1, w + 3, d ) };

	};

	// the flow maps, n × n over the land ( −half … half; texel ( i, j ) at x = −half + ( i + 0.5 ) · cell, z likewise):
	// dir, RGBA8 — r, g: the way the water goes, its length how much ( · 0.5 + 0.5: 1 in a channel; out in the sea
	// round a river's mouth, the fan of water drawn into it or spreading out of it), b: in a channel (1, fading out ~10 m
	// past its banks, so the map's coarse texels still cover the water), a: rapids (round the rocks and caves' mouths);
	// along, RG32F — m along the river (its streaks' pattern drifts along it) and m across it (signed)
	const flowMap = ( n ) => {

		const dir = new Uint8Array( n * n * 4 ).fill( 128 ), along = new Float32Array( n * n * 2 ), best = new Float32Array( n * n ).fill( Infinity ), cell = 2 * half / n;
		for ( let k = 0; k < n * n; k ++ ) { dir[ 4 * k + 2 ] = 0; dir[ 4 * k + 3 ] = 0; }
		const box = ( x0, z0, x1, z1, e, f ) => {

			const i0 = Math.max( 0, Math.floor( ( Math.min( x0, x1 ) - e + half ) / cell ) ), i1 = Math.min( n - 1, Math.floor( ( Math.max( x0, x1 ) + e + half ) / cell ) );
			const j0 = Math.max( 0, Math.floor( ( Math.min( z0, z1 ) - e + half ) / cell ) ), j1 = Math.min( n - 1, Math.floor( ( Math.max( z0, z1 ) + e + half ) / cell ) );
			for ( let j = j0; j <= j1; j ++ ) for ( let i = i0; i <= i1; i ++ ) f( - half + ( i + 0.5 ) * cell, - half + ( j + 0.5 ) * cell, j * n + i );

		};
		// how open the water is round each river point (in a lake or the sea: water either side, well past its banks) —
		// there it's no channel any more: its streaks, banks and rapids fade out, a gentle current spreading into the
		// open water
		const openAt = ( x, z, w ) => {

			let wet = 0;
			for ( let k = 0; k < 8; k ++ ) { const a = k / 8 * Math.PI * 2; if ( land( x + Math.cos( a ) * ( w + 24 ), z + Math.sin( a ) * ( w + 24 ) ) < SEA - 0.3 ) wet ++; }
			return sm( 3, 6, wet );

		};
		for ( const r of rivers ) r.open = r.w.map( ( w, i ) => openAt( r.pts[ 2 * i ], r.pts[ 2 * i + 1 ], w ) );
		// the channels
		for ( const s of segs ) {

			const ex = s[ 2 ] - s[ 0 ], ez = s[ 3 ] - s[ 1 ], L = Math.hypot( ex, ez ) || 1e-9, reach = Math.max( s[ 4 ], s[ 5 ] ) + 12, r = s[ 7 ];
			box( s[ 0 ], s[ 1 ], s[ 2 ], s[ 3 ], reach, ( x, z, k ) => {

				const t = Math.min( 1, Math.max( 0, ( ( x - s[ 0 ] ) * ex + ( z - s[ 1 ] ) * ez ) / ( L * L ) ) );
				const d = Math.hypot( x - s[ 0 ] - ex * t, z - s[ 1 ] - ez * t );
				if ( d >= reach || d >= best[ k ] ) return;
				best[ k ] = d;
				const w = s[ 4 ] + ( s[ 5 ] - s[ 4 ] ) * t, Lm = s[ 8 ] * STEP + t * L;
				// (rapids: in a cave's slot, and over the ~100 m outside its mouth)
				const toCave = s[ 6 ] ? Math.min( r.cave ? ( r.pts.length / 2 - 1 ) * STEP - Lm : Infinity, r.exit ? Lm : Infinity ) : 0;
				const i0 = Math.max( 0, Math.min( r.open.length - 1, Math.floor( s[ 8 ] ) ) ), i1 = Math.min( r.open.length - 1, i0 + 1 );
				const ch = 1 - ( s[ 6 ] ? r.open[ i0 ] + ( r.open[ i1 ] - r.open[ i0 ] ) * t : 0 ), f = 0.35 + 0.65 * ch;
				dir[ 4 * k ] = Math.round( ( ex / L * f * 0.5 + 0.5 ) * 255 ); dir[ 4 * k + 1 ] = Math.round( ( ez / L * f * 0.5 + 0.5 ) * 255 );
				dir[ 4 * k + 2 ] = Math.round( ( 1 - sm( w + 2, w + 12, d ) ) * ch * 255 );
				dir[ 4 * k + 3 ] = Math.round( ( 1 - sm( 10, 110, toCave ) ) * ch * 255 );
				along[ 2 * k ] = Lm + r.sOff; along[ 2 * k + 1 ] = ( ex * ( z - s[ 1 ] ) - ez * ( x - s[ 0 ] ) ) / L;

			} );

		}
		// the rocks' white water
		for ( const q of rocks ) box( q.x, q.z, q.x, q.z, q.r + 9, ( x, z, k ) => {

			const a = Math.round( ( 1 - sm( q.r * 0.8, q.r + 9, Math.hypot( x - q.x, z - q.z ) ) ) * 255 );
			if ( a > dir[ 4 * k + 3 ] ) dir[ 4 * k + 3 ] = a;

		} );
		// the fans: the sea (or a lake) drawn into a river's source, a river's water spreading out into the sea at its end
		const fanBest = new Float32Array( n * n );
		const fan = ( px, pz, vx, vz, R, out ) => box( px, pz, px, pz, R, ( x, z, k ) => {

			const ox = x - px, oz = z - pz, d = Math.hypot( ox, oz ), f = ( 1 - d / R ) ** 1.3;
			if ( d >= R || best[ k ] < Infinity || f <= fanBest[ k ] ) return;
			fanBest[ k ] = f;
			let ux = ( out ? ox : - ox ) / ( d || 1 ) + vx * 0.7, uz = ( out ? oz : - oz ) / ( d || 1 ) + vz * 0.7;
			const ul = Math.hypot( ux, uz ) || 1;
			ux = ux / ul * f; uz = uz / ul * f;
			dir[ 4 * k ] = Math.round( ( ux * 0.5 + 0.5 ) * 255 ); dir[ 4 * k + 1 ] = Math.round( ( uz * 0.5 + 0.5 ) * 255 );

		} );
		for ( const r of rivers ) {

			const p = r.pts, m = p.length / 2;
			if ( m < 3 ) continue;
			const way = ( a, b ) => { const vx = p[ 2 * b ] - p[ 2 * a ], vz = p[ 2 * b + 1 ] - p[ 2 * a + 1 ], l = Math.hypot( vx, vz ) || 1; return [ vx / l, vz / l ]; };
			if ( r.source === 'sea' ) fan( p[ 0 ], p[ 1 ], ...way( 0, 2 ), 240, false );
			else if ( r.source ) fan( p[ 0 ], p[ 1 ], ...way( 0, 2 ), r.source.r * 1.4, false );
			if ( r.end === 'sea' ) fan( p[ 2 * m - 2 ], p[ 2 * m - 1 ], ...way( m - 3, m - 1 ), 260, true );

		}
		return { dir, along };

	};

	return { land, carve, flowAt, flowMap, bridgesFor, rivers, lakes, caves, rocks };

}
