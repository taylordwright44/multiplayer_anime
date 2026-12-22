// Glue: a session (who's in, who runs the world) and the shared simulation (sim.js), plus the other players'
// avatars. Used by the game and by the network test page (netlab.html).
//
//   const coop = connect( session, sim )
//   coop.frame( dt, now, myPose )   each frame: steps the world if I run it, sends snapshots and my pose
//   coop.players                    Map id → { name, look, pose (interpolated, ~100 ms behind), away, left }
//   coop.act( act )                 ask for something to happen in the world (whoever runs it does it; a push of
//                                   mine also shows here at once: sim.js, prediction)
//
// My pose: { x, y, z, yaw, ...anything the avatar needs (animation state) }, sent 20 times a second.

const SNAP_EVERY = 3; // ticks (60 Hz): 20 snapshots a second
const FULL_EVERY = 60; // ticks: everything once a second, so a lost body update or a spawn is never missed for long
const POSE_MS = 50;
const AVATAR_DELAY = 100; // ms: other players drawn this far behind, between the poses around then

export function connect( session, sim ) {

	const players = new Map();
	sim.me = session.me;
	session.provider = () => sim.full();
	session.currentTick = () => sim.tick;
	session.on( 'start', ( snap ) => sim.start( snap ) );
	session.on( 'stop', () => sim.stop() );
	session.on( 'snapshot', ( snap ) => sim.apply( snap, performance.now() ) );
	session.on( 'action', ( from, act ) => sim.act( from, act, { ownerId: session.ownerId, cheats: !! session.config.cheats } ) );

	const player = ( id ) => {

		if ( ! players.has( id ) ) players.set( id, { id, name: '', look: null, samples: [], pose: null, away: false } );
		return players.get( id );

	};

	const syncRoster = ( members ) => {

		for ( const m of members ) if ( m.id !== session.me ) Object.assign( player( m.id ), { name: m.name, look: m.look } );
		for ( const id of [ ...players.keys() ] ) if ( ! members.some( ( m ) => m.id === id ) ) { players.delete( id ); sim.dropPlayer( id ); }

	};
	session.on( 'roster', syncRoster );
	syncRoster( session.members );
	session.on( 'look', ( id, look ) => { if ( id !== session.me && session.member( id ) ) player( id ).look = look; } );
	session.on( 'left', ( id ) => { players.delete( id ); sim.dropPlayer( id ); } );
	session.on( 'pose', ( id, p ) => {

		if ( ! session.member( id ) || ! p ) return;
		const pl = player( id );
		pl.samples.push( { at: performance.now(), p } );
		if ( pl.samples.length > 20 ) pl.samples.shift();
		sim.setPlayer( id, p.x, p.y, p.z, { down: p.act?.down > 0, fly: p.fly, sleep: !! p.act?.sleep } ); // (their capsule, if I run the world)

	} );

	let lastPose = 0, lastSnapTick = 0, lastFullTick = 0;
	const frame = ( dt, now, myPose ) => {

		if ( myPose ) sim.setPlayer( session.me, myPose.x, myPose.y, myPose.z, { down: myPose.act?.down > 0, fly: myPose.fly, sleep: !! myPose.act?.sleep } );
		sim.update( dt, now );
		if ( sim.running ) {

			if ( sim.structureChanged || sim.tick - lastFullTick >= FULL_EVERY ) {

				// (a spawn or a removal: reliable, so it's never missed; the once-a-second one: unreliable)
				session.sendSnapshot( sim.full(), true, sim.structureChanged );
				sim.structureChanged = false;
				lastFullTick = lastSnapTick = sim.tick;

			} else if ( sim.tick - lastSnapTick >= SNAP_EVERY ) { session.sendSnapshot( sim.delta() ); lastSnapTick = sim.tick; }

		}

		if ( myPose && now - lastPose >= POSE_MS ) { session.sendPose( myPose ); lastPose = now; }

		// the others: their pose ~100 ms ago, between the two samples around then (yaw the short way round)
		const t = now - AVATAR_DELAY;
		for ( const pl of players.values() ) {

			const S = pl.samples, st = session.status.get( pl.id );
			pl.away = st ? ! st.active : true;
			if ( ! S.length ) continue;
			let i = S.length - 1;
			while ( i > 0 && S[ i - 1 ].at > t ) i --;
			const a = S[ Math.max( 0, i - 1 ) ], b = S[ i ];
			const f = b.at === a.at ? 1 : Math.min( 1, Math.max( 0, ( t - a.at ) / ( b.at - a.at ) ) );
			const dy = Math.atan2( Math.sin( b.p.yaw - a.p.yaw ), Math.cos( b.p.yaw - a.p.yaw ) );
			pl.pose = { ...b.p, x: a.p.x + ( b.p.x - a.p.x ) * f, y: a.p.y + ( b.p.y - a.p.y ) * f, z: a.p.z + ( b.p.z - a.p.z ) * f, yaw: a.p.yaw + dy * f };
			// and the clocks and amounts the avatar plays straight from the pose, between the same two samples, so
			// they move each frame and not 20 times a second: the crouch, the sitting down and getting up (sitT, in one
			// sit state), the fall (downT), the body's pitch on a wall (in one climb state). (A move's clock where the
			// state changes between them: the newer sample's, as before. Punches, rolls etc. run on in avatars.js.)
			const A = a.p.act, B = b.p.act, mix = ( u, v ) => u + ( v - u ) * f;
			if ( a.p.ck !== undefined && b.p.ck !== undefined ) pl.pose.ck = mix( a.p.ck, b.p.ck );
			if ( A && B ) {

				const act = pl.pose.act = { ...B };
				if ( A.sit === B.sit && B.sit > 0 && B.sitT >= A.sitT ) act.sitT = mix( A.sitT, B.sitT );
				if ( A.down > 0 && B.down > 0 && B.downT >= A.downT ) act.downT = mix( A.downT, B.downT );
				if ( A.climb === B.climb && B.climb > 0 ) act.climbPitch = mix( A.climbPitch, B.climbPitch );

			}

		}

	};

	const act = ( a ) => session.sendAction( sim.predict( a, performance.now() ) );
	return { players, frame, act, session, sim };

}
