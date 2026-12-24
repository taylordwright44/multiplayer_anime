// The sky bar under the minimap: tonight's moon (its phase as it is: the lit part drawn), the weather as an icon, and
// the time. Small hand-drawn SVGs in the HUD's own style; the DOM touched only when something shown changes.

const NS = 'http://www.w3.org/2000/svg';
const MOON = '#f3ecd2', MOON_DARK = '#3a4656', SUN = '#ffd25a', CLOUD = '#e8edf2', CLOUD_DARK = '#9aa6b4', RAIN = '#7fc4ff', BOLT = '#ffe066';

// the moon at age 0 (new) … 0.5 (full) … 1: the dark disc, and over it the lit part — a half disc on the lit side
// (waxing: the right) closed by the terminator, an ellipse half as wide as |cos 2π age| (a crescent bulging toward the
// lit side, a gibbous moon away from it)
export function moonSvg( age, r = 7 ) {

	const c = Math.cos( 2 * Math.PI * age ), rx = Math.abs( c ) * r, waxing = age < 0.5;
	const outer = waxing ? 1 : 0; // (top to bottom round the lit side)
	const crescent = c > 0; // (less than half lit)
	const term = waxing ? ( crescent ? 0 : 1 ) : ( crescent ? 1 : 0 );
	const lit = `M 0 ${ - r } A ${ r } ${ r } 0 0 ${ outer } 0 ${ r } A ${ rx.toFixed( 2 ) } ${ r } 0 0 ${ term } 0 ${ - r } Z`;
	return `<svg viewBox="-9 -9 18 18" width="18" height="18"><circle r="${ r }" fill="${ MOON_DARK }" stroke="rgba(255,255,255,.25)" stroke-width=".6"/>`
		+ `<path d="${ lit }" fill="${ MOON }"/></svg>`;

}

const cloud = ( fill, dx = 0, dy = 0, s = 1 ) => `<path transform="translate(${ dx } ${ dy }) scale(${ s })" fill="${ fill }" d="M -6 3 a 3 3 0 0 1 0.5 -6 a 4.2 4.2 0 0 1 8 -0.6 a 3.1 3.1 0 0 1 3.5 6.6 Z"/>`;
const sun = ( dx = 0, dy = 0, s = 1 ) => {

	let rays = '';
	for ( let i = 0; i < 8; i ++ ) { const a = i * Math.PI / 4, x = Math.cos( a ), y = Math.sin( a ); rays += `<line x1="${ ( x * 5.2 ).toFixed( 2 ) }" y1="${ ( y * 5.2 ).toFixed( 2 ) }" x2="${ ( x * 7 ).toFixed( 2 ) }" y2="${ ( y * 7 ).toFixed( 2 ) }"/>`; }
	return `<g transform="translate(${ dx } ${ dy }) scale(${ s })"><circle r="3.6" fill="${ SUN }"/><g stroke="${ SUN }" stroke-width="1.4" stroke-linecap="round">${ rays }</g></g>`;

};
const stars = `<g fill="${ MOON }"><path d="M -3 -3 l .9 2.1 2.1 .9 -2.1 .9 -.9 2.1 -.9 -2.1 -2.1 -.9 2.1 -.9 Z"/><circle cx="4" cy="-5" r=".9"/><circle cx="5" cy="3" r="1.1"/><circle cx="-5" cy="5" r=".7"/></g>`;
const drops = `<g stroke="${ RAIN }" stroke-width="1.3" stroke-linecap="round"><line x1="-3" y1="5" x2="-4" y2="7.6"/><line x1="0.5" y1="5" x2="-0.5" y2="7.6"/><line x1="4" y1="5" x2="3" y2="7.6"/></g>`;
const flakes = `<g fill="#ffffff"><circle cx="-3.6" cy="5.4" r="1"/><circle cx="0.2" cy="7.4" r="1"/><circle cx="3.6" cy="5.4" r="1"/></g>`;
const bolt = `<path fill="${ BOLT }" d="M 0.8 3.2 L -2.2 7.4 L 0 7.4 L -1.2 10 L 2.6 5.6 L 0.4 5.6 L 1.8 3.2 Z"/>`;
const fogLines = `<g stroke="${ CLOUD }" stroke-width="1.4" stroke-linecap="round" opacity=".9"><line x1="-7" y1="-2" x2="5" y2="-2"/><line x1="-5" y1="1.5" x2="7" y2="1.5"/><line x1="-7" y1="5" x2="4" y2="5"/></g>`;

// the weather's icon: clear (the sun by day, stars by night), cloudy (the sun or stars behind a cloud), overcast,
// rain, snow (rain where it's cold), storm, fog
export function weatherSvg( weather, night, foggy ) {

	const body = foggy && ( weather === 'clear' || weather === 'cloudy' ) ? `${ night ? '' : sun( 2, -3, 0.6 ) }${ fogLines }`
		: weather === 'clear' ? ( night ? stars : sun() )
		: weather === 'cloudy' ? `${ night ? `<g transform="translate(2 -3) scale(.8)">${ stars }</g>` : sun( 2.5, - 2.5, 0.75 ) }${ cloud( CLOUD, - 0.5, 1.5, 0.9 ) }`
		: weather === 'overcast' ? `${ cloud( CLOUD_DARK, 2, - 2.5, 0.75 ) }${ cloud( CLOUD, - 0.5, 1.2 ) }`
		: weather === 'rain' ? `${ cloud( CLOUD_DARK, 0, - 1.5 ) }${ drops }`
		: weather === 'snow' ? `${ cloud( CLOUD_DARK, 0, - 1.5 ) }${ flakes }`
		: `${ cloud( '#6f7b8a', 0, - 2 ) }${ bolt }`;
	return `<svg viewBox="-9 -9 18 18" width="18" height="18">${ body }</svg>`;

}

const NAMES = { clear: 'Clear', cloudy: 'Cloudy', overcast: 'Overcast', rain: 'Rain', snow: 'Snow', storm: 'Thunderstorm' };

export function createSkybar( parent ) {

	const el = document.createElement( 'div' );
	el.className = 'skybar';
	el.innerHTML = '<span class="moon"></span><span class="wx"></span><span class="clock"></span>';
	parent.appendChild( el );
	const moon = el.querySelector( '.moon' ), wx = el.querySelector( '.wx' ), clock = el.querySelector( '.clock' );
	let lastMoon = '', lastWx = '', lastClock = '', lastTitle = '';

	// s: { moonAge, phase (its name), weather, night, foggy, time ('06:42') }
	const update = ( s ) => {

		const m = ( Math.round( s.moonAge * 48 ) / 48 ) % 1; // (redrawn in 48 steps a month)
		const mk = String( m );
		if ( mk !== lastMoon ) { moon.innerHTML = moonSvg( m ); lastMoon = mk; }
		const wk = `${ s.weather } ${ s.night } ${ s.foggy }`;
		if ( wk !== lastWx ) { wx.innerHTML = weatherSvg( s.weather, s.night, s.foggy ); lastWx = wk; }
		if ( s.time !== lastClock ) { clock.textContent = s.time; lastClock = s.time; }
		const title = `${ s.phase[ 0 ].toUpperCase() + s.phase.slice( 1 ) } · ${ s.foggy && ( s.weather === 'clear' || s.weather === 'cloudy' ) ? 'Fog' : NAMES[ s.weather ] } · ${ s.time }`;
		if ( title !== lastTitle ) { el.title = title; moon.title = s.phase; lastTitle = title; }

	};

	return { el, update };

}
