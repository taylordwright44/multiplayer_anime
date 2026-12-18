// Prediction: a player who doesn't run the world sees their own push at once, and ends where the authority says,
// without a visible jump. Two simulations joined by a link with latency (one way, each direction), as coop.js joins
// them: snapshots every 3 ticks (a full one each second), pushes sent to the authority.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSim, startingBodies } from '../src/sim/sim.js';

const slope = { heightAt: ( x, z ) => 0.02 * x, trunks: [], sea: - 5 }, flat = { heightAt: () => 0, trunks: [], sea: - 5 };
const ground = slope;
const spawn = { x: 0, z: 0 };

async function pair( latency = 80, ground = slope, { playerLag = false } = {} ) {

	const A = await createSim( { ground } ), B = await createSim( { ground } );
	A.me = 'A'; B.me = 'B';
	startingBodies( A, ground, spawn );
	A.start( null );
	let now = 0, ticks = 0;
	const wire = []; // { at, to, fn }
	const send = ( fn ) => wire.push( { at: now + latency, fn } );
	B.apply( A.full(), now, true );
	B.stop(); // (a replica: drawn from snapshots)
	const pose = new Array( 7 );
	const frame = ( bPose ) => {

		now += 1000 / 60;
		// (my position reaches the authority after the latency too, as over a network — playerLag; else at once)
		if ( bPose ) { B.setPlayer( 'B', ...bPose ); if ( playerLag ) { const p = [ ...bPose ]; send( () => A.setPlayer( 'B', ...p ) ); } else A.setPlayer( 'B', ...bPose ); }
		const steps = A.update( 1 / 60, now );
		for ( let i = 0; i < steps; i ++ ) {

			ticks ++;
			if ( ticks % 60 === 0 ) { const s = A.full(); send( () => B.apply( s, now ) ); } else if ( ticks % 3 === 0 ) { const s = A.delta(); send( () => B.apply( s, now ) ); }

		}

		B.update( 1 / 60, now );
		for ( let i = 0; i < wire.length; ) if ( wire[ i ].at <= now ) { wire[ i ].fn(); wire.splice( i, 1 ); } else i ++;

	};
	// B pushes: predicted at B now, done at A after the latency
	const push = ( act ) => { const a = B.predict( act, now ); send( () => A.act( 'B', a ) ); };
	const drawn = ( sim, id ) => sim.pose( id, pose, now ).slice( 0, 3 );
	for ( let i = 0; i < 120; i ++ ) frame(); // (settle)
	return { A, B, frame, push, drawn, get now() { return now; } };

}

const dist = ( a, b ) => Math.hypot( a[ 0 ] - b[ 0 ], a[ 1 ] - b[ 1 ], a[ 2 ] - b[ 2 ] );

for ( const latency of [ 40, 80, 150 ] ) test( `my push shows at once, and ends where the authority says, with no jump (${ latency } ms each way)`, async ( t ) => {

	const w = await pair( latency );
	const id = 6; // the crate on top of the stack (25 kg)
	const start = w.drawn( w.B, id );
	w.push( { type: 'push', id, impulse: [ 0, 30, - 50 ] } );
	w.frame();
	w.frame();
	const after2 = w.drawn( w.B, id );
	assert.ok( dist( after2, start ) > 0.005, `moving on my screen within two frames (${ dist( after2, start ).toFixed( 3 ) } m)` );
	assert.equal( dist( w.drawn( w.A, id ), start ) < 1e-3, true, 'the authority hasn\'t had it yet' );
	let prev = after2, maxStep = 0, released = false;
	for ( let i = 0; i < 360; i ++ ) {

		w.frame();
		const p = w.drawn( w.B, id );
		maxStep = Math.max( maxStep, dist( p, prev ) );
		prev = p;
		if ( ! w.B.bodies.get( id ).pred ) released = true;

	}

	const final = w.drawn( w.B, id ), theirs = w.drawn( w.A, id );
	assert.ok( released, 'handed back to the authority once settled' );
	assert.ok( dist( final, start ) > 0.5, `it went somewhere (${ dist( final, start ).toFixed( 2 ) } m)` );
	assert.ok( dist( final, theirs ) < 0.02, `ends where the authority's is (${ dist( final, theirs ).toFixed( 3 ) } m apart)` );
	assert.ok( maxStep < 0.25, `no jump on the way (largest step a frame: ${ maxStep.toFixed( 3 ) } m)` );
	t.diagnostic( `moved ${ dist( after2, start ).toFixed( 3 ) } m in 2 frames; travelled ${ dist( final, start ).toFixed( 2 ) } m; largest step a frame ${ maxStep.toFixed( 3 ) } m; ends ${ ( dist( final, theirs ) * 1000 ).toFixed( 1 ) } mm from the authority's` );

} );

test( 'a predicted ball knocks another: that one is predicted too', async () => {

	const w = await pair( 80, flat );
	// balls 8, 9, 10 in a row along +x, 0.9 m apart: roll 8 into 9
	w.push( { type: 'push', id: 8, impulse: [ 14, 1, 0 ] } );
	let knocked = false;
	for ( let i = 0; i < 60 && ! knocked; i ++ ) { w.frame(); knocked = !! w.B.bodies.get( 9 ).pred; }
	assert.ok( knocked, 'ball 9 is predicted once ball 8 hits it' );
	for ( let i = 0; i < 480; i ++ ) w.frame();
	for ( const id of [ 8, 9 ] ) assert.ok( dist( w.drawn( w.B, id ), w.drawn( w.A, id ) ) < 0.05, `ball ${ id } ends where the authority's is` );

} );

test( 'walking into a crate: predicted (shoved here at once), settles to the authority', async () => {

	const w = await pair( 80 );
	const id = 7, c = w.B.bodies.get( id ).s;
	// B walks in a straight line through where the crate is (her capsule shoves it), at 4 m/s
	const y0 = ground.heightAt( c[ 0 ], c[ 2 ] );
	let z = c[ 2 ] + 2.5, predictedAt = - 1;
	for ( let i = 0; i < 60; i ++ ) {

		z -= 4 / 60;
		w.frame( [ c[ 0 ], y0, z ] );
		if ( predictedAt < 0 && w.B.bodies.get( id ).pred ) predictedAt = i;

	}

	assert.ok( predictedAt >= 0, 'the crate in my way is predicted' );
	for ( let i = 0; i < 480; i ++ ) w.frame( [ c[ 0 ], y0, z ] );
	assert.ok( ! w.B.bodies.get( id ).pred, 'handed back' );
	assert.ok( dist( w.drawn( w.B, id ), w.drawn( w.A, id ) ) < 0.05, 'ends where the authority\'s is' );

} );

test( 'taking over mid-prediction: my predicted state becomes the real one (a push the old authority never got still happens)', async () => {

	const w = await pair( 80 );
	const id = 8;
	const start = w.drawn( w.B, id );
	w.B.predict( { type: 'push', id, impulse: [ 0, 4, - 12 ] }, w.now ); // (never reaches A)
	for ( let i = 0; i < 6; i ++ ) w.frame();
	const snap = w.A.full();
	w.A.stop();
	w.B.start( snap );
	assert.ok( ! w.B.bodies.get( id ).pred );
	const flying = w.B.bodies.get( id ).s;
	assert.ok( Math.hypot( flying[ 7 ], flying[ 9 ] ) > 1, 'still moving, as predicted' );
	for ( let i = 0; i < 120; i ++ ) w.frame();
	assert.ok( w.drawn( w.B, id )[ 2 ] < start[ 2 ] - 0.5, 'and it went where I pushed it' );

} );

for ( const latency of [ 80, 150 ] ) test( `dribbling a ball (walking into it again and again), then stopping by it: mine keeps close to the authority's, no jump back (${ latency } ms each way)`, async ( t ) => {

	const w = await pair( latency, flat, { playerLag: true } );
	const id = 8, b0 = w.B.bodies.get( id ).s;
	// B walks along +x behind ball 8 at 3 m/s for 3 s, shoving it on, then stands still where she got to
	let x = b0[ 0 ] - 1.2;
	const z = b0[ 2 ], pose = () => [ x, 0, z ];
	let prev = w.drawn( w.B, id ), maxStep = 0, maxGapLate = 0;
	for ( let i = 0; i < 600; i ++ ) {

		if ( i < 180 ) x += 3 / 60;
		w.frame( pose() );
		const p = w.drawn( w.B, id );
		maxStep = Math.max( maxStep, dist( p, prev ) );
		prev = p;
		// (once she's stopped and a second has passed: how far mine is from the authority's, drawn)
		if ( i > 240 ) maxGapLate = Math.max( maxGapLate, dist( p, w.drawn( w.A, id ) ) );

	}
	const final = dist( w.drawn( w.B, id ), w.drawn( w.A, id ) );
	t.diagnostic( `largest step a frame ${ maxStep.toFixed( 3 ) } m; farthest from the authority's after stopping ${ maxGapLate.toFixed( 2 ) } m; ends ${ ( final * 1000 ).toFixed( 0 ) } mm apart` );
	assert.ok( maxStep < 0.25, `no jump (largest step a frame: ${ maxStep.toFixed( 3 ) } m)` );
	assert.ok( maxGapLate < 0.3, `close to the authority's once she's stopped (${ maxGapLate.toFixed( 2 ) } m)` );
	assert.ok( final < 0.05, `ends where the authority's is (${ final.toFixed( 3 ) } m)` );

} );
