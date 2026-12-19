// In-game multiplayer UI: the party panel (the session code and invite link, who's here, who's away, who runs the
// world; the host's kick, auto-accept and end; a guest's leave; solo: open to friends) — shown in the game menu's
// Players page (ui.panel is put there; Tab or the 👥 button call onPanel), join requests for the host (accept /
// deny, and the tab's title flags them while it's in the background), toasts, and the "session over" screen.

import { shortId } from '../net/shortid.js';

const esc = ( s ) => String( s ).replace( /[&<>"]/g, ( c ) => ( { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } )[ c ] );

export function createSessionUI( { voice = () => null, onNotice = null, onOpen = null, onPanel = null, onLeave = () => location.assign( location.pathname ) } = {} ) {

	const root = document.createElement( 'div' );
	root.id = 'party-ui';
	root.innerHTML = `
		<button class="party-btn" title="players (Tab)">👥 <span class="count">1</span></button>
		<div class="party" hidden></div>
		<div class="requests"></div>
		<div class="toasts"></div>
		<div class="over" hidden><div class="card"><h2>Session over</h2><p class="why"></p><button class="back">Back to the menu</button></div></div>`;
	document.body.appendChild( root );
	const $ = ( s ) => root.querySelector( s );
	const panel = $( '.party' ), requests = $( '.requests' ), toasts = $( '.toasts' );
	for ( const t of [ 'click', 'pointerdown', 'mousedown' ] ) root.addEventListener( t, ( e ) => e.stopPropagation() );
	$( '.back' ).addEventListener( 'click', () => onLeave() );
	let session = null;
	const baseTitle = document.title;
	let pendingCount = 0, lastHtml = '';
	const flagTitle = () => { document.title = pendingCount ? `(${ pendingCount }) join request · ${ baseTitle }` : baseTitle; };

	const toast = ( text, ms = 3500 ) => {

		const t = document.createElement( 'div' );
		t.className = 'toast';
		t.textContent = text;
		toasts.appendChild( t );
		setTimeout( () => t.remove(), ms );

	};

	const toggle = ( v = panel.hidden ) => { panel.hidden = ! v; lastHtml = ''; if ( v ) render(); };
	const asked = () => { if ( onPanel ) { onPanel(); return; } toggle(); if ( ! panel.hidden && document.pointerLockElement ) document.exitPointerLock(); };
	const countEl = $( '.count' ); // (the button may be moved elsewhere on the page: game.js #corner)
	$( '.party-btn' ).addEventListener( 'click', asked );
	addEventListener( 'keydown', ( e ) => { if ( e.code === 'Tab' && ! e.target?.closest?.( 'input, textarea' ) ) { e.preventDefault(); asked(); } } );

	const inviteLink = () => `${ location.origin }${ location.pathname }?join=${ session.code }`;

	function render() {

		if ( panel.hidden ) return;
		if ( ! session ) {

			if ( lastHtml === 'solo' ) return;
			lastHtml = 'solo';
			panel.innerHTML = `<h3>Playing solo</h3><p>Open your world to friends: they join with a code, up to 4 players. The world keeps running while you're tabbed out — another player's game takes it over until you're back.</p>`;
			if ( onOpen ) { const b = document.createElement( 'button' ); b.className = 'primary'; b.textContent = 'Open to friends'; b.onclick = async () => { b.disabled = true; b.textContent = 'opening…'; try { await onOpen(); } catch ( e ) { toast( 'could not open: ' + e.message ); b.disabled = false; b.textContent = 'Open to friends'; } }; panel.appendChild( b ); }
			return;

		}

		const s = session;
		const rows = s.members.map( ( m ) => {

			const st = s.status.get( m.id );
			const state = m.id === s.me ? 'you' : ! st?.ready ? 'loading…' : st.active ? 'here' : 'away (tabbed out)';
			const runs = s.authority === m.id ? ' <span class="runs" title="this player\'s machine runs the world right now">★ runs the world</span>' : '';
			const kick = s.isOwner && m.id !== s.me ? `<button class="kick" data-id="${ esc( m.id ) }">kick</button>` : '';
			// voice: who's talking; a mute for each of the others (here only: they don't know)
			const v = voice(), on = v && v.mode !== 'none';
			const talking = on && ( m.id === s.me ? v.speaking : v.talking( m.id ) ) ? ' <span class="talking" title="talking">🎤</span>' : '';
			const mute = on && m.id !== s.me ? `<button class="mute${ v.muted( m.id ) ? ' on' : '' }" data-id="${ esc( m.id ) }" title="${ v.muted( m.id ) ? 'unmute' : 'mute' } their voice">${ v.muted( m.id ) ? '🔇' : '🔈' }</button>` : '';
			return `<div class="member"><span class="name">${ esc( m.name ) } <span class="pid" title="player ID (for chat commands: !give wood 50 ${ shortId( m.id ) })">${ shortId( m.id ) }</span>${ m.id === s.ownerId ? ' <span class="host">host</span>' : '' }${ talking }</span><span class="state">${ state }${ runs }</span>${ mute }${ kick }</div>`;

		} ).join( '' );
		const html = `
			<h3>Session <span class="code">${ esc( s.code ) }</span></h3>
			<div class="invite"><button class="copy">copy invite link</button><span class="hint">or share the code: Join a game → ${ esc( s.code ) }</span></div>
			<div class="members">${ rows }</div>
			<div class="world">${ s.authority ? '' : '<p class="paused">The world is paused: everyone is tabbed out.</p>' }</div>
			${ s.isOwner ? `<label class="auto"><input type="checkbox" ${ s.autoAccept ? 'checked' : '' }> let people in without asking</label>` : '' }
			<div class="end"><button class="leave">${ s.isOwner ? 'End the session for everyone' : 'Leave' }</button></div>`;
		if ( html === lastHtml ) return; // (the once-a-second refresh: only when something changed, not under the pointer)
		lastHtml = html;
		panel.innerHTML = html;
		panel.querySelector( '.copy' ).onclick = async ( e ) => { try { await navigator.clipboard.writeText( inviteLink() ); e.target.textContent = 'copied'; } catch { prompt( 'Invite link:', inviteLink() ); } };
		for ( const b of panel.querySelectorAll( '.mute' ) ) b.onclick = () => { voice()?.mute( b.dataset.id ); lastHtml = ''; render(); };
		for ( const b of panel.querySelectorAll( '.kick' ) ) b.onclick = () => { const m = s.member( b.dataset.id ); if ( confirm( `Remove ${ m?.name } from the session?` ) ) s.kick( b.dataset.id ); };
		const auto = panel.querySelector( '.auto input' );
		if ( auto ) auto.onchange = () => { s.autoAccept = auto.checked; };
		panel.querySelector( '.leave' ).onclick = () => { if ( confirm( s.isOwner ? 'End the session for everyone?' : 'Leave the session?' ) ) { if ( s.isOwner ) s.end(); else s.leave(); } };

	}

	function attach( s ) {

		session = s;
		const ask = ( id, r ) => {

			pendingCount ++; flagTitle();
			const card = document.createElement( 'div' );
			card.className = 'request';
			card.innerHTML = `<span><b>${ esc( r.name ) }</b> wants to join</span><button class="yes">Let in</button><button class="no">No</button>`;
			const done = () => { card.remove(); pendingCount --; flagTitle(); };
			card.querySelector( '.yes' ).onclick = () => { s.accept( id ); done(); };
			card.querySelector( '.no' ).onclick = () => { s.deny( id ); done(); };
			requests.appendChild( card );

		};
		s.on( 'request', ask );
		for ( const [ id, r ] of s.pending ) ask( id, r ); // (asked while the world was still being made)
		// who joined and who left, by name: from the roster before and after (a player who left is no longer a member
		// by the time it's known, so their name comes from the last roster); to the chat (onNotice) or as a toast
		const notice = onNotice ?? toast;
		let known = new Map( s.members.map( ( m ) => [ m.id, m.name ] ) );
		s.on( 'roster', ( members ) => {

			const now = new Map( members.map( ( m ) => [ m.id, m.name ] ) );
			for ( const [ id, n ] of now ) if ( ! known.has( id ) && id !== s.me ) notice( `${ n } joined` );
			for ( const [ id, n ] of known ) if ( ! now.has( id ) && id !== s.me ) notice( `${ n } left` );
			known = now;
			countEl.textContent = members.length;
			render();

		} );
		const over = ( why ) => { $( '.over' ).hidden = false; $( '.why' ).textContent = why; if ( document.pointerLockElement ) document.exitPointerLock(); };
		s.on( 'ended', over );
		s.on( 'denied', over );
		s.on( 'authority', render );
		countEl.textContent = s.members.length;
		root.classList.add( 'online' );
		lastHtml = '';
		render();

	}

	setInterval( render, 250 ); // (presence, who's talking: re-drawn only when something changed)
	return { attach, toast, toggle, panel, get open() { return ! panel.hidden; } };

}
