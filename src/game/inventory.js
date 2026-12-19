// The player's inventory: what she carries (logs from trees, stone from rocks), each player their own — kept on their
// own machine, as their hit points are, and in their save (save.js). The building costs come out of it.
//
//   const inv = createInventory()
//   inv.add( item, n )            picked up: shown as a "+n" by the bottom left
//   inv.has( cost ) / inv.take( cost )   cost: { item: n, … } (take: false, and nothing taken, if short)
//   inv.count( item ), inv.items (Map), inv.toJSON() / inv.load( data )
//   inv.toggle() / inv.open       the bag (I): a grid of what she has
//   inv.onChange                   called after any change (the build bar's costs, the save)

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
#inventory { position: fixed; left: 50%; top: 50%; transform: translate(-50%, -50%); z-index: 9; width: min(420px, calc(100vw - 24px));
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
`;

export function createInventory() {

	const style = document.createElement( 'style' );
	style.textContent = css;
	document.head.append( style );
	const items = new Map();
	const inv = { items, onChange: null, get open() { return ! panel.hidden; } };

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

	// ---- the bag (I)
	const panel = document.createElement( 'div' );
	panel.id = 'inventory';
	panel.hidden = true;
	panel.innerHTML = `<h2>Inventory <small>I to close</small></h2><div class="grid"></div><div class="hint">Cut trees for logs and smash rocks for stone (hit them with anything). Build with B.</div>`;
	document.body.append( panel );
	const grid = panel.querySelector( '.grid' );
	const draw = () => {

		if ( panel.hidden ) return;
		grid.replaceChildren();
		const list = [ ...items ].filter( ( [ , n ] ) => n > 0 );
		for ( let i = 0; i < SLOTS; i ++ ) {

			const s = document.createElement( 'div' );
			s.className = 'slot';
			const e = list[ i ];
			if ( e ) {

				const d = ITEMS[ e[ 0 ] ] ?? { name: e[ 0 ], icon: '❔' };
				s.classList.add( 'full' );
				s.title = `${ d.name } × ${ e[ 1 ] }`;
				s.textContent = d.icon;
				const c = document.createElement( 'span' );
				c.textContent = e[ 1 ];
				s.append( c );

			}
			grid.append( s );

		}

	};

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
	inv.toggle = ( on = panel.hidden ) => { panel.hidden = ! on; draw(); return on; };
	inv.toJSON = () => Object.fromEntries( [ ...items ].filter( ( [ , n ] ) => n > 0 ) );
	inv.load = ( data ) => {

		items.clear();
		for ( const [ k, v ] of Object.entries( data ?? {} ) ) if ( ITEMS[ k ] && Number.isFinite( v ) && v > 0 ) items.set( k, Math.min( STACK, Math.round( v ) ) );
		changed();

	};
	return inv;

}
