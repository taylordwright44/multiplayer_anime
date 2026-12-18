// The game menu (Esc, or the ☰ button): a dimmed screen with the main choices down the left (resume, character,
// players, settings, controls, quit) and the chosen page on the right. With no page chosen, the right side shows a
// summary of the world (summary()).
//
//   const menu = createGameMenu( { nav, pages, summary, home } )
//     nav:   [ { label, page } | { label, action, danger } ]
//     home:  { el, refresh } — more on the first page, under the summary (game.js: the friend code); refresh() with it
//     pages: { name: { title, rows?, el? } | { title, tabs: { name: rows } } }
//     rows:  { heading }
//            { label, options, get: () => index, set: ( index ) => {} }     applied at once
//            { label, options, values, param, def }                          saved, applied on the next start:
//                                                                            saveSetting( param, value ), and the
//                                                                            page says a restart is needed
//            { label, action, text }                                         a button
//            any row: hint (a line under it), show: () => bool; choice rows: disabled: () => bool
//   menu.open( page? ), menu.close(), menu.isOpen, menu.page, menu.refresh() (re-reads the rows, the summary)
//   menu.onClose( fn ), menu.onPage( fn( page ) ), menu.restartPending, menu.setRestart( { text, action } )

import { saveSetting } from '../game/settings.js';
import { GAME_NAME } from '../game/name.js';

const el = ( tag, cls, text ) => { const e = document.createElement( tag ); if ( cls ) e.className = cls; if ( text !== undefined ) e.textContent = text; return e; };

export function createGameMenu( { nav, pages, summary = () => '', home: homeMore = null } ) {

	const root = el( 'div' );
	root.id = 'game-menu';
	root.hidden = true;
	const card = el( 'div', 'card' );
	const side = el( 'nav', 'side' ), main = el( 'section', 'main' );
	card.append( side, main );
	root.append( card );
	document.body.appendChild( root );
	// (clicks and taps in here stay in here: not the game's pointer lock, not the start overlay)
	for ( const t of [ 'click', 'pointerdown', 'mousedown' ] ) root.addEventListener( t, ( e ) => e.stopPropagation() );
	// a click on the dimmed backdrop (outside the card): back to the game
	root.addEventListener( 'click', ( e ) => { if ( e.target === root ) api.close(); } );

	const brand = el( 'div', 'brand', GAME_NAME );
	side.append( brand );
	const navButtons = new Map();
	for ( const item of nav ) {

		const b = el( 'button', 'nav' + ( item.danger ? ' danger' : '' ) + ( item.primary ? ' primary' : '' ), item.label );
		b.addEventListener( 'click', () => ( item.page ? show( item.page ) : item.action() ) );
		side.append( b );
		if ( item.page ) navButtons.set( item.page, b );

	}

	const refreshers = [];
	let restart = null, restartPending = false;
	const restartBar = el( 'div', 'restart' );
	restartBar.hidden = true;
	const restartText = el( 'span' ), restartBtn = el( 'button', 'primary' );
	restartBar.append( restartText, restartBtn );
	restartBtn.addEventListener( 'click', () => restart?.action?.() );
	const markRestart = () => {

		restartPending = true;
		restartBar.hidden = false;
		restartText.textContent = restart?.text ?? 'Restart the game to apply.';
		restartBtn.hidden = ! restart?.action;
		restartBtn.textContent = restart?.button ?? 'Restart now';

	};

	const buildRows = ( rows, into ) => {

		for ( const row of rows ) {

			if ( row.heading ) { into.append( el( 'h3', null, row.heading ) ); continue; }
			const r = el( 'div', 'row' );
			const label = el( 'div', 'label', row.label );
			if ( row.hint ) label.append( el( 'small', null, row.hint ) );
			const choices = el( 'div', 'choices' );
			r.append( label, choices );
			if ( row.action ) {

				const b = el( 'button', null, row.text ?? row.label );
				b.addEventListener( 'click', () => row.action() );
				choices.append( b );
				if ( row.show ) refreshers.push( () => { r.hidden = ! row.show(); } );

			} else {

				// (a saved one: what's chosen now, which may differ from what this run was started with)
				let saved = row.param ? Math.max( 0, row.values.indexOf( row.current ?? row.def ) ) : - 1;
				const loaded = saved;
				const cur = row.param ? () => saved : row.get;
				const bs = row.options.map( ( name, i ) => {

					const b = el( 'button', null, name );
					b.addEventListener( 'click', () => {

						if ( row.param ) {

							saved = i;
							saveSetting( row.param, row.values[ i ] );
							if ( i !== loaded ) markRestart();

						} else row.set( i );
						api.refresh();

					} );
					choices.append( b );
					return b;

				} );
				refreshers.push( () => {

					const c = cur(), off = row.disabled?.() ?? false;
					bs.forEach( ( b, i ) => { b.classList.toggle( 'on', i === c ); b.disabled = off; } );
					if ( row.show ) r.hidden = ! row.show();

				} );

			}

			into.append( r );

		}

	};

	// the pages
	const pageEls = new Map();
	const home = el( 'div', 'page home' );
	const homeText = el( 'div', 'summary' );
	home.append( homeText );
	if ( homeMore?.el ) home.append( homeMore.el );
	main.append( home );
	pageEls.set( null, home );
	for ( const [ name, p ] of Object.entries( pages ) ) {

		const page = el( 'div', 'page page-' + name );
		page.hidden = true;
		const head = el( 'div', 'head' );
		const back = el( 'button', 'back', '‹' );
		back.title = 'back';
		back.addEventListener( 'click', () => show( null ) );
		head.append( back, el( 'h2', null, p.title ) );
		page.append( head );
		if ( p.rows ) buildRows( p.rows, page );
		if ( p.el ) page.append( p.el );
		if ( p.tabs ) {

			const tabBar = el( 'div', 'tabs' ), bodies = [];
			page.append( tabBar );
			Object.entries( p.tabs ).forEach( ( [ tab, rows ], i ) => {

				const t = el( 'button', i === 0 ? 'on' : '', tab );
				const body = el( 'div', 'tab' );
				body.hidden = i > 0;
				buildRows( rows, body );
				t.addEventListener( 'click', () => { tabBar.querySelectorAll( 'button' ).forEach( ( x ) => x.classList.toggle( 'on', x === t ) ); bodies.forEach( ( b ) => { b.hidden = b !== body; } ); } );
				tabBar.append( t );
				bodies.push( body );
				page.append( body );

			} );
			page.append( restartBar );

		}

		main.append( page );
		pageEls.set( name, page );

	}

	let current = null;
	const pageListeners = [], closeListeners = [];
	function show( name ) {

		current = name;
		for ( const [ n, p ] of pageEls ) p.hidden = n !== name;
		for ( const [ n, b ] of navButtons ) b.classList.toggle( 'on', n === name );
		root.classList.toggle( 'paged', name !== null ); // (narrow screens: the page instead of the list)
		api.refresh();
		for ( const f of pageListeners ) f( name );

	}

	const api = {
		get isOpen() { return ! root.hidden; },
		get page() { return current; },
		get restartPending() { return restartPending; },
		open( page = null ) { root.hidden = false; show( page ); },
		close() {

			if ( root.hidden ) return;
			root.hidden = true;
			for ( const f of pageListeners ) f( undefined );
			for ( const f of closeListeners ) f();

		},
		back() { if ( current !== null ) show( null ); else api.close(); },
		refresh() {

			if ( root.hidden ) return;
			for ( const r of refreshers ) r();
			const s = summary();
			if ( typeof s === 'string' ) homeText.textContent = s; else if ( s && homeText.firstChild !== s ) homeText.replaceChildren( s );
			if ( current === null ) homeMore?.refresh?.();

		},
		onClose( f ) { closeListeners.push( f ); },
		onPage( f ) { pageListeners.push( f ); },
		setRestart( r ) { restart = r; if ( restartPending ) markRestart(); },
		root
	};
	return api;

}
