// Creatures (slimes, for now), part of the shared simulation (sim.js): the authority runs them — spawning near the
// players, wandering, chasing, attacking, being hurt and dying — and sends them in every snapshot; the others draw
// them between snapshots (view) and send what their blows do to them (sim.act 'hurt').
//
//   const npcs = createNpcs( { heightAt, pathfinder, kindAt, isNight, spawn } )   (sim.npcs = npcs)
//   npcs.step( dt, players )        (the authority, each tick) players: Map id → { x, y, z, down, fly }
//   npcs.pack() / npcs.apply( list, tick, takeover )   in / out of snapshots
//   npcs.hurt( act, from )          a blow (the authority): { id, dmg, dir: [ x, z ], kb }
//   npcs.view( tick )               what to draw: [ { id, kind, size, x, y, z, yaw, hp, max, st, ph } ] (between
//                                   samples on a replica; as stepped on the authority)
//   npcs.events                     what happened: [ { n, to, dmg, x, z, kind } ] (hits on players) and [ { n, kill: 1,
//                                   by: [ ids ], hp, x, z, kind } ] (a creature defeated: its experience); (hits: game.js applies
//                                   the ones to me, once each, by n)
//
// A slime hops: a hop is a short arc (ph 0 → 1), then a rest on the ground. It sits about, now and then hopping
// somewhere near; a player who comes within AGGRO (alive, on the ground) is chased — along a path (pathfind.js) when
// a straight hop isn't clear — until they're out of reach (LEASH). Close enough, it crouches (windup) and leaps at
// them (lunge): touching them on the way is a hit. Hurt, it's knocked back and turns on whoever hit it.
//
// Buildings (pathfind.js): slimes hop onto low foundations and in through doorways, and go round walls. One that
// can't reach its player at all (a base walled all round, the player inside) goes for the nearest piece in its
// way instead (pieces.near): it leaps at it, and its blow damages the piece (pieces.hurt — worldstate.js; a piece
// broken brings down what it held). None spawn near a building (pieces.base).

export const SLIME_KINDS = [
	//  name       hp  dmg  speed (m/s on a chasing hop)
	{ name: 'meadow', hp: 30, dmg: 8, speed: 4.2 },
	{ name: 'forest', hp: 36, dmg: 9, speed: 4.0 },
	{ name: 'desert', hp: 28, dmg: 10, speed: 4.8 },
	{ name: 'rock', hp: 50, dmg: 12, speed: 3.4 },
	{ name: 'snow', hp: 40, dmg: 11, speed: 3.8 }
];
export const ST = { IDLE: 0, CHASE: 1, WINDUP: 2, LUNGE: 3, HURT: 4, DEAD: 5 };
export const SLIME_R = 0.6; // (m: a size-1 slime's radius)

const AGGRO = 9, LEASH = 22, ATTACK = 1.8; // (m: notices a player; gives up; leaps from)
const WINDUP = 0.45, LUNGE = 0.42, LUNGE_D = 2.8, COOLDOWN = 1.3, HURT = 0.4, DEAD = 0.8; // (s, m)
const SPAWN_EVERY = 1.5, NEAR = 70, CAP_DAY = 4, CAP_NIGHT = 7, CAP_ALL = 20, SPAWN_MIN = 30, SPAWN_MAX = 55, DESPAWN = 95;
// the camp (the world's spawn, where the dead come back): none spawn within SAFE m of it, none go within KEEP m (a
// chase ends at its edge: a player in there is out of reach)
const SAFE = 45, KEEP = 22;
const SEARCHES = 3; // (path searches a tick, at most: the rest wait a tick)
const EVENT_KEEP = 2.5; // (s: a hit stays in snapshots this long — everyone gets it once)

export function createNpcs( { heightAt: terrainAt, pathfinder: pf, kindAt = () => 0, isNight = () => false, spawn = { x: 0, z: 0 }, rand = Math.random, pieces = null } ) {

	// (the ground they stand on: a building's foundation, or the terrain)
	const heightAt = pf.heightAt ?? terrainAt;

	const list = new Map(); // id → a slime (the authority's, stepped; a replica's: { …latest, samples })
	let nextId = 1, seq = 0, time = 0, spawnT = 0, searches = 0;
	const npcs = { enabled: true, events: [], list };

	// ---------------------------------------------------------------- the authority
	const make = ( kind, x, z, size = 0.8 + rand() * 0.5 ) => {

		const K = SLIME_KINDS[ kind ], max = Math.round( K.hp * ( 0.6 + 0.4 * size ) );
		const s = { id: nextId ++, kind, size, x, z, y: heightAt( x, z ), vx: 0, vz: 0, yaw: rand() * Math.PI * 2, hp: max, max,
			st: ST.IDLE, t: 0, ph: - 1, hopD: 0, hopH: 0, rest: rand() * 2, target: null, path: null, pathI: 0, pathGoal: null, pathAt: - 9,
			cd: 0, hitDone: false, lx: 0, lz: 0 };
		list.set( s.id, s );
		return s;

	};
	npcs.spawnAt = ( x, z, kind = kindAt( x, z ) ) => ( ok( x, z ) ? make( kind, x, z ).id : null );

	const alive = ( p ) => p && ! p.down && ! inCamp( p.x, p.z, KEEP + 1 );
	const near = ( s, p, r ) => ( s.x - p.x ) ** 2 + ( s.z - p.z ) ** 2 < r * r;
	const inCamp = ( x, z, r = KEEP ) => ( x - spawn.x ) ** 2 + ( z - spawn.z ) ** 2 < r * r;
	const ok = ( x, z ) => ! inCamp( x, z ) && pf.walkable( x, z ); // (where one may be)
	const okStep = ( s, x, z ) => ok( x, z ) && ( ! pf.step || pf.step( s.x, s.z, x, z ) ); // (and get to from where it is)

	const hop = ( s, dx, dz, speed, D, H ) => {

		const l = Math.hypot( dx, dz );
		s.ph = 0; s.hopD = D; s.hopH = H;
		if ( l > 1e-3 ) { s.vx = dx / l * speed; s.vz = dz / l * speed; s.yaw = Math.atan2( dx, dz ); } else { s.vx = s.vz = 0; }

	};

	// the way to (tx, tz): straight if clear, else a path (searched again when the goal has moved or it's old)
	const steer = ( s, tx, tz ) => {

		if ( pf.clear( s.x, s.z, tx, tz ) ) { s.path = null; return [ tx, tz ]; }
		const stale = ! s.path || time - s.pathAt > 1.2 || Math.hypot( s.pathGoal[ 0 ] - tx, s.pathGoal[ 1 ] - tz ) > 1.5;
		if ( stale && searches < SEARCHES ) {

			searches ++;
			const p = pf.find( s.x, s.z, tx, tz, 1500 );
			s.path = p && p.length >= 4 ? p : null; s.pathI = 2; s.pathAt = time; s.pathGoal = [ tx, tz ];

		}
		if ( ! s.path ) return null;
		// (the next corner not yet reached; one in sight beyond it skips it)
		while ( s.pathI < s.path.length - 2 && ( Math.hypot( s.path[ s.pathI ] - s.x, s.path[ s.pathI + 1 ] - s.z ) < 0.6 || pf.clear( s.x, s.z, s.path[ s.pathI + 2 ], s.path[ s.pathI + 3 ] ) ) ) s.pathI += 2;
		return [ s.path[ s.pathI ], s.path[ s.pathI + 1 ] ];

	};

	const hitEvent = ( s, to, dmg ) => { npcs.events.push( { n: ++ seq, at: time, to, dmg, x: + s.x.toFixed( 2 ), z: + s.z.toFixed( 2 ), kind: s.kind } ); };

	npcs.step = ( dt, players ) => {

		time += dt;
		searches = 0;
		if ( npcs.events.length && npcs.events[ 0 ].at < time - EVENT_KEEP ) npcs.events = npcs.events.filter( ( e ) => e.at >= time - EVENT_KEEP );
		if ( ! npcs.enabled ) { if ( list.size ) list.clear(); return; }

		// spawning: around a player now and then, out of sight range, up to a cap near each (more at night)
		if ( ( spawnT -= dt ) <= 0 ) {

			spawnT = SPAWN_EVERY;
			const ps = [ ...players.values() ].filter( alive );
			const p = ps[ Math.floor( rand() * ps.length ) ];
			if ( p && list.size < CAP_ALL ) {

				let n = 0;
				for ( const s of list.values() ) if ( near( s, p, NEAR ) ) n ++;
				if ( n < ( isNight() ? CAP_NIGHT : CAP_DAY ) ) {

					const a = rand() * Math.PI * 2, r = SPAWN_MIN + rand() * ( SPAWN_MAX - SPAWN_MIN ), x = p.x + Math.sin( a ) * r, z = p.z + Math.cos( a ) * r;
					const away = ps.every( ( o ) => ! near( { x, z }, o, SPAWN_MIN - 2 ) ) && ! inCamp( x, z, SAFE ) && ! pieces?.base( x, z );
					if ( away && ok( x, z ) ) make( kindAt( x, z ), x, z );

				}

			}

		}

		for ( const s of list.values() ) {

			s.t += dt;
			s.cd = Math.max( 0, s.cd - dt );
			if ( s.st === ST.DEAD ) { if ( s.t > DEAD ) list.delete( s.id ); continue; }
			// (far from everyone: gone)
			let nearest = Infinity;
			for ( const p of players.values() ) nearest = Math.min( nearest, Math.hypot( s.x - p.x, s.z - p.z ) );
			if ( nearest > DESPAWN ) { list.delete( s.id ); continue; }

			// the target: kept while alive and within the leash; else the nearest player within AGGRO
			let T = s.target != null ? players.get( s.target ) : null;
			if ( ! alive( T ) || T.fly || ! near( s, T, LEASH ) ) { T = null; s.target = null; }
			if ( ! T && s.st !== ST.HURT ) {

				let bd = AGGRO;
				for ( const [ id, p ] of players ) {

					if ( ! alive( p ) || p.fly || Math.abs( p.y - s.y ) > 4 ) continue;
					const d = Math.hypot( p.x - s.x, p.z - s.z );
					if ( d < bd ) { bd = d; T = p; s.target = id; }

				}

			}
			if ( ! T && ( s.st === ST.CHASE ) ) { s.st = ST.IDLE; s.rest = 0.5 + rand() * 1.5; }
			if ( T && s.st === ST.IDLE ) s.st = ST.CHASE;

			const K = SLIME_KINDS[ s.kind ], dist = T ? Math.hypot( T.x - s.x, T.z - s.z ) : Infinity;
			switch ( s.st ) {

				case ST.WINDUP: // crouched, facing them (or the piece in its way)
					if ( s.raid ) s.yaw = Math.atan2( s.raid.x - s.x, s.raid.z - s.z ); else if ( T ) s.yaw = Math.atan2( T.x - s.x, T.z - s.z );
					if ( s.t >= WINDUP ) {

						s.st = ST.LUNGE; s.t = 0; s.hitDone = false;
						const aim = s.raid ?? T;
						const tx = aim ? aim.x : s.x + Math.sin( s.yaw ), tz = aim ? aim.z : s.z + Math.cos( s.yaw );
						const d = Math.min( LUNGE_D, Math.max( 0.8, Math.hypot( tx - s.x, tz - s.z ) + 0.6 ) );
						hop( s, tx - s.x, tz - s.z, d / LUNGE, LUNGE, 0.75 );

					}
					break;

				case ST.LUNGE: // in the air at them: a touch is a hit (once); at a piece: its blow lands as it comes down
					if ( s.raid ) {

						if ( s.ph < 0 ) { pieces?.hurt( s.raid.id, Math.round( K.dmg * ( 0.7 + 0.3 * s.size ) ) ); s.raid = null; s.st = T ? ST.CHASE : ST.IDLE; s.t = 0; s.cd = COOLDOWN; s.rest = 0.5; }
						break;

					}
					// (a touch: not through a wall)
					if ( ! s.hitDone ) for ( const [ id, p ] of players ) {

						if ( ! alive( p ) || p.fly ) continue;
						const r = SLIME_R * s.size + 0.35, dy = s.y - p.y;
						if ( Math.hypot( p.x - s.x, p.z - s.z ) < r && dy > - 0.6 && dy < 1.7 && ( ! pf.step || pf.step( s.x, s.z, p.x, p.z ) ) ) { s.hitDone = true; hitEvent( s, id, Math.round( K.dmg * ( 0.7 + 0.3 * s.size ) ) ); break; }

					}
					if ( s.ph < 0 ) { s.st = T ? ST.CHASE : ST.IDLE; s.t = 0; s.cd = COOLDOWN; s.rest = 0.35; }
					break;

				case ST.HURT:
					if ( s.t >= HURT && s.ph < 0 ) { s.st = T ? ST.CHASE : ST.IDLE; s.t = 0; s.rest = 0.2; }
					break;

				case ST.CHASE:
					if ( s.ph >= 0 || ( s.rest -= dt ) > 0 ) break;
					if ( dist < ATTACK + 0.3 * s.size && s.cd <= 0 && pf.clear( s.x, s.z, T.x, T.z ) ) { s.st = ST.WINDUP; s.t = 0; s.yaw = Math.atan2( T.x - s.x, T.z - s.z ); break; }
					{

						const w = steer( s, T.x, T.z );
						// (no way to them, or only to as near as it gets: a piece in the way, close by, is attacked)
						// (or its hops keep stopping short against one: stuck at a corner, on a slope by a foundation)
						if ( pieces && s.cd <= 0 && ( ! w || ( s.cut ?? 0 ) >= 3 || ( s.path && ! s.path.reached && Math.hypot( s.path.at( - 2 ) - s.x, s.path.at( - 1 ) - s.z ) < 1.2 ) ) ) {

							const p = pieces.near( s.x, s.z, 2.4 );
							if ( p ) { s.raid = p; s.cut = 0; s.st = ST.WINDUP; s.t = 0; s.yaw = Math.atan2( p.x - s.x, p.z - s.z ); break; }
							if ( ( s.cut ?? 0 ) >= 3 ) { s.cut = 0; s.path = null; } // (nothing to break: look for another way)

						}
						if ( ! w ) { s.rest = 0.4; break; } // (no way: waits, and looks again)
						const sp = K.speed / ( 0.6 + 0.4 * s.size );
						// (a hop that doesn't overshoot them)
						const D = 0.5, reach = Math.min( sp * D, Math.max( 0.3, Math.hypot( w[ 0 ] - s.x, w[ 1 ] - s.z ) ), Math.max( 0.3, dist - SLIME_R * s.size - 0.5 ) );
						hop( s, w[ 0 ] - s.x, w[ 1 ] - s.z, reach / D, D, 0.45 );
						s.rest = 0.12;

					}
					break;

				default: // idle: now and then a hop or two somewhere near
					if ( s.ph >= 0 || ( s.rest -= dt ) > 0 ) break;
					{

						const a = rand() * Math.PI * 2, d = 1 + rand() * 1.5, tx = s.x + Math.sin( a ) * d, tz = s.z + Math.cos( a ) * d;
						if ( pf.clear( s.x, s.z, tx, tz ) && ! inCamp( tx, tz ) ) hop( s, tx - s.x, tz - s.z, d / 0.6, 0.6, 0.35 );
						s.rest = 1 + rand() * 3;

					}

			}

			// the hop: along, on an arc over the ground; stopped short of anything it can't stand on
			if ( s.ph >= 0 ) {

				const nx = s.x + s.vx * dt, nz = s.z + s.vz * dt;
				if ( okStep( s, nx, nz ) ) { s.x = nx; s.z = nz; } else { if ( s.vx || s.vz ) { s.cut = ( s.cut ?? 0 ) + 1; s.hopCut = true; } s.vx = s.vz = 0; } // (cut: hops stopped short, in a row)
				s.ph = Math.min( 1, s.ph + dt / s.hopD );
				s.y = heightAt( s.x, s.z ) + 4 * s.hopH * s.ph * ( 1 - s.ph );
				if ( s.ph >= 1 ) { s.ph = - 1; s.vx = s.vz = 0; if ( ! s.hopCut ) s.cut = 0; s.hopCut = false; }

			} else s.y = heightAt( s.x, s.z );

		}

		// (out of the players: a slime that lands in one is eased out — players aren't in the pathfinding's world)
		for ( const s of list.values() ) for ( const p of players.values() ) {

			if ( s.st === ST.DEAD || p.fly || Math.abs( p.y - s.y ) > 1.6 ) continue;
			const dx = s.x - p.x, dz = s.z - p.z, d = Math.hypot( dx, dz ), r = SLIME_R * s.size + 0.3;
			if ( d >= r ) continue;
			const ux = d > 1e-3 ? dx / d : Math.sin( s.yaw + Math.PI ), uz = d > 1e-3 ? dz / d : Math.cos( s.yaw + Math.PI ), k = Math.min( r - d, 6 * dt );
			if ( okStep( s, s.x + ux * k, s.z + uz * k ) ) { s.x += ux * k; s.z += uz * k; }

		}
		// (apart from each other: overlapping slimes eased apart)
		const L = [ ...list.values() ];
		for ( let i = 0; i < L.length; i ++ ) for ( let j = i + 1; j < L.length; j ++ ) {

			const a = L[ i ], b = L[ j ], dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot( dx, dz ), r = SLIME_R * ( a.size + b.size );
			if ( d >= r || d < 1e-4 ) continue;
			const k = ( r - d ) / d * 0.25;
			if ( okStep( a, a.x - dx * k, a.z - dz * k ) ) { a.x -= dx * k; a.z -= dz * k; }
			if ( okStep( b, b.x + dx * k, b.z + dz * k ) ) { b.x += dx * k; b.z += dz * k; }

		}

	};

	// a blow (the authority): hurt, knocked back, after whoever did it; out of hit points: dead (drawn a moment more)
	npcs.hurt = ( act, from ) => {

		const s = list.get( act.id );
		if ( ! s || s.st === ST.DEAD || ! Number.isFinite( act.dmg ) ) return;
		s.hp = Math.max( 0, s.hp - Math.min( 120, Math.max( 0, act.dmg ) ) );
		const dir = Array.isArray( act.dir ) && act.dir.every( Number.isFinite ) ? act.dir : [ 0, 0 ];
		const kb = Math.min( 12, Math.max( 0, act.kb ?? 4 ) );
		s.raid = null;
		if ( typeof from === 'string' ) ( s.by ??= new Set() ).add( from );
		if ( s.hp <= 0 ) {

			s.st = ST.DEAD; s.t = 0; s.ph = - 1;
			// (its defeat: everyone who hurt it shares the experience — game.js, progress.js)
			npcs.events.push( { n: ++ seq, at: time, kill: 1, by: [ ...( s.by ?? [] ) ], hp: s.max, x: + s.x.toFixed( 2 ), z: + s.z.toFixed( 2 ), kind: s.kind } );
			return;

		}
		s.st = ST.HURT; s.t = 0; s.target = from;
		hop( s, dir[ 0 ], dir[ 1 ], kb, 0.35, 0.35 + kb * 0.04 );
		s.yaw = Math.atan2( - dir[ 0 ], - dir[ 1 ] ); // (facing who hit it)

	};

	// ---------------------------------------------------------------- snapshots
	const r2 = ( v ) => Math.round( v * 100 ) / 100;
	npcs.pack = () => ( {
		on: npcs.enabled ? 1 : 0, next: nextId, seq,
		l: [ ...list.values() ].map( ( s ) => [ s.id, s.kind, r2( s.size ), r2( s.x ), r2( s.y ), r2( s.z ), r2( s.yaw ), s.hp, s.max, s.st, r2( s.ph ) ] ),
		...( npcs.events.length ? { ev: npcs.events } : {} )
	} );

	npcs.apply = ( p, tick, takeover = false ) => {

		if ( ! p ) return;
		npcs.enabled = !! p.on;
		nextId = Math.max( nextId, p.next ?? 1 );
		seq = Math.max( seq, p.seq ?? 0 );
		npcs.events = p.ev ?? [];
		const seen = new Set();
		for ( const e of p.l ) {

			const [ id, kind, size, x, y, z, yaw, hp, max, st, ph ] = e;
			seen.add( id );
			let s = list.get( id );
			if ( ! s ) { s = { id, kind, size, samples: [] }; list.set( id, s ); }
			Object.assign( s, { x, y, z, yaw, hp, max, st, ph } );
			( s.samples ??= [] ).push( { tick, x, y, z, yaw } );
			if ( s.samples.length > 8 ) s.samples.shift();
			if ( takeover ) s.samples.length = 0;

		}
		for ( const id of [ ...list.keys() ] ) if ( ! seen.has( id ) ) list.delete( id );

	};

	// taking over the world: the replicas' latest states become live ones
	npcs.adopt = () => {

		time = 0;
		for ( const [ id, s ] of list ) {

			list.set( id, { id, kind: s.kind, size: s.size, x: s.x, z: s.z, y: s.y, vx: 0, vz: 0, yaw: s.yaw, hp: s.hp, max: s.max,
				st: s.st === ST.DEAD ? ST.DEAD : ST.IDLE, t: 0, ph: - 1, hopD: 0, hopH: 0, rest: 0.3, target: null, path: null, pathI: 0, pathGoal: null, pathAt: - 9, cd: 0, hitDone: false } );

		}

	};

	// ---------------------------------------------------------------- drawing
	const out = [];
	npcs.view = ( tick, running ) => {

		out.length = 0;
		for ( const s of list.values() ) {

			const v = { id: s.id, kind: s.kind, size: s.size, x: s.x, y: s.y, z: s.z, yaw: s.yaw, hp: s.hp, max: s.max, st: s.st, ph: s.ph };
			const S = s.samples;
			if ( ! running && S?.length ) {

				let i = S.length - 1;
				while ( i > 0 && S[ i - 1 ].tick > tick ) i --;
				const a = S[ Math.max( 0, i - 1 ) ], b = S[ i ];
				const f = tick >= b.tick ? 1 : Math.min( 1, Math.max( 0, ( tick - a.tick ) / Math.max( 1, b.tick - a.tick ) ) );
				const dy = Math.atan2( Math.sin( b.yaw - a.yaw ), Math.cos( b.yaw - a.yaw ) );
				v.x = a.x + ( b.x - a.x ) * f; v.y = a.y + ( b.y - a.y ) * f; v.z = a.z + ( b.z - a.z ) * f; v.yaw = a.yaw + dy * f;

			}
			out.push( v );

		}
		return out;

	};

	return npcs;

}
