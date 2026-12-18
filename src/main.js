// The start menu: your name, then play solo, host a game (a new world or a seed) or join one with a code. Then the
// game (game.js). The URL can skip it: ?join=CODE (fills in the code), ?solo=1&seed=7 (straight in, solo),
// ?host=1&seed=7 (straight in, hosting), name=, cheats=1 (allowed, solo or hosting), voice=none|proximity|global.

import { startGame } from './game/game.js';
import { Session } from './net/session.js';
import { NetlibTransport, LoopbackTransport } from './net/transport.js';
import { loadLook } from './engine/creator.js';

const q = new URLSearchParams( location.search );
const $ = ( s ) => document.querySelector( s ), $$ = ( s ) => document.querySelectorAll( s );
import { GAME_NAME, saved, save } from './game/name.js';
import { parseSeed, randomSeed } from './game/seed.js';

document.title = GAME_NAME;
document.querySelector( '#title h1' ).textContent = GAME_NAME;
const title = $( '#title' );
const nameInput = $( '#pname' );
nameInput.value = q.get( 'name' ) ?? saved( 'name' ) ?? '';
const myName = () => {

	const n = nameInput.value.trim().slice( 0, 24 ) || 'Traveller';
	save( 'name', n );
	return n;

};
// (t=loop: tabs of this browser only, no internet — tests; lag=ms: a delay each way)
const transport = () => ( q.get( 't' ) === 'loop' ? new LoopbackTransport( { lag: Number( q.get( 'lag' ) ?? 0 ) } ) : new NetlibTransport() );

const show = ( name ) => { for ( const el of title.querySelectorAll( '.screen' ) ) el.hidden = ! el.classList.contains( name ); };
let mode = 'solo';
for ( const b of title.querySelectorAll( '[data-go]' ) ) b.addEventListener( 'click', () => {

	const go = b.dataset.go;
	if ( go === 'solo' || go === 'host' ) {

		mode = go;
		$( '.world h2' ).textContent = go === 'solo' ? 'Play solo' : 'Host a game';
		$( '#world-go' ).textContent = go === 'solo' ? 'Start' : 'Start hosting';
		for ( const el of $$( '.world .host-only' ) ) el.hidden = go !== 'host';
		show( 'world' );

	} else show( go );

} );

// the world: a seed, random to start with (🎲: another); a number or any words (seed.js). The host's choices — voice
// chat, cheats, letting people in — are kept for next time
const seedOf = () => parseSeed( $( '#seed' ).value );
$( '#seed' ).value = randomSeed();
$( '#reroll' ).addEventListener( 'click', () => { $( '#seed' ).value = randomSeed(); } );
const prefs = ( () => { try { return JSON.parse( saved( 'world' ) ) ?? {}; } catch { return {}; } } )();
const keepPrefs = () => save( 'world', JSON.stringify( { voice: voiceMode, cheats: $( '#cheats' ).checked, auto: $( '#auto' ).checked } ) );
let voiceMode = [ 'none', 'proximity', 'global' ].includes( prefs.voice ) ? prefs.voice : 'proximity';
const showVoice = () => { for ( const b of $( '#voice' ).children ) b.classList.toggle( 'on', b.dataset.v === voiceMode ); };
for ( const b of $( '#voice' ).children ) b.addEventListener( 'click', () => { voiceMode = b.dataset.v; showVoice(); keepPrefs(); } );
showVoice();
$( '#cheats' ).checked = !! prefs.cheats;
$( '#auto' ).checked = !! prefs.auto;
for ( const id of [ '#cheats', '#auto' ] ) $( id ).addEventListener( 'change', keepPrefs );
const status = ( sel, text ) => { $( sel ).textContent = text; };

async function play( seed ) {

	title.hidden = true;
	await startGame( { seed, name: myName(), cheats: $( '#cheats' ).checked } );

}

async function host( seed ) {

	status( '.world .status', 'connecting…' );
	const session = await Session.host( { transport: transport(), name: myName(), look: loadLook(), seed, config: { physics: true, cheats: $( '#cheats' ).checked, voice: voiceMode }, autoAccept: $( '#auto' ).checked } );
	title.hidden = true;
	await startGame( { seed, session, name: myName() } );

}

$( '#world-go' ).addEventListener( 'click', async ( e ) => {

	e.target.disabled = true;
	try { await ( mode === 'solo' ? play( seedOf() ) : host( seedOf() ) ); } catch ( err ) { console.error( err ); title.hidden = false; status( '.world .status', 'Could not start: ' + ( err.message ?? err ) ); e.target.disabled = false; }

} );

async function join( code ) {

	status( '.join .status', 'looking for the session…' );
	const session = await Session.join( { transport: transport(), code, name: myName(), look: loadLook() } );
	status( '.join .status', 'asking the host to let you in…' );
	const slow = setTimeout( () => status( '.join .status', 'still waiting for the host — they may be tabbed out' ), 15000 );
	session.on( 'denied', ( why ) => { clearTimeout( slow ); status( '.join .status', why ); $( '#join-go' ).disabled = false; } );
	session.on( 'welcome', async ( w ) => {

		clearTimeout( slow );
		title.hidden = true;
		await startGame( { seed: w.seed, session, welcomeSnap: w.snap, name: myName() } );

	} );

}

$( '#join-go' ).addEventListener( 'click', async ( e ) => {

	const code = $( '#code' ).value.trim();
	if ( ! code ) { status( '.join .status', 'type the code your friend gave you' ); return; }
	e.target.disabled = true;
	try { await join( code ); } catch ( err ) { console.error( err ); status( '.join .status', 'Could not join: ' + ( err.message ?? err ) ); e.target.disabled = false; }

} );
$( '#code' ).addEventListener( 'keydown', ( e ) => { if ( e.key === 'Enter' ) $( '#join-go' ).click(); } );

// straight in from the URL
if ( q.has( 'cheats' ) ) $( '#cheats' ).checked = q.get( 'cheats' ) === '1';
if ( q.has( 'voice' ) ) voiceMode = q.get( 'voice' );
if ( ! navigator.gpu ) status( '.main .status', 'This needs WebGPU: Chrome or Edge on a computer, Chrome on Android, or Safari on iOS 26 or newer.' );
else if ( q.has( 'join' ) ) { $( '#code' ).value = q.get( 'join' ); show( 'join' ); if ( q.has( 'name' ) ) $( '#join-go' ).click(); }
else if ( q.get( 'solo' ) === '1' ) play( parseSeed( q.get( 'seed' ) ?? 7 ) );
else if ( q.get( 'host' ) === '1' ) { $( '#auto' ).checked = q.get( 'auto' ) === '1'; host( parseSeed( q.get( 'seed' ) ?? 7 ) ); }
