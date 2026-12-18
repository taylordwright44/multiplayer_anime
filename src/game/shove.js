// Shoves (Fall Guys style): another player running into me, or a crate or ball coming at me, as I see them, knocks me
// a little way: a push that eases off in a split second, on top of my own moves, which she takes in a few stumbling
// steps (game.js keeps her facing where she was). Decided on the shoved player's own machine from what it sees: no
// network messages — the others just see where I end up.

const EASE = 0.25, MAX = 3.5; // s: how fast a shove eases off (its whole way: ~ speed × EASE); m/s: the strongest
const OTHER_R = 0.28; // m: the other players' capsules (as game/mover.js)

export function createShoves( { radius = 0.35 } = {} ) {

	const seen = new Map(); // other player id → { x, z, vx, vz } (their velocity, as I see them, eased)
	const shove = { x: 0, z: 0 };
	const from = ( dx, dz, speed, max = MAX ) => {

		const l = Math.hypot( dx, dz ) || 1, v = Math.min( max, speed );
		if ( v > Math.hypot( shove.x, shove.z ) ) { shove.x = dx / l * v; shove.z = dz / l * v; } // (the stronger one, not added up frame on frame)

	};

	return {

		get x() { return shove.x; }, get z() { return shove.z; },
		get speed() { return Math.hypot( shove.x, shove.z ); },

		/** a blow (a sword's, a punch's: game.js): knocked along (dx, dz) at `speed` m/s, easing off like any shove */
		hit( dx, dz, speed ) { from( dx, dz, speed, 6 ); },

		/**
		 * each frame: me { x, y, z, vx, vz (my own moving), fly }; others [ { id, x, y, z, fly } ] (where I see them);
		 * bodies [ { x, y, z, vx, vz, r, mass } ]. Returns the shove's step this frame ({ x, z }, m), and eases it
		 */
		update( dt, me, others = [], bodies = [] ) {

			const ids = new Set();
			for ( const P of others ) {

				ids.add( P.id );
				let o = seen.get( P.id );
				if ( ! o ) { o = { x: P.x, z: P.z, vx: 0, vz: 0 }; seen.set( P.id, o ); }
				const k = 1 - Math.exp( - 12 * dt );
				o.vx += ( ( P.x - o.x ) / dt - o.vx ) * k; o.vz += ( ( P.z - o.z ) / dt - o.vz ) * k;
				o.x = P.x; o.z = P.z;
				if ( me.fly || P.fly || Math.abs( P.y - me.y ) > 1.4 ) continue;
				const dx = me.x - P.x, dz = me.z - P.z, d = Math.hypot( dx, dz );
				if ( d > radius + OTHER_R + 0.08 || d < 1e-3 ) continue;
				// their speed at me, less mine away from them (running into someone who runs off: nothing)
				const nx = dx / d, nz = dz / d, at = o.vx * nx + o.vz * nz - Math.max( 0, me.vx * nx + me.vz * nz );
				if ( at < 0.8 ) continue;
				const sp = Math.hypot( o.vx, o.vz ) || 1;
				from( nx + 0.6 * o.vx / sp, nz + 0.6 * o.vz / sp, 0.4 + 0.55 * at );

			}
			for ( const id of seen.keys() ) if ( ! ids.has( id ) ) seen.delete( id );
			if ( ! me.fly ) for ( const b of bodies ) {

				const cy = Math.min( Math.max( b.y, me.y + 0.35 ), me.y + 1.25 ); // (the nearest point of my capsule's middle line)
				const dx = me.x - b.x, dz = me.z - b.z;
				if ( Math.hypot( dx, b.y - cy, dz ) > b.r + radius + 0.1 ) continue;
				const h = Math.hypot( dx, dz ) || 1, nx = dx / h, nz = dz / h, at = b.vx * nx + b.vz * nz;
				if ( at < 1 ) continue;
				const sp = Math.hypot( b.vx, b.vz ) || 1, heavy = 0.25 + 0.5 * Math.min( 1, ( b.mass ?? 20 ) / 50 );
				from( nx + 0.5 * b.vx / sp, nz + 0.5 * b.vz / sp, at * heavy );

			}
			const step = { x: shove.x * dt, z: shove.z * dt };
			const ease = Math.exp( - dt / EASE );
			shove.x *= ease; shove.z *= ease;
			return step;

		}

	};

}
