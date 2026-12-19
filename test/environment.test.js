import test from 'node:test';
import assert from 'node:assert/strict';
import { weatherAt, weatherName, lightningAt, env, attachEnvironment, updateEnvironment, FIXED, fogAt, worldWeather } from '../src/game/environment.js';

test( 'the weather: the same for the same time, rain about a quarter of the time, storms within it', () => {

	assert.deepEqual( weatherAt( 123.4 ), weatherAt( 123.4 ) );
	const n = {}; let total = 0;
	for ( let t = 0; t < 24 * 300; t += 0.1 ) { const k = weatherName( weatherAt( t ) ); n[ k ] = ( n[ k ] ?? 0 ) + 1; total ++; }
	const wet = ( ( n.rain ?? 0 ) + ( n.storm ?? 0 ) ) / total;
	assert.ok( wet > 0.12 && wet < 0.4, `wet ${ wet }` );
	assert.ok( ( n.storm ?? 0 ) / total > 0.02 && ( n.storm ?? 0 ) < ( n.rain ?? 0 ), JSON.stringify( n ) );
	assert.ok( ( n.clear ?? 0 ) / total > 0.15 );
	for ( let t = 0; t < 500; t += 0.37 ) { const W = weatherAt( t ); for ( const v of Object.values( W ) ) assert.ok( v >= 0 && v <= 1 ); if ( W.rain > 0.1 ) assert.ok( W.clouds > 0.5 ); }

} );

test( 'lightning: only in storms, the same strike for the same moment', () => {

	assert.equal( lightningAt( 1000, 0 ), null );
	let strikes = 0;
	for ( let s = 0; s < 600; s += 0.05 ) { const b = lightningAt( 1e9 + s, 1 ); if ( b && b.age < 0.05 ) strikes ++; assert.deepEqual( b, lightningAt( 1e9 + s, 1 ) ); }
	assert.ok( strikes > 40 && strikes < 300, `strikes ${ strikes }` ); // (~one every 5 s, each seen in a frame or so of 0.05 s steps)

} );

test( 'env: facts and events from the clock and the weather', () => {

	const clock = { day: 0, hour: 17, weather: FIXED.clear };
	attachEnvironment( {
		hour: () => clock.hour, day: () => clock.day,
		sunHeight: ( d, h ) => Math.sin( ( h - 6 ) / 13 * Math.PI ),
		moonAge: () => 0.5, phaseName: () => 'full moon', moonLit: () => 1, moonHeight: () => 1,
		weather: () => clock.weather, natural: ( d, h ) => weatherAt( d * 24 + h ),
		lightning: () => null, runsWorld: () => true
	} );
	const seen = [];
	for ( const e of [ 'sunset', 'fullmoon', 'night', 'rainstart', 'rainstop', 'weather', 'hour', 'newday' ] ) env.on( e, ( d ) => seen.push( e ) );
	updateEnvironment();
	assert.equal( env.isDay, true ); assert.equal( env.weather, 'clear' ); assert.equal( env.moon.isFull, true );
	clock.hour = 19.5; updateEnvironment();
	assert.equal( env.isNight, true );
	assert.ok( seen.includes( 'sunset' ) && seen.includes( 'fullmoon' ) && seen.includes( 'night' ) && seen.includes( 'hour' ) );
	seen.length = 0; clock.weather = FIXED.rain; updateEnvironment();
	assert.deepEqual( seen.sort(), [ 'rainstart', 'weather' ] );
	assert.equal( env.raining, true );
	seen.length = 0; clock.day = 1; clock.hour = 0.5; clock.weather = FIXED.clear; updateEnvironment();
	assert.ok( seen.includes( 'newday' ) && seen.includes( 'rainstop' ) );
	const f = env.forecast( 3, 12 );
	assert.equal( f.weather, weatherName( weatherAt( 3 * 24 + 12 ) ) ); assert.equal( f.isDay, true );

} );

test( 'morning fog: some mornings only, gone by late morning and in the rain', () => {

	let foggy = 0;
	for ( let d = 0; d < 400; d ++ ) {

		if ( fogAt( d, 6.5 ) > 0.3 ) foggy ++;
		assert.equal( fogAt( d, 14 ), 0 ); assert.equal( fogAt( d, 22 ), 0 ); assert.equal( fogAt( d, 11 ), 0 );
		assert.equal( fogAt( d, 6.5 ), fogAt( d, 6.5 ) );
		if ( weatherAt( d * 24 + 6.5 ).rain > 0.99 ) assert.ok( fogAt( d, 6.5 ) < 0.01 );

	}
	assert.ok( foggy > 40 && foggy < 160, `foggy mornings ${ foggy } / 400` );

} );

test( 'a new world opens in fair weather, and each seed has its own weather after', () => {

	const days = new Set();
	for ( let s = 0; s < 500; s ++ ) {

		const o = worldWeather( s );
		for ( let h = 15.5; h <= 17.5; h += 0.25 ) assert.ok( weatherAt( h, { offset: o } ).rain === 0, `seed ${ s } rains at ${ h }` );
		days.add( [ 30, 42, 54, 66, 78 ].map( ( h ) => weatherName( weatherAt( h, { offset: o } ) ) ).join() );

	}
	assert.ok( days.size > 50, `only ${ days.size } different weathers over 500 seeds` );
	assert.equal( worldWeather( 'cats' ), worldWeather( 'cats' ) );

} );
