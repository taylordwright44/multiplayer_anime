// Skills: what each weapon can do beyond its plain blows — magic's spells, the greatsword's spellblade arts — and
// which of them are on the wheel. Mine, kept on my machine and in my save. The mouse wheel scrolls through the
// skills of the weapon held (those learnt — her level: progress.js — and on the wheel: the skills book, inventory.js);
// magic casts the one picked with a click, the blades use theirs with F. What they do: game.js (useSkill, the
// blows) and skillfx.js (how they look). Mana pays for them all (vitals.js).
//
//   const sk = createSkills( { progress } )
//   sk.list( weapon )        the ids on the wheel for it, learnt
//   sk.current( weapon )     the one picked (or the first), null if none
//   sk.scroll( weapon, d )   the next (d > 0) or the one before
//   sk.isActive( id ) / sk.setActive( id, on )   on the wheel or not
//   sk.ready( id ) / sk.left( id ) / sk.used( id )   its cooldown
//   sk.update( weapon, mana, show )   the picked skill's box (bottom right): each frame
//   sk.toJSON() / sk.load( data ), sk.onChange

export const WEAPON_NAMES = { magic: 'Magic', greatsword: 'Greatsword', sword: 'Sword & shield', fists: 'Fists' };

// mana: what one use costs (telekinesis: to take hold; drain: each s held; throw: a throw); cd: s before it can be
// used again; level: when it's learnt; clip: which of the weapon's three attack clips it plays (character.js
// attackTiming: 0 … 2; null: its own way — game.js); keys: the box's key hint, when not the usual
export const SKILLS = {
	bolt: { weapon: 'magic', name: 'Arcane Bolt', icon: '✨', level: 1, mana: 8, cd: 0, clip: null,
		desc: 'A bolt every click, as fast as you like (one hand, then the other). Homes in on a locked-on target.' },
	nova: { weapon: 'magic', name: 'Arcane Nova', icon: '💥', level: 1, mana: 22, cd: 1.2, clip: 2,
		desc: 'A burst of force all around you: creatures, crates and balls thrown back.' },
	telekinesis: { weapon: 'magic', name: 'Telekinesis', icon: '🌀', level: 1, mana: 6, drain: 4, throw: 10, cd: 0, clip: null,
		keys: '<kbd>Click</kbd> grab / set down · <kbd>F</kbd> throw · <kbd>Wheel</kbd> nearer, further',
		desc: 'A beam that takes hold of a crate, a ball, a barrel — or a friend in their Rolling Orb — where you point: it follows your aim. Click again to set it down, F to throw it — hard enough to hurt.' },
	orb: { weapon: 'magic', name: 'Rolling Orb', icon: '🔮', level: 1, mana: 15, drain: 1, cd: 1, clip: null,
		keys: '<kbd>Click</kbd> in / out · <kbd>Space</kbd> jump · <kbd>Z</kbd> dash',
		desc: 'A ball of glass round you that rolls and bounces: steer it, roll down hills as fast as they take you, bounce off what you hit, skim across water — and no fall hurts you in it.' },
	lances: { weapon: 'magic', name: 'Ice Lances', icon: '❄️', level: 2, mana: 16, cd: 1.2, clip: 0,
		desc: 'Five shards of ice in a fan: deadly up close, a spray at range.' },
	thunder: { weapon: 'magic', name: 'Thunderstrike', icon: '⚡', level: 3, mana: 30, cd: 5, clip: 2,
		desc: 'Lightning strikes where you aim (right click), on your locked-on target, or ahead of you.' },
	fissure: { weapon: 'greatsword', name: 'Fissure', icon: '🌋', level: 1, mana: 30, cd: 7, clip: 2,
		desc: 'Drive the blade into the ground: it splits ahead of you, molten rock and slabs heaving up along the crack.' },
	crescent: { weapon: 'greatsword', name: 'Crescent Wave', icon: '🌙', level: 2, mana: 18, cd: 3, clip: 1,
		desc: 'A swing that throws a blade of light, cutting through everything in its way.' }
};

const css = `
#skillbox { position: fixed; right: calc(20px + env(safe-area-inset-right)); bottom: calc(96px + env(safe-area-inset-bottom)); z-index: 4; pointer-events: none;
	display: flex; align-items: center; gap: 10px; color: #fffdf4; font: 600 13px system-ui, sans-serif; text-shadow: 0 1px 2px rgba(0,0,0,.8); }
#skillbox[hidden] { display: none; }
#skillbox .side { display: flex; flex-direction: column; align-items: flex-end; gap: 3px; }
#skillbox .side .nm { font-size: 15px; }
#skillbox .side .ky { font: 500 11px system-ui, sans-serif; opacity: .75; }
#skillbox .side .ky kbd { font: 700 10px system-ui, sans-serif; background: rgba(255,255,255,.18); border-radius: 3px; padding: 0 4px; margin: 0 2px; }
#skillbox .stack { display: flex; flex-direction: column; align-items: center; gap: 4px; }
#skillbox .mini { width: 26px; height: 26px; border-radius: 7px; background: rgba(18, 26, 32, .55); border: 1px solid rgba(255,255,255,.15);
	display: flex; align-items: center; justify-content: center; font-size: 14px; opacity: .65; }
#skillbox .mini:empty { visibility: hidden; }
#skillbox .cur { width: 54px; height: 54px; border-radius: 12px; background: rgba(18, 26, 32, .7); border: 2px solid #ffd25a; position: relative; overflow: hidden;
	display: flex; align-items: center; justify-content: center; font-size: 30px; box-shadow: 0 2px 8px rgba(0,0,0,.5); }
#skillbox .cur .cd { position: absolute; inset: 0; background: conic-gradient(rgba(8, 10, 14, .72) var(--cd, 0%), transparent 0); }
#skillbox .cur .cd b { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font: 700 17px system-ui, sans-serif; }
#skillbox.poor .cur { border-color: #6b8cff; filter: saturate(.4); }
#skillbox.poor .side .ky { color: #9fb6ff; }
body.creating #skillbox { display: none; }
`;

export function createSkills( { progress = null } = {} ) {

	document.head.append( Object.assign( document.createElement( 'style' ), { textContent: css } ) );
	const off = new Set(); // (taken off the wheel in the book)
	const sel = {}; // weapon → id picked
	const readyAt = {}; // id → when it can be used again (page s)
	const now = () => performance.now() / 1000;
	const learnt = ( id ) => SKILLS[ id ].level <= ( progress?.level ?? 1 );

	const sk = {
		onChange: null,
		list: ( w ) => Object.keys( SKILLS ).filter( ( id ) => SKILLS[ id ].weapon === w && learnt( id ) && ! off.has( id ) ),
		current( w ) { const L = sk.list( w ); return L.includes( sel[ w ] ) ? sel[ w ] : L[ 0 ] ?? null; },
		scroll( w, d ) {

			const L = sk.list( w );
			if ( L.length < 2 ) return sk.current( w );
			const i = L.indexOf( sk.current( w ) );
			sel[ w ] = L[ ( i + ( d > 0 ? 1 : - 1 ) + L.length ) % L.length ];
			sk.onChange?.();
			return sel[ w ];

		},
		isActive: ( id ) => ! off.has( id ),
		setActive( id, on ) { if ( on ) off.delete( id ); else off.add( id ); sk.onChange?.(); },
		left: ( id ) => Math.max( 0, ( readyAt[ id ] ?? 0 ) - now() ),
		ready: ( id ) => sk.left( id ) <= 0,
		used( id ) { readyAt[ id ] = now() + ( SKILLS[ id ]?.cd ?? 0 ); },
		toJSON: () => ( { off: [ ...off ], sel: { ...sel } } ),
		load( d ) {

			off.clear();
			for ( const id of Array.isArray( d?.off ) ? d.off : [] ) if ( SKILLS[ id ] ) off.add( id );
			for ( const [ w, id ] of Object.entries( d?.sel ?? {} ) ) if ( SKILLS[ id ]?.weapon === w ) sel[ w ] = id;

		}
	};

	// ---- the picked skill's box (bottom right): the one before and after it above and below, its name, its key, its cooldown
	const box = document.createElement( 'div' );
	box.id = 'skillbox'; box.hidden = true;
	box.innerHTML = `<div class="side"><span class="nm"></span><span class="ky"></span></div><div class="stack"><div class="mini prev"></div><div class="cur"><span class="ic"></span><div class="cd"><b></b></div></div><div class="mini next"></div></div>`;
	document.body.append( box );
	const Q = ( s ) => box.querySelector( s );
	const nm = Q( '.nm' ), ky = Q( '.ky' ), ic = Q( '.ic' ), cd = Q( '.cd' ), cdT = Q( '.cd b' ), prev = Q( '.prev' ), next = Q( '.next' );
	let shown = '';
	sk.update = ( w, mana, show = true ) => {

		const id = show ? sk.current( w ) : null;
		box.hidden = ! id;
		if ( ! id ) { shown = ''; return; }
		const S = SKILLS[ id ], L = sk.list( w ), i = L.indexOf( id );
		const key = `${ id }|${ L.join() }`;
		if ( key !== shown ) {

			shown = key;
			ic.textContent = S.icon; nm.textContent = S.name;
			prev.textContent = L.length > 1 ? SKILLS[ L[ ( i - 1 + L.length ) % L.length ] ].icon : '';
			next.textContent = L.length > 2 ? SKILLS[ L[ ( i + 1 ) % L.length ] ].icon : '';
			ky.innerHTML = S.keys ? `${ S.keys } · ${ S.mana } mana` : `${ w === 'magic' ? '<kbd>Click</kbd>' : '<kbd>F</kbd>' } · ${ S.mana } mana${ L.length > 1 ? ' · <kbd>Wheel</kbd>' : '' }`;

		}
		const t = sk.left( id );
		cd.style.setProperty( '--cd', t > 0 ? ( 100 * t / S.cd ).toFixed( 1 ) + '%' : '0%' );
		cdT.textContent = t > 0 ? Math.ceil( t ) : '';
		box.classList.toggle( 'poor', mana < S.mana );

	};
	return sk;

}
