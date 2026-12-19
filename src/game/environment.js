// The world's time, sky and weather as facts a game can use — not only as pictures. Everything here follows from the
// shared clock (sim.clock: day, hour; the same on every machine), so every player gets the same answers and the same
// events at the same moments, and the weather can be forecast: weatherAt( day, hour ) for any time, past or future.
//
//   import { env } from './environment.js';     (or window.env in the console / a mod)
//
//   env.hour, env.day                 the clock: hours 0–24 (fractional), days from 0
//   env.isDay, env.isNight            the sun above / below the horizon
//   env.period                        'dawn' | 'day' | 'dusk' | 'night'
//   env.sunHeight                     −1 … 1 (sin of the sun's elevation)
//   env.moon                          { age 0–1, phase: 'full moon' …, lit 0–1, isFull, isNew, isUp }
//   env.weather                       'clear' | 'cloudy' | 'overcast' | 'rain' | 'storm'
//   env.clouds, env.rain, env.wind    0 … 1 each
//   env.raining, env.storm            booleans (storm: lightning)
//   env.fog, env.foggy                morning fog 0 … 1 (some mornings, likelier after a wet night); foggy: > 0.3
//   env.forecast( day, hour )         the same facts for another time (what the weather will do by itself; a cheat
//                                     that fixes the weather, !weather, is not in it)
//   env.runsWorld                     true on the one machine that runs the shared world (sim.js): spawn shared
//                                     things (werewolves…) there only, or every player spawns their own
//   env.on( event, fn ) → off()       events, the same on every machine:
//     'hour' { hour, day }   'newday' { day }   'sunrise'   'sunset'   'dawn'   'dusk'   'night'   'day'
//     'fullmoon' { day }  (at sunset when tonight's moon is full)   'moonphase' { phase }
//     'weather' { weather, was }   'rainstart'   'rainstop'   'stormstart'   'stormend'
//     'fogstart'   'fogend'
//     'lightning' { az, el, distance }   (az: compass angle, radians; distance in m: thunder's delay is distance / 343)
//
// e.g.   env.on( 'fullmoon', () => { if ( env.runsWorld ) spawnWerewolves(); } );
//        if ( env.raining && env.isNight ) …

const smooth = ( x, a, b ) => { const t = Math.min( 1, Math.max( 0, ( x - a ) / ( b - a ) ) ); return t * t * ( 3 - 2 * t ); };
const hash = ( n ) => { const s = Math.sin( n * 127.1 + 311.7 ) * 43758.5453; return s - Math.floor( s ); };
const valueNoise = ( x, salt ) => {

	const i = Math.floor( x ), f = x - i, u = f * f * ( 3 - 2 * f );
	return hash( i + salt ) * ( 1 - u ) + hash( i + 1 + salt ) * u;

};

// ---------------------------------------------------------------- the weather, by game time
// Two parts: the fair-weather clouds (two slow waves: clear spells to broken cloud over a few game hours; thinner at
// night, for the stars), and fronts — a slow noise over game hours that now and then rises into a front: the cloud
// thickens to overcast, then rain, then at its height a thunderstorm. Rain about a fifth of the time, storms rarer.
// A new world opens in fair weather (it starts at 15:30 on day 0): no front before its first evening, so nobody's first
// look at a world is a downpour. Then each world has its own: offset (the world's seed and weather=, worldWeather)
// shifts the waves and the fronts.
// t: game hours since day 0 0:00; offset: seconds of the weather clock; night: 0 … 1
export const CALM_UNTIL = 18; // game hours (day 0, 18:00)
export function worldWeather( seed, extra = 0 ) {

	let h = 2166136261; // (FNV-1a over the seed as text: a number or words)
	for ( const ch of String( seed ) ) { h ^= ch.charCodeAt( 0 ); h = Math.imul( h, 16777619 ) >>> 0; }
	return extra + ( h % 100003 ) * 1013; // (seconds: hundreds of game days apart)

}
export function weatherAt( t, { offset = 0, night = 0 } = {} ) {

	const wc = offset + t * 310;
	const w = 0.5 + 0.32 * Math.sin( wc / 430 + 2.2 ) + 0.2 * Math.sin( wc / 170 + 4.4 );
	const fair = smooth( w, 0.22, 0.95 ) * ( 1 - 0.7 * night );
	const T = t + offset / 310;
	const front0 = 0.72 * valueNoise( T / 5.5, 17 ) + 0.28 * valueNoise( T / 1.7, 91 );
	const calm = 1 - smooth( t, CALM_UNTIL - 1.5, CALM_UNTIL + 1 ); // (fair to start with; fronts from the first evening)
	const front = front0 - calm * Math.max( 0, front0 - 0.42 );
	return fromFront( front, fair * ( 1 - 0.6 * calm ) );

}

// a front's strength (0 … 1, ~0.5 typical) to the weather it brings, over the fair-weather cloud
function fromFront( front, fair ) {

	const build = smooth( front, 0.5, 0.62 ); // clouds gathering
	const rain = smooth( front, 0.6, 0.74 );
	const storm = smooth( front, 0.74, 0.84 );
	const clouds = Math.max( fair, 0.55 * build + 0.45 * rain );
	const wind = Math.min( 1, 0.12 + 0.4 * build + 0.25 * rain + 0.35 * storm );
	return { clouds, rain, storm, wind };

}

// ---------------------------------------------------------------- morning fog
// Some mornings a low fog settles in the valleys before dawn and burns off by mid-morning: about one morning in four or five,
// most after a night of rain (the ground wet), never in the rain itself. By day number and hour: the same everywhere.
// 0 … 1
export function fogAt( day, hour, { offset = 0 } = {} ) {

	const shape = smooth( hour, 3.2, 5.5 ) * ( 1 - smooth( hour, 8, 10.5 ) );
	if ( shape <= 0 ) return 0;
	let wet = 0;
	for ( let h = - 6; h <= 4; h += 2 ) wet = Math.max( wet, weatherAt( day * 24 + h, { offset } ).rain );
	const chance = wet > 0.2 ? 0.42 : 0.12;
	if ( hash( day * 13.17 + 5.3 ) > chance ) return 0;
	const strength = 0.55 + 0.45 * hash( day * 7.91 + 2.2 );
	return shape * strength * ( 1 - weatherAt( day * 24 + hour, { offset } ).rain );

}

// a fixed weather (the !weather cheat): its name to the same numbers
export const FIXED = {
	clear: { clouds: 0, rain: 0, storm: 0, wind: 0.1 },
	cloudy: { clouds: 0.5, rain: 0, storm: 0, wind: 0.2 },
	overcast: { clouds: 0.95, rain: 0, storm: 0, wind: 0.4 },
	rain: { clouds: 1, rain: 0.75, storm: 0, wind: 0.6 },
	storm: { clouds: 1, rain: 1, storm: 1, wind: 1 }
};

export const weatherName = ( W ) => W.storm > 0.5 ? 'storm' : W.rain > 0.15 ? 'rain' : W.clouds > 0.85 ? 'overcast' : W.clouds > 0.35 ? 'cloudy' : 'clear';

// ---------------------------------------------------------------- lightning, by the wall clock
// While a storm is on: every SLOT seconds a hash of the slot (UTC: the same on every machine to a fraction of a second)
// says whether a bolt strikes, when, where and how far. The storm itself comes from the shared clock, so every player
// sees the same strikes
const SLOT = 2.5;
export function lightningAt( nowSec, storm ) {

	if ( storm <= 0.05 ) return null;
	const slot = Math.floor( nowSec / SLOT );
	for ( const k of [ slot, slot - 1 ] ) {

		if ( hash( k * 3.7 ) > 0.45 * storm ) continue;
		const r = ( i ) => hash( k * 5.13 + i * 2.71 );
		const at = k * SLOT + r( 1 ) * SLOT, age = nowSec - at;
		if ( age < 0 || age > 1 ) continue;
		return { id: k, age, az: r( 2 ) * Math.PI * 2, el: 0.22 + 0.25 * r( 3 ), distance: 400 + 4000 * r( 4 ) ** 1.5, seed: r( 5 ) * 100 };

	}
	return null;

}

// a bolt's light over its first second: a flash, a flicker, a second flash, gone
export const flashOf = ( age ) => age < 0 ? 0 : age < 0.08 ? 1 : age < 0.14 ? 0.25 : age < 0.24 ? 0.85 : Math.max( 0, 0.5 * ( 1 - ( age - 0.24 ) / 0.5 ) );

// ---------------------------------------------------------------- the API
const listeners = new Map();
let src = null, last = null;

export const env = {

	get hour() { return src?.hour() ?? 12; },
	get day() { return src?.day() ?? 0; },
	get sunHeight() { return src?.sunHeight( this.day, this.hour ) ?? 1; },
	get isDay() { return this.sunHeight > 0; },
	get isNight() { return this.sunHeight <= 0; },
	get period() { return periodOf( this.sunHeight, this.hour ); },
	get moon() { return moonOf( this.day, this.hour ); },
	get weatherNow() { return src?.weather() ?? FIXED.clear; },
	get weather() { return weatherName( this.weatherNow ); },
	get clouds() { return this.weatherNow.clouds; },
	get rain() { return this.weatherNow.rain; },
	get wind() { return this.weatherNow.wind; },
	get raining() { return this.weatherNow.rain > 0.15; },
	get storm() { return this.weatherNow.storm > 0.5; },
	get lightning() { return src?.lightning() ?? null; },
	get fog() { return src?.fog?.() ?? 0; },
	get foggy() { return this.fog > 0.3; },
	get runsWorld() { return src?.runsWorld() ?? true; },

	forecast( day, hour ) {

		const sh = src?.sunHeight( day, hour ) ?? 1;
		const W = src?.natural( day, hour ) ?? FIXED.clear;
		const fog = src?.naturalFog?.( day, hour ) ?? 0;
		return { day, hour, sunHeight: sh, isDay: sh > 0, isNight: sh <= 0, period: periodOf( sh, hour ), moon: moonOf( day, hour ), weather: weatherName( W ), ...W, raining: W.rain > 0.15, fog, foggy: fog > 0.3 };

	},

	on( event, fn ) {

		if ( ! listeners.has( event ) ) listeners.set( event, new Set() );
		listeners.get( event ).add( fn );
		return () => listeners.get( event )?.delete( fn );

	},
	off( event, fn ) { listeners.get( event )?.delete( fn ); }

};

const periodOf = ( sh, hour ) => sh > 0.1 ? 'day' : sh < - 0.1 ? 'night' : hour < 12 ? 'dawn' : 'dusk';
const moonOf = ( day, hour ) => {

	if ( ! src ) return { age: 0.5, phase: 'full moon', lit: 1, isFull: true, isNew: false, isUp: false };
	const age = src.moonAge( day, hour ), phase = src.phaseName( age );
	return { age, phase, lit: src.moonLit( age ), isFull: phase === 'full moon', isNew: phase === 'new moon', isUp: src.moonHeight( day, hour, age ) > 0 };

};

const emit = ( event, data = {} ) => {

	for ( const fn of listeners.get( event ) ?? [] ) {

		try { fn( data ); } catch ( e ) { console.error( `env.on( '${ event }' ):`, e ); }

	}

};

// game.js: what the facts come from (the clock, the sun and moon, the weather as it is now)
export function attachEnvironment( source ) { src = source; last = null; }

// game.js, every frame: the events — each state compared with the last frame's (a jump of the clock fires the
// change once, not every step between)
export function updateEnvironment() {

	if ( ! src ) return;
	const W = env.weatherNow, sh = env.sunHeight, hour = env.hour, day = env.day;
	const s = {
		hourN: Math.floor( hour ), day, up: sh > 0, period: periodOf( sh, hour ), phase: env.moon.phase,
		weather: weatherName( W ),
		// (with a margin either way: no flapping at the edge)
		raining: last ? ( last.raining ? W.rain > 0.1 : W.rain > 0.2 ) : W.rain > 0.15,
		storm: last ? ( last.storm ? W.storm > 0.4 : W.storm > 0.6 ) : W.storm > 0.5,
		bolt: src.lightning()?.id ?? null,
		foggy: last ? ( last.foggy ? env.fog > 0.25 : env.fog > 0.35 ) : env.fog > 0.3
	};
	if ( last ) {

		if ( s.day !== last.day ) emit( 'newday', { day } );
		if ( s.hourN !== last.hourN || s.day !== last.day ) emit( 'hour', { hour: s.hourN, day } );
		if ( s.up && ! last.up ) emit( 'sunrise' );
		if ( ! s.up && last.up ) {

			emit( 'sunset' );
			if ( env.moon.isFull ) emit( 'fullmoon', { day } );

		}
		if ( s.period !== last.period ) emit( s.period );
		if ( s.phase !== last.phase ) emit( 'moonphase', { phase: s.phase } );
		if ( s.weather !== last.weather ) emit( 'weather', { weather: s.weather, was: last.weather } );
		if ( s.raining !== last.raining ) emit( s.raining ? 'rainstart' : 'rainstop' );
		if ( s.storm !== last.storm ) emit( s.storm ? 'stormstart' : 'stormend' );
		if ( s.foggy !== last.foggy ) emit( s.foggy ? 'fogstart' : 'fogend' );
		if ( s.bolt !== null && s.bolt !== last.bolt ) { const b = src.lightning(); emit( 'lightning', { az: b.az, el: b.el, distance: b.distance } ); }

	}
	last = s;

}
