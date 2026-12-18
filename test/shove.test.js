// Shoves (game/shove.js): another player running into me, or a ball rolling at me, knocks me a little way and it eases
// off; nothing when I'm the one walking into someone standing still, or a ball just lies there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createShoves } from '../src/game/shove.js';

const dt = 1 / 60;

// another player comes at me along +x at `speed` from 3 m off and stops at my shoulder (as their own controller
// stops them) — or, `chase`, keeps running into me; I stand still apart from the shove. How far I'm knocked in 1.5 s
function knockedBy( speed, { meWalking = 0, chase = false } = {} ) {

	const S = createShoves(), me = { x: 0, y: 0, z: 0 }, other = { id: 'b', x: - 3, y: 0, z: 0 };
	let most = 0, stop = null;
	for ( let i = 0; i < 90; i ++ ) {

		other.x = Math.min( other.x + speed * dt, stop ?? me.x - 0.63 );
		if ( ! chase && stop === null && other.x >= me.x - 0.63 ) stop = other.x;
		const step = S.update( dt, { ...me, vx: meWalking, vz: 0 }, [ { ...other } ] );
		me.x += step.x + meWalking * dt; me.z += step.z;
		most = Math.max( most, S.speed );

	}
	return { x: me.x - meWalking * 1.5, most };

}

test( 'someone running into me (9.9 m/s): knocked about a metre, the strongest shove', () => {

	const k = knockedBy( 9.9 );
	assert.ok( k.most > 3 && k.most <= 3.5, `shoved at ${ k.most.toFixed( 2 ) } m/s` );
	assert.ok( k.x > 0.7 && k.x < 1.6, `knocked ${ k.x.toFixed( 2 ) } m` );

} );

test( 'someone who keeps running into me: pushed along, slower than they run', () => {

	const k = knockedBy( 9.9, { chase: true } );
	assert.ok( k.x > 1 && k.x < 9.9 * 1.5 / 2, `pushed ${ k.x.toFixed( 2 ) } m in 1.5 s` );

} );

test( 'someone walking into me (2 m/s): a small nudge', () => {

	const k = knockedBy( 2 );
	assert.ok( k.x > 0.15 && k.x < 0.6, `nudged ${ k.x.toFixed( 2 ) } m` );

} );

test( 'me walking into someone standing still: no shove for me', () => {

	const S = createShoves(), me = { x: 0, y: 0, z: 0, vx: 2, vz: 0 };
	let most = 0;
	for ( let i = 0; i < 60; i ++ ) { S.update( dt, me, [ { id: 'b', x: 0.62, y: 0, z: 0 } ] ); most = Math.max( most, S.speed ); }
	assert.equal( most, 0 );

} );

test( 'someone flying, or well above me: no shove', () => {

	for ( const o of [ { fly: true, y: 0 }, { fly: false, y: 1.6 } ] ) {

		const S = createShoves();
		let x = - 2;
		for ( let i = 0; i < 60; i ++ ) { x = Math.min( x + 9.9 * dt, - 0.63 ); S.update( dt, { x: 0, y: 0, z: 0, vx: 0, vz: 0 }, [ { id: 'b', x, y: o.y, z: 0, fly: o.fly } ] ); }
		assert.equal( S.speed, 0, JSON.stringify( o ) );

	}

} );

test( 'a ball rolling at me (6 m/s): knocked a little; a crate as fast, more; resting by me: nothing', () => {

	const hit = ( mass, r, v ) => {

		const S = createShoves(), me = { x: 0, y: 0, z: 0 };
		let bx = - 2;
		for ( let i = 0; i < 90; i ++ ) {

			bx = Math.min( bx + v * dt, me.x - r - 0.36 ); // (it stops against me)
			const s = S.update( dt, { ...me, vx: 0, vz: 0 }, [], [ { x: bx, y: r, z: 0, vx: bx < me.x - r - 0.37 ? v : 0, vz: 0, r, mass } ] );
			me.x += s.x;

		}
		return me.x;

	};
	const ball = hit( 6, 0.3, 6 ), crate = hit( 25, 0.42, 6 ), still = hit( 6, 0.3, 0 );
	assert.ok( ball > 0.2 && ball < 0.8, `ball: ${ ball.toFixed( 2 ) } m` );
	assert.ok( crate > ball, `crate: ${ crate.toFixed( 2 ) } m` );
	assert.equal( still, 0 );

} );
