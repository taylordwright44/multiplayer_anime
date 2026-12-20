// Hit points, stamina and mana: mine, kept here on my machine (what hurts me is decided here too: game.js), and their bars.
//
//   const vitals = createVitals()
//   vitals.use( cost )        a move that costs stamina: false (and nothing spent) when out of breath
//   vitals.drain( rate, dt )  stamina spent over time (running, climbing)
//   vitals.damage( n )        hit points lost (the red flash); at none, down (vitals.down: s until back up)
//   vitals.update( dt, { blocking } )   regaining both; the bars
//   vitals.hp, max, st, stMax, exhausted (out of breath: no running, rolling or attacking until it's back to RECOVER)
//   vitals.useMana( cost )    a spell or a skill: false (and nothing spent) if there isn't enough
//   vitals.mp, mpMax          mana: spells and skills (skills.js); back at MANA_REGEN/s once none's been spent a while
//   vitals.setStats( stats )  the maxima and regen from her attributes (progress.js statsOf)
//   vitals.setLevel( level, frac )   the level and the way to the next, under the bars
//
// Balance: 100 of each. Stamina comes back at REGEN/s once nothing's spent it for REGEN_DELAY (slower behind a
// guard); hit points slowly, once nothing's hurt me for HEAL_DELAY.

export const COST = {
	run: 7, climb: 5, climbHold: 1.5, // (per second)
	jump: 6, roll: 20, punch: 5, sword: 10, greatsword: 16, plunge: 24, blockPerDmg: 1.5,
	magic: 0, nova: 0 // (magic: mana — skills.js)
};
const REGEN = 30, REGEN_DELAY = 0.9, REGEN_BLOCK = 0.35, RECOVER = 35;
const HEAL = 1.5, HEAL_DELAY = 8;
const MANA_REGEN = 9, MANA_DELAY = 1.2;
export const DOWN_TIME = 6; // (s from dying to being back up, at the spawn: the death clip, then a fade)

export function createVitals() {

	const el = document.createElement( 'div' );
	el.id = 'vitals';
	el.innerHTML = `<div class="bar hp"><i></i><b></b><span></span></div><div class="bar st"><i></i></div><div class="bar mp"><i></i></div><div class="lvl"><span></span><div class="bar xp"><i></i></div></div>`;
	el.hidden = true; // (until the game's running: the first update)
	document.body.appendChild( el );
	const hurtEl = document.createElement( 'div' );
	hurtEl.id = 'hurt';
	document.body.appendChild( hurtEl );
	const downEl = document.createElement( 'div' );
	downEl.id = 'downed';
	downEl.innerHTML = '<div>You died</div><small></small>';
	const fadeEl = document.createElement( 'div' );
	fadeEl.id = 'deathfade';
	document.body.appendChild( fadeEl );
	document.body.appendChild( downEl );
	const mpBar = el.querySelector( '.mp i' ), mpWrap = el.querySelector( '.mp' ), lvText = el.querySelector( '.lvl span' ), xpBar = el.querySelector( '.xp i' );
	let stRegen = 1, mpRegen = 1, manaAt = - 99, poorT = 0;
	const hpBar = el.querySelector( '.hp i' ), hpLag = el.querySelector( '.hp b' ), hpText = el.querySelector( '.hp span' ), stBar = el.querySelector( '.st i' ), stWrap = el.querySelector( '.st' );

	let usedAt = - 99, hurtAt = - 99, lag = 100, full = 0, flash = 0;
	const now = () => performance.now() / 1000;
	const v = {
		hp: 100, max: 100, st: 100, stMax: 100, mp: 100, mpMax: 100, exhausted: false, down: 0,

		useMana( cost ) {

			if ( v.down > 0 ) return false;
			if ( v.mp < cost ) { poorT = 0.5; return false; } // (the bar flashes: not enough)
			v.mp -= cost; manaAt = now();
			return true;

		},
		setStats( S ) {

			const k = ( x, a, b ) => b > 0 ? x * a / b : a;
			v.hp = Math.min( S.hpMax, k( v.hp, S.hpMax, v.max ) ); v.max = S.hpMax; lag = Math.min( lag, v.max );
			v.st = Math.min( S.stMax, k( v.st, S.stMax, v.stMax ) ); v.stMax = S.stMax;
			v.mp = Math.min( S.mpMax, k( v.mp, S.mpMax, v.mpMax ) ); v.mpMax = S.mpMax;
			stRegen = S.stRegen; mpRegen = S.mpRegen;
			// (the bars as long as what they hold: a little, up to half again)
			el.style.setProperty( '--hpw', Math.min( 1.5, v.max / 100 ) ); el.style.setProperty( '--stw', Math.min( 1.5, v.stMax / 100 ) ); el.style.setProperty( '--mpw', Math.min( 1.5, v.mpMax / 100 ) );

		},
		setLevel( level, frac ) { lvText.textContent = 'Lv ' + level; xpBar.style.width = ( 100 * Math.min( 1, Math.max( 0, frac ) ) ).toFixed( 1 ) + '%'; },

		use( cost ) {

			if ( v.exhausted || v.down > 0 || v.st <= 0 ) return false;
			v.st = Math.max( 0, v.st - cost );
			usedAt = now();
			if ( v.st <= 0 ) v.exhausted = true;
			return true;

		},
		drain( rate, dt ) {

			if ( rate <= 0 ) return;
			v.st = Math.max( 0, v.st - rate * dt );
			usedAt = now();
			if ( v.st <= 0 ) v.exhausted = true;

		},
		// (a blow taken on the guard: what it costs, all there is if that's less; how much of it wasn't covered, 0 … 1)
		spend( n ) {

			const got = Math.min( v.st, n );
			v.st -= got;
			usedAt = now();
			if ( v.st <= 0 ) v.exhausted = true;
			return n > 0 ? ( n - got ) / n : 0;

		},
		damage( n ) {

			if ( v.down > 0 || n <= 0 ) return;
			v.hp = Math.max( 0, v.hp - n );
			hurtAt = now();
			flash = Math.min( 1, 0.35 + n / 40 );
			if ( v.hp <= 0 ) v.down = DOWN_TIME;

		},
		revive() { v.hp = v.max; v.st = v.stMax; v.mp = v.mpMax; v.exhausted = false; v.down = 0; lag = v.max; },

		update( dt, { blocking = false, resting = false } = {} ) {

			if ( el.hidden && ! v.held ) el.hidden = false;
			const t = now();
			if ( v.down > 0 ) v.down = Math.max( 0, v.down - dt );
			else {

				if ( t - usedAt > REGEN_DELAY ) v.st = Math.min( v.stMax, v.st + REGEN * stRegen * ( blocking ? REGEN_BLOCK : 1 ) * dt );
				if ( t - manaAt > MANA_DELAY ) v.mp = Math.min( v.mpMax, v.mp + MANA_REGEN * mpRegen * ( resting ? 3 : 1 ) * dt );
				if ( v.exhausted && v.st >= RECOVER ) v.exhausted = false;
				// (resting by the fire: at once, and four times as fast)
				if ( t - hurtAt > HEAL_DELAY || resting ) v.hp = Math.min( v.max, v.hp + HEAL * ( resting ? 4 : 1 ) * dt );

			}
			// the bars: hit points (what was lost lingers a moment, then drains), stamina (hidden a while after it's full)
			lag = t - hurtAt > 0.6 ? Math.max( v.hp, lag - 60 * dt ) : Math.max( lag, v.hp );
			hpBar.style.width = ( 100 * v.hp / v.max ).toFixed( 1 ) + '%';
			hpLag.style.width = ( 100 * lag / v.max ).toFixed( 1 ) + '%';
			hpText.textContent = Math.ceil( v.hp );
			stBar.style.width = ( 100 * v.st / v.stMax ).toFixed( 1 ) + '%';
			mpBar.style.width = ( 100 * v.mp / v.mpMax ).toFixed( 1 ) + '%';
			poorT = Math.max( 0, poorT - dt ); mpWrap.classList.toggle( 'out', poorT > 0 );
			full = v.st >= v.stMax ? full + dt : 0;
			stWrap.classList.toggle( 'out', v.exhausted );
			el.classList.toggle( 'low', v.hp / v.max < 0.3 );
			flash = Math.max( 0, flash - dt * 1.6 );
			hurtEl.style.opacity = Math.max( flash, v.down > 0 ? 0.8 : 0 ).toFixed( 3 );
			downEl.classList.toggle( 'on', v.down > 0 );
			if ( v.down > 0 ) downEl.querySelector( 'small' ).textContent = `respawning in ${ Math.ceil( v.down ) }…`;
			// (the last moments: to black, and back from it at the spawn)
			fadeEl.style.opacity = v.down > 0 ? Math.min( 1, Math.max( 0, ( 1.4 - v.down ) / 0.9 ) ).toFixed( 3 ) : Math.max( 0, Number( fadeEl.style.opacity || 0 ) - dt * 1.5 ).toFixed( 3 );

		},
		show( on ) { v.held = ! on; el.hidden = ! on; }
	};
	return v;

}
