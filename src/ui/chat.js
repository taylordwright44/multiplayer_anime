// Text chat: Enter (or the 💬 button, on a phone) opens the line, Enter sends, Esc closes. Messages show for a while
// in the corner and fade; while the line is open, the last ones show again. All text goes in with textContent (never
// as HTML). Messages travel over the session (session.chat / its 'chat' event): peer to peer, nobody stores them.
//
//   const chat = createChat( { onOpenChange, onCommand, name } );  chat.attach( session )
//   A line starting with ! is a command (game.js: !help…): handed to onCommand( text ), never sent. Solo, other lines
//   show here only.
//   chat.system( text )   a line of its own (joined, left…)
//   chat.typing           true while the line has the keyboard (the game ignores its keys then)

import { CHAT_MAX } from '../net/session.js';

const KEEP = 60, SHOW_MS = 12000, FADE_MS = 1500;

export function createChat( { onOpenChange = () => {}, onCommand = null, name: myName = 'me' } = {} ) {

	const root = document.createElement( 'div' );
	root.id = 'chat';
	root.innerHTML = `
		<div class="log" aria-live="polite"></div>
		<form class="line" hidden><input type="text" maxlength="${ CHAT_MAX }" placeholder="say something… (Enter to send, Esc to close)" autocomplete="off" enterkeyhint="send"></form>
		<button class="chat-btn" title="chat (Enter)">💬</button>`;
	document.body.appendChild( root );
	const log = root.querySelector( '.log' ), form = root.querySelector( '.line' ), input = form.querySelector( 'input' );
	const button = root.querySelector( '.chat-btn' );
	// (the game listens on window: what happens in here stays in here)
	for ( const t of [ 'click', 'pointerdown', 'pointerup', 'touchstart', 'keydown', 'keyup' ] ) form.addEventListener( t, ( e ) => e.stopPropagation() );
	for ( const t of [ 'click', 'pointerdown', 'touchstart' ] ) button.addEventListener( t, ( e ) => e.stopPropagation() );

	let session = null;
	const name = ( id ) => session?.member( id )?.name ?? 'someone';

	const add = ( who, text, cls = '' ) => {

		const row = document.createElement( 'div' );
		row.className = 'msg ' + cls;
		if ( who ) { const b = document.createElement( 'b' ); b.textContent = who; row.append( b, ': ' ); }
		row.append( text );
		row.dataset.at = performance.now();
		log.appendChild( row );
		while ( log.children.length > KEEP ) log.firstChild.remove();
		log.scrollTop = log.scrollHeight;

	};
	// the fading: rows older than SHOW_MS go, unless the line is open
	const fade = () => {

		const now = performance.now();
		for ( const r of log.children ) {

			const age = now - r.dataset.at;
			r.style.opacity = api.typing ? 1 : Math.max( 0, Math.min( 1, ( SHOW_MS + FADE_MS - age ) / FADE_MS ) );

		}

		requestAnimationFrame( fade );

	};
	fade();

	const open = () => {

		if ( root.hidden || ! form.hidden ) return;
		form.hidden = false;
		root.classList.add( 'open' );
		if ( document.pointerLockElement ) document.exitPointerLock();
		input.focus();
		onOpenChange( true );

	};
	const close = () => {

		if ( form.hidden ) return;
		form.hidden = true;
		root.classList.remove( 'open' );
		input.value = '';
		input.blur();
		onOpenChange( false );

	};
	form.addEventListener( 'submit', ( e ) => {

		e.preventDefault();
		const text = input.value.trim();
		close();
		if ( ! text ) return;
		if ( text.startsWith( '!' ) && onCommand ) { onCommand( text ); return; }
		if ( ! session ) { add( myName, text.replace( /[\s\u0000-\u001f\u007f]+/g, ' ' ).slice( 0, CHAT_MAX ), 'mine' ); return; } // (solo: nobody else to hear it)
		const sent = session.chat( text );
		if ( sent ) add( session.member( session.me )?.name ?? myName, sent, 'mine' );

	} );
	input.addEventListener( 'keydown', ( e ) => { if ( e.key === 'Escape' ) { e.preventDefault(); close(); } } );
	input.addEventListener( 'blur', () => setTimeout( () => { if ( document.activeElement !== input && ! input.value ) close(); }, 0 ) );
	button.addEventListener( 'click', () => ( form.hidden ? open() : close() ) );
	addEventListener( 'keydown', ( e ) => {

		if ( e.key !== 'Enter' || e.repeat || root.hidden || ! form.hidden ) return;
		const t = e.target;
		if ( t !== document.body && t?.closest?.( 'input, textarea, select, button, [contenteditable]' ) ) return; // (typing elsewhere)
		e.preventDefault();
		open();

	} );

	const api = {
		attach( s ) {

			session = s;
			s.on( 'chat', ( id, text ) => add( name( id ), text ) );
			s.on( 'ended', () => close() );

		},
		system: ( text ) => add( null, text, 'system' ),
		open, close,
		get typing() { return ! form.hidden; },
		log
	};
	return api;

}
