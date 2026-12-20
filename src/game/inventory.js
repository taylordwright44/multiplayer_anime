// The player's inventory: what she carries (logs from trees, stone from rocks), each player their own — kept on their
// own machine, as their hit points are, and in their save (save.js). The building costs come out of it.
//
//   const inv = createInventory()
//   inv.add( item, n )            picked up: shown as a "+n" by the bottom left
//   inv.has( cost ) / inv.take( cost )   cost: { item: n, … } (take: false, and nothing taken, if short)
//   inv.count( item ), inv.items (Map), inv.toJSON() / inv.load( data )
//   inv.toggle( on, tab ) / inv.open, inv.tab   the book (I: items, K: skills): four pages — Items (a grid of what she
//                                  has), Equipment (her slots: armour and clothes, to come), Skills (every skill by
//                                  weapon: which are on the wheel), Character (level, experience, attributes)
//   inv.onChange                   called after any change (the build bar's costs, the save)
//   inv.onToggle( open )           the book opened or closed (game.js frees the mouse for it)
//   inv.refresh()                  the open page drawn again (progress or skills changed)

export const ITEMS = {
	log: { name: 'Log', icon: '🪵' },
	stone: { name: 'Stone', icon: '🪨' }
};
const STACK = 999, SLOTS = 24;

const css = `
#pickups { position: fixed; left: calc(16px + env(safe-area-inset-left)); bottom: 120px; z-index: 5; display: flex; flex-direction: column-reverse; gap: 4px; pointer-events: none; }
#pickups .pick { font: 600 15px system-ui, sans-serif; color: #fffdf4; text-shadow: 0 1px 3px rgba(0,0,0,.7); background: rgba(18, 26, 32, .55);
	border-left: 3px solid #ffd25a; border-radius: 4px; padding: 4px 10px 4px 8px; animation: pick-in .18s ease-out; transition: opacity .5s; }
#pickups .pick.out { opacity: 0; }
#pickups .pick b { color: #ffd25a; margin-right: 4px; }
@keyframes pick-in { from { transform: translateX(-14px); opacity: 0; } }
#inventory { position: fixed; left: 50%; top: 50%; transform: translate(-50%, -50%); z-index: 9; width: min(480px, calc(100vw - 24px)); max-height: calc(100vh - 40px); overflow-y: auto;
	background: rgba(22, 32, 40, .94); border: 1px solid rgba(255,255,255,.16); border-radius: 16px; padding: 16px 18px 14px; color: #fffdf4;
	font: 14px system-ui, sans-serif; box-shadow: 0 20px 60px rgba(0,0,0,.5); user-select: none; -webkit-user-select: none; }
#inventory[hidden] { display: none; }
#inventory h2 { margin: 0 0 12px; font-size: 19px; display: flex; justify-content: space-between; align-items: baseline; }
#inventory h2 small { font: 500 12px system-ui, sans-serif; opacity: .6; }
#inventory .grid { display: grid; grid-template-columns: repeat(6, 1fr); gap: 6px; }
#inventory .slot { aspect-ratio: 1; border-radius: 9px; background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.1); position: relative;
	display: flex; align-items: center; justify-content: center; font-size: 28px; }
#inventory .slot.full { background: rgba(255, 210, 90, .12); border-color: rgba(255, 210, 90, .45); }
#inventory .slot span { position: absolute; right: 5px; bottom: 2px; font: 700 12px system-ui, sans-serif; text-shadow: 0 1px 2px #000; }
#inventory .slot[title]:hover { border-color: #ffd25a; }
#inventory .hint { margin-top: 10px; font-size: 12px; opacity: .6; }
#inventory .tabs { display: flex; gap: 4px; margin: -2px 0 12px; border-bottom: 1px solid rgba(255,255,255,.12); }
#inventory .tabs button { flex: 1; background: none; border: 0; border-bottom: 2px solid transparent; color: #fffdf4; opacity: .6; font: 600 13px system-ui, sans-serif;
	padding: 6px 4px 7px; cursor: pointer; position: relative; }
#inventory .tabs button:hover { opacity: .9; }
#inventory .tabs button.on { opacity: 1; border-bottom-color: #ffd25a; }
#inventory .tabs button .dot { position: absolute; top: 3px; right: 8px; width: 7px; height: 7px; border-radius: 50%; background: #ffd25a; }
#inventory .equip { display: grid; grid-template-columns: 1fr 120px 1fr; gap: 8px; align-items: center; }
#inventory .equip .col { display: flex; flex-direction: column; gap: 8px; }
#inventory .equip .slot { aspect-ratio: auto; height: 54px; flex-direction: column; font-size: 22px; opacity: .55; }
#inventory .equip .slot small { font: 500 10px system-ui, sans-serif; opacity: .8; margin-top: 2px; }
#inventory .equip .doll { text-align: center; font-size: 74px; opacity: .3; }
#inventory .book h3 { margin: 12px 0 6px; font-size: 13px; text-transform: uppercase; letter-spacing: .06em; opacity: .7; display: flex; justify-content: space-between; }
#inventory .book h3:first-child { margin-top: 0; }
#inventory .book h3 small { text-transform: none; letter-spacing: 0; font-weight: 500; }
#inventory .skill { display: grid; grid-template-columns: 42px 1fr auto; gap: 10px; align-items: center; padding: 7px 8px; border-radius: 10px;
	background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.08); margin-bottom: 6px; }
#inventory .skill .ic { font-size: 26px; text-align: center; }
#inventory .skill b { display: block; font-size: 14px; }
#inventory .skill p { margin: 2px 0 0; font-size: 12px; opacity: .75; line-height: 1.3; }
#inventory .skill .cost { font-size: 11px; opacity: .8; margin-top: 3px; }
#inventory .skill .cost span { margin-right: 10px; }
#inventory .skill.locked { opacity: .45; }
#inventory .skill.sel { border-color: rgba(255, 210, 90, .6); }
#inventory .skill label { font-size: 11px; display: flex; flex-direction: column; align-items: center; gap: 3px; cursor: pointer; opacity: .85; }
#inventory .skill input { width: 18px; height: 18px; accent-color: #ffd25a; cursor: pointer; }
#inventory .none { font-size: 12px; opacity: .5; padding: 2px 4px 6px; }
#inventory .char .lv { display: flex; align-items: baseline; gap: 10px; }
#inventory .char .lv b { font-size: 28px; color: #ffd25a; }
#inventory .xpbar { height: 10px; border-radius: 5px; background: rgba(255,255,255,.1); overflow: hidden; margin: 6px 0 2px; }
#inventory .xpbar i { display: block; height: 100%; background: linear-gradient(90deg, #b48cff, #ffd25a); }
#inventory .char .pts { margin: 10px 0 8px; font-size: 13px; }
#inventory .char .pts b { color: #ffd25a; }
#inventory .attr { display: grid; grid-template-columns: 30px 1fr 34px 30px; gap: 8px; align-items: center; padding: 6px 4px; border-bottom: 1px solid rgba(255,255,255,.07); }
#inventory .attr .ic { font-size: 20px; text-align: center; }
#inventory .attr p { margin: 1px 0 0; font-size: 11px; opacity: .65; }
#inventory .attr .n { font: 700 16px system-ui, sans-serif; text-align: right; }
#inventory .attr button { width: 28px; height: 28px; border-radius: 8px; border: 1px solid rgba(255, 210, 90, .6); background: rgba(255, 210, 90, .15); color: #ffd25a;
	font: 700 18px system-ui, sans-serif; cursor: pointer; padding: 0; }
#inventory .attr button:disabled { opacity: .25; cursor: default; }
#inventory .derived { display: grid; grid-template-columns: 1fr 1fr; gap: 3px 16px; margin-top: 10px; font-size: 12px; opacity: .8; }
#inventory .derived span b { float: right; font-weight: 600; }
`;

import { ATTRS, CAP } from './progress.js';
import { SKILLS, WEAPON_NAMES } from './skills.js';

export function createInventory( { progress = null, skills = null } = {} ) {

	const style = document.createElement( 'style' );
	style.textContent = css;
	document.head.append( style );
	const items = new Map();
	const inv = { items, onChange: null, onToggle: null, get open() { return ! panel.hidden; }, get tab() { return tab; } };

	// ---- the "+n" popups (bottom left): a same item picked up again soon adds to its line
	const picks = document.createElement( 'div' );
	picks.id = 'pickups';
	document.body.append( picks );
	const lines = new Map(); // item → { el, n, timer }
	const pop = ( item, n ) => {

		const d = ITEMS[ item ] ?? { name: item, icon: '❔' };
		let L = lines.get( item );
		if ( ! L ) {

			const el = document.createElement( 'div' );
			el.className = 'pick';
			picks.prepend( el );
			L = { el, n: 0, timer: 0 };
			lines.set( item, L );
			while ( picks.children.length > 5 ) picks.lastChild.remove();

		}
		L.n += n;
		L.el.classList.remove( 'out' );
		L.el.innerHTML = '';
		const b = document.createElement( 'b' );
		b.textContent = `${ L.n > 0 ? '+' : '' }${ L.n }`;
		L.el.append( b, `${ d.icon } ${ d.name }` );
		clearTimeout( L.timer );
		L.timer = setTimeout( () => { L.el.classList.add( 'out' ); setTimeout( () => { if ( lines.get( item ) === L ) { L.el.remove(); lines.delete( item ); } }, 500 ); }, 2200 );

	};

	// ---- the book (I, K): its tabs, and the page shown
	const TABS = [ [ 'items', 'Items' ], [ 'equip', 'Equipment' ], [ 'skills', 'Skills' ], [ 'char', 'Character' ] ];
	let tab = 'items';
	const panel = document.createElement( 'div' );
	panel.id = 'inventory';
	panel.hidden = true;
	panel.innerHTML = `<h2>Inventory <small>I items · K skills · Esc close</small></h2><div class="tabs">${ TABS.map( ( [ k, n ] ) => `<button data-tab="${ k }">${ n }</button>` ).join( '' ) }</div><div class="page"></div>`;
	document.body.append( panel );
	for ( const t of [ 'pointerdown', 'mousedown', 'click' ] ) panel.addEventListener( t, ( e ) => e.stopPropagation() ); // (not the game's: no swing, no pointer lock)
	const page = panel.querySelector( '.page' );
	panel.querySelector( '.tabs' ).addEventListener( 'click', ( e ) => { const b = e.target.closest( 'button[data-tab]' ); if ( b ) { tab = b.dataset.tab; draw(); } } );
	const el = ( tag, cls, text ) => { const e = document.createElement( tag ); if ( cls ) e.className = cls; if ( text != null ) e.textContent = text; return e; };

	const pages = {

		items() {

			const grid = el( 'div', 'grid' );
			const list = [ ...items ].filter( ( [ , n ] ) => n > 0 );
			for ( let i = 0; i < SLOTS; i ++ ) {

				const s = el( 'div', 'slot' );
				const e = list[ i ];
				if ( e ) {

					const d = ITEMS[ e[ 0 ] ] ?? { name: e[ 0 ], icon: '❔' };
					s.classList.add( 'full' );
					s.title = `${ d.name } × ${ e[ 1 ] }`;
					s.textContent = d.icon;
					s.append( el( 'span', '', e[ 1 ] ) );

				}
				grid.append( s );

			}
			page.append( grid, el( 'div', 'hint', 'Cut trees for logs and smash rocks for stone (hit them with anything). Build with B.' ) );

		},

		// (the slots armour and clothes will go in: shown, empty, for now)
		equip() {

			const slot = ( icon, name ) => { const s = el( 'div', 'slot' ); s.title = `${ name } (empty)`; s.append( icon, el( 'small', '', name ) ); return s; };
			const L = el( 'div', 'col' ), R = el( 'div', 'col' );
			L.append( slot( '🪖', 'Head' ), slot( '👕', 'Chest' ), slot( '🧤', 'Hands' ), slot( '👖', 'Legs' ) );
			R.append( slot( '🧣', 'Back' ), slot( '📿', 'Neck' ), slot( '💍', 'Ring' ), slot( '🥾', 'Feet' ) );
			const box = el( 'div', 'equip' );
			box.append( L, el( 'div', 'doll', '🧍' ), R );
			page.append( box, el( 'div', 'hint', 'Armour and clothes are coming: these slots will hold them.' ) );

		},

		// (the skills book: each weapon's skills, which are learnt, which are on the wheel)
		skills() {

			const box = el( 'div', 'book' );
			const lv = progress?.level ?? 1;
			for ( const w of Object.keys( WEAPON_NAMES ) ) {

				const ids = Object.keys( SKILLS ).filter( ( id ) => SKILLS[ id ].weapon === w );
				const h = el( 'h3', '', WEAPON_NAMES[ w ] );
				h.append( el( 'small', '', ids.length ? ( w === 'magic' ? 'scroll to pick · click casts' : 'scroll to pick · F uses' ) : '' ) );
				box.append( h );
				if ( ! ids.length ) { box.append( el( 'div', 'none', 'No skills yet.' ) ); continue; }
				for ( const id of ids ) {

					const S = SKILLS[ id ], locked = S.level > lv;
					const row = el( 'div', 'skill' + ( locked ? ' locked' : '' ) + ( skills?.current( w ) === id ? ' sel' : '' ) );
					const mid = el( 'div' );
					mid.append( el( 'b', '', S.name ), el( 'p', '', S.desc ) );
					const cost = el( 'div', 'cost' );
					cost.append( el( 'span', '', `💧 ${ S.mana } mana${ S.nova ? ` (the nova ${ S.nova })` : '' }` ) );
					if ( S.cd ) cost.append( el( 'span', '', `⏱ ${ S.cd } s` ) );
					if ( locked ) cost.append( el( 'span', '', `🔒 level ${ S.level }` ) );
					mid.append( cost );
					const lab = el( 'label', '', '' );
					const box2 = Object.assign( document.createElement( 'input' ), { type: 'checkbox', checked: skills?.isActive( id ) ?? true, disabled: locked } );
					box2.addEventListener( 'change', () => { skills?.setActive( id, box2.checked ); draw(); } );
					lab.append( box2, 'on wheel' );
					lab.title = 'On the mouse wheel: scrolled through while you hold this weapon';
					row.append( el( 'div', 'ic', S.icon ), mid, lab );
					box.append( row );

				}

			}
			page.append( box, el( 'div', 'hint', 'Mouse wheel scrolls through the skills of the weapon you hold. New skills unlock as you level up.' ) );

		},

		// (level, experience, the attributes and what they come to)
		char() {

			if ( ! progress ) return;
			const P = progress, box = el( 'div', 'char' );
			const lv = el( 'div', 'lv' );
			lv.append( 'Level ', el( 'b', '', P.level ), el( 'span', '', P.level >= 60 ? 'max' : `${ P.xp } / ${ P.need } XP` ) );
			const bar = el( 'div', 'xpbar' ), fill = el( 'i' );
			fill.style.width = ( 100 * Math.min( 1, P.xp / P.need ) ).toFixed( 1 ) + '%';
			bar.append( fill );
			const pts = el( 'div', 'pts' );
			pts.append( 'Attribute points to spend: ', el( 'b', '', P.points ) );
			box.append( lv, bar, el( 'div', 'hint', 'Defeat monsters for experience. Each level gives 3 attribute points.' ), pts );
			for ( const [ k, A ] of Object.entries( ATTRS ) ) {

				const row = el( 'div', 'attr' ), mid = el( 'div' );
				mid.append( el( 'b', '', A.name ), el( 'p', '', A.desc + ' per point' ) );
				const plus = el( 'button', '', '+' );
				plus.disabled = P.points <= 0 || P.attrs[ k ] >= CAP;
				plus.title = `Spend a point on ${ A.name }`;
				plus.addEventListener( 'click', () => { if ( P.spend( k ) ) draw(); } );
				row.append( el( 'div', 'ic', A.icon ), mid, el( 'div', 'n', P.attrs[ k ] ), plus );
				box.append( row );

			}
			const S = P.stats, d = el( 'div', 'derived' );
			const stat = ( n, v ) => { const s = el( 'span', '', n ); s.append( el( 'b', '', v ) ); d.append( s ); };
			const pc = ( x ) => `${ x >= 1 ? '+' : '' }${ Math.round( ( x - 1 ) * 100 ) }%`;
			stat( 'Health', S.hpMax ); stat( 'Stamina', S.stMax ); stat( 'Mana', S.mpMax ); stat( 'Melee damage', pc( S.melee ) );
			stat( 'Spell damage', pc( S.spell ) ); stat( 'Move speed', pc( S.speed ) ); stat( 'Jump', pc( S.jump ) ); stat( 'Roll distance', pc( S.roll ) );
			box.append( d );
			page.append( box );

		}

	};
	const draw = () => {

		if ( panel.hidden ) return;
		for ( const b of panel.querySelectorAll( '.tabs button' ) ) {

			b.classList.toggle( 'on', b.dataset.tab === tab );
			b.querySelector( '.dot' )?.remove();
			if ( b.dataset.tab === 'char' && progress?.points > 0 ) b.append( el( 'i', 'dot' ) );

		}
		page.replaceChildren();
		pages[ tab ]();

	};
	inv.refresh = draw;

	const changed = () => { draw(); inv.onChange?.(); };
	inv.count = ( item ) => items.get( item ) ?? 0;
	inv.add = ( item, n = 1, quiet = false ) => {

		if ( ! ( n > 0 ) || ! ITEMS[ item ] ) return;
		items.set( item, Math.min( STACK, inv.count( item ) + Math.round( n ) ) );
		if ( ! quiet ) pop( item, Math.round( n ) );
		changed();

	};
	inv.has = ( cost ) => Object.entries( cost ?? {} ).every( ( [ k, v ] ) => inv.count( k ) >= v );
	inv.take = ( cost ) => {

		if ( ! inv.has( cost ) ) return false;
		for ( const [ k, v ] of Object.entries( cost ) ) items.set( k, inv.count( k ) - v );
		changed();
		return true;

	};
	inv.toggle = ( on = panel.hidden, which = null ) => {

		if ( which ) tab = which;
		const was = ! panel.hidden;
		panel.hidden = ! on; draw();
		if ( was !== on ) inv.onToggle?.( on );
		return on;

	};
	inv.toJSON = () => Object.fromEntries( [ ...items ].filter( ( [ , n ] ) => n > 0 ) );
	inv.load = ( data ) => {

		items.clear();
		for ( const [ k, v ] of Object.entries( data ?? {} ) ) if ( ITEMS[ k ] && Number.isFinite( v ) && v > 0 ) items.set( k, Math.min( STACK, Math.round( v ) ) );
		changed();

	};
	return inv;

}
