// Levels, experience and attributes: mine, kept on my machine and in my save (save.js), as what I carry is.
// Experience comes from the creatures I help defeat (npcs.js: a kill's event names everyone who hurt it); each level
// gives POINTS attribute points, spent in the character page (inventory.js) on what the attributes raise (stats).
//
//   const pr = createProgress()
//   pr.level, pr.xp (into this level), pr.need (to the next), pr.points (unspent), pr.attrs { vitality, … }
//   pr.gain( xp )        → levels gained (0 …)
//   pr.spend( attr )     one point into attr: false if none left, or it's at its cap
//   pr.stats             what the attributes make of her (below: STATS)
//   pr.toJSON() / pr.load( data ), pr.onChange

export const ATTRS = {
	vitality: { name: 'Vitality', icon: '❤️', desc: '+10 max health' },
	strength: { name: 'Strength', icon: '💪', desc: '+5% damage with blades, fists and greatsword skills' },
	stamina: { name: 'Stamina', icon: '🔋', desc: '+8 max stamina, +3% stamina regen' },
	mana: { name: 'Mana', icon: '💧', desc: '+10 max mana, +4% mana regen, +3% spell damage' },
	agility: { name: 'Agility', icon: '🪶', desc: '+2% move speed and jump, +4% dodge roll distance' }
};
export const POINTS = 3; // (a level's)
export const CAP = 30; // (points in one attribute)
export const MAX_LEVEL = 60;

/** experience from one level to the next */
export const xpToNext = ( level ) => Math.round( 50 * level ** 1.6 );
/** a creature's worth (npcs.js SLIME_KINDS hp, its size): its hit points, halved */
export const xpFor = ( hp ) => Math.max( 5, Math.round( hp * 0.5 ) );

/** what the attributes make of her */
export function statsOf( A ) {

	return {
		hpMax: 100 + 10 * A.vitality,
		stMax: 100 + 8 * A.stamina, stRegen: 1 + 0.03 * A.stamina,
		mpMax: 100 + 10 * A.mana, mpRegen: 1 + 0.04 * A.mana, spell: 1 + 0.03 * A.mana,
		melee: 1 + 0.05 * A.strength,
		speed: 1 + 0.02 * A.agility, jump: 1 + 0.02 * A.agility, roll: 1 + 0.04 * A.agility
	};

}

export function createProgress() {

	const zero = () => Object.fromEntries( Object.keys( ATTRS ).map( ( k ) => [ k, 0 ] ) );
	const pr = {
		level: 1, xp: 0, points: 0, attrs: zero(), onChange: null,
		get need() { return xpToNext( pr.level ); },
		get stats() { return statsOf( pr.attrs ); },
		gain( xp ) {

			if ( ! ( xp > 0 ) || pr.level >= MAX_LEVEL ) return 0;
			pr.xp += Math.round( xp );
			let up = 0;
			while ( pr.level < MAX_LEVEL && pr.xp >= pr.need ) { pr.xp -= pr.need; pr.level ++; pr.points += POINTS; up ++; }
			if ( pr.level >= MAX_LEVEL ) pr.xp = 0;
			pr.onChange?.( { up } );
			return up;

		},
		spend( attr ) {

			if ( ! ( attr in ATTRS ) || pr.points <= 0 || pr.attrs[ attr ] >= CAP ) return false;
			pr.attrs[ attr ] ++; pr.points --;
			pr.onChange?.( { up: 0 } );
			return true;

		},
		/** every point back to spend again */
		respec() { pr.points += Object.values( pr.attrs ).reduce( ( a, b ) => a + b, 0 ); pr.attrs = zero(); pr.onChange?.( { up: 0 } ); },
		toJSON: () => ( { level: pr.level, xp: pr.xp, points: pr.points, attrs: { ...pr.attrs } } ),
		load( d ) {

			const ok = ( n, lo, hi ) => Number.isFinite( n ) ? Math.min( hi, Math.max( lo, Math.round( n ) ) ) : lo;
			pr.level = ok( d?.level, 1, MAX_LEVEL ); pr.xp = ok( d?.xp, 0, 1e9 ); pr.points = ok( d?.points, 0, MAX_LEVEL * POINTS );
			pr.attrs = zero();
			for ( const k of Object.keys( ATTRS ) ) pr.attrs[ k ] = ok( d?.attrs?.[ k ], 0, CAP );
			pr.onChange?.( { up: 0 } );

		}
	};
	return pr;

}
