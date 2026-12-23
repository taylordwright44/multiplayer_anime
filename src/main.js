// The start menu: your name, then New game (a name and a seed), Load game (the worlds saved here), Join game (a code)
// or Character (the character editor, over the title's background: title-stage.js, her by a campfire). New and Load
// both have "Open to friends" — hosted, with a code — or not (solo; it can still be opened later, in the game), kept
// as last chosen. Then the game (game.js). The URL can skip it: ?join=CODE (fills in the code), ?solo=1&seed=7
// (straight in, solo), ?host=1&seed=7 (straight in, hosting), name=, cheats=1 (allowed, solo or hosting),
// voice=none|proximity|global.

import { startGame } from './game/game.js';
import { Session } from './net/session.js';
import { NetlibTransport, LoopbackTransport } from './net/transport.js';
import { loadLook } from './engine/creator.js';
import { createTitleStage } from './ui/title-stage.js';

const q = new URLSearchParams( location.search );
const $ = ( s ) => document.querySelector( s ), $$ = ( s ) => document.querySelectorAll( s );
import { GAME_NAME, saved, save } from './game/name.js';
import { parseSeed, randomSeed } from './game/seed.js';
import { createSaves, newSlot } from './game/save.js';
import { WORLD_SIZES, DEFAULT_WORLD } from './engine/terrain-gen.js';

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

let screen = 'main';
const show = ( name ) => {

	screen = name;
	for ( const el of title.querySelectorAll( '.screen' ) ) el.hidden = ! el.classList.contains( name );
	// (the play options — cheats, open to friends — in the screen shown)
	const slot = title.querySelector( `.screen.${ name } .opts-slot` );
	if ( slot ) slot.append( $( '#play-opts' ) );
	$( '#play-opts' ).hidden = ! slot;

};
const statusEl = () => title.querySelector( `.screen.${ screen } .status` ) ?? $( '.main .status' );
// the title's background (title-stage.js): her by a campfire; Character: the editor, she stands up for it
let stage = null;
const character = ( on ) => {

	if ( ! stage?.ready ) return;
	title.hidden = on;
	stage.edit( on );
	if ( ! on ) title.hidden = false;

};
addEventListener( 'keydown', ( e ) => { if ( e.key === 'Escape' && title.hidden && stage?.ready && ! document.querySelector( '#creator[hidden]' ) && document.querySelector( '#creator' ) ) character( false ); } );
for ( const b of title.querySelectorAll( '[data-go]' ) ) b.addEventListener( 'click', () => {

	const go = b.dataset.go;
	if ( go === 'character' ) { character( true ); return; }
	if ( go === 'load' ) drawSaves();
	show( go );

} );

// the world: a seed, random to start with (🎲: another); a number or any words (seed.js). The host's choices — voice
// chat, cheats, letting people in — are kept for next time
const seedOf = () => parseSeed( $( '#seed' ).value );
$( '#seed' ).value = randomSeed();
$( '#reroll' ).addEventListener( 'click', () => { $( '#seed' ).value = randomSeed(); } );
// the worlds saved in this browser (save.js): each with Play (or Host), rename and delete (asked first); below, a new
// world — its name and seed
const saves = createSaves();
let worlds = [];
const ago = ( t ) => { const m = ( Date.now() - t ) / 60000; return m < 1 ? 'just now' : m < 60 ? `${ Math.round( m ) } min ago` : m < 1440 ? `${ Math.round( m / 60 ) } h ago` : new Date( t ).toLocaleDateString(); };
const confirmBox = ( text, yes = 'Delete' ) => new Promise( ( resolve ) => {

	const box = $( '#confirm' );
	box.querySelector( 'p' ).textContent = text;
	box.querySelector( '.danger' ).textContent = yes;
	box.hidden = false;
	const done = ( v ) => { box.hidden = true; box.onclick = null; window.removeEventListener( 'keydown', key ); resolve( v ); };
	const key = ( e ) => { if ( e.key === 'Escape' ) done( false ); };
	box.onclick = ( e ) => { if ( e.target.closest( '.danger' ) ) done( true ); else if ( e.target.closest( '.cancel' ) || e.target === box ) done( false ); };
	window.addEventListener( 'keydown', key );
	box.querySelector( '.cancel' ).focus();

} );
function drawSaves() {

	const list = $( '#save-list' );
	list.replaceChildren();
	$( '#no-saves' ).hidden = !! worlds.length;
	for ( const w of worlds ) {

		const row = document.createElement( 'div' );
		row.className = 'save';
		const info = document.createElement( 'div' );
		info.className = 'info';
		const nm = document.createElement( 'b' );
		nm.textContent = w.name;
		const sm = document.createElement( 'small' );
		sm.textContent = `seed ${ w.seed } · ${ ( w.size ?? 8192 ) / 1024 } km · day ${ w.day }${ w.pieces ? ` · ${ w.pieces } pieces` : '' } · ${ ago( w.savedAt ) }`;
		info.append( nm, sm );
		const go = document.createElement( 'button' );
		go.textContent = online() ? 'Host' : 'Play';
		go.onclick = () => start( w.seed, w.slot, w.name, w.size ?? 8192 );
		const ren = document.createElement( 'button' );
		ren.className = 'icon'; ren.textContent = '✏️'; ren.title = 'rename';
		ren.onclick = () => {

			const inp = document.createElement( 'input' );
			inp.type = 'text'; inp.maxLength = 40; inp.value = w.name;
			nm.replaceWith( inp );
			inp.focus(); inp.select();
			let done = false;
			const finish = async ( keep ) => {

				if ( done ) return;
				done = true;
				const v = inp.value.trim();
				if ( keep && v && v !== w.name ) { w.name = v; await saves.rename( w.slot, v ); }
				drawSaves();

			};
			inp.onkeydown = ( e ) => { if ( e.key === 'Enter' ) finish( true ); if ( e.key === 'Escape' ) { e.stopPropagation(); finish( false ); } };
			inp.onblur = () => finish( true );

		};
		const del = document.createElement( 'button' );
		del.className = 'icon del'; del.textContent = '🗑'; del.title = 'delete';
		del.onclick = async () => {

			if ( ! await confirmBox( `Delete "${ w.name }"? Its buildings, the day it's on and what you carry there are gone for good.` ) ) return;
			await saves.removeWorld( w.slot );
			worlds = worlds.filter( ( x ) => x !== w );
			drawSaves();

		};
		row.append( info, go, ren, del );
		list.append( row );

	}

}
saves.list().then( ( l ) => { worlds = l; drawSaves(); } ).catch( () => {} );
const prefs = ( () => { try { return JSON.parse( saved( 'world' ) ) ?? {}; } catch { return {}; } } )();
// a new world's size (terrain-gen.js WORLD_SIZES): as last chosen, else 8 km
let worldSize = WORLD_SIZES.includes( prefs.size ) ? prefs.size : DEFAULT_WORLD;
const keepPrefs = () => save( 'world', JSON.stringify( { voice: voiceMode, cheats: $( '#cheats' ).checked, pvp: $( '#pvp' ).checked, auto: $( '#auto' ).checked, open: $( '#open' ).checked, size: worldSize } ) );
// open to friends (hosted, with a code) or not: as last chosen
const online = () => $( '#open' ).checked;
const showOnline = () => { $( '#play-opts .online' ).hidden = ! online(); drawSaves(); };
let voiceMode = [ 'none', 'proximity', 'global' ].includes( prefs.voice ) ? prefs.voice : 'proximity';
const showVoice = () => { for ( const b of $( '#voice' ).children ) b.classList.toggle( 'on', b.dataset.v === voiceMode ); };
for ( const b of $( '#voice' ).children ) b.addEventListener( 'click', () => { voiceMode = b.dataset.v; showVoice(); keepPrefs(); } );
showVoice();
const showSize = () => { for ( const b of $( '#wsize' ).children ) b.classList.toggle( 'on', + b.dataset.s === worldSize ); };
for ( const b of $( '#wsize' ).children ) b.addEventListener( 'click', () => { worldSize = + b.dataset.s; showSize(); keepPrefs(); } );
showSize();
$( '#cheats' ).checked = !! prefs.cheats;
$( '#pvp' ).checked = !! prefs.pvp; // (off unless the host turns it on)
$( '#auto' ).checked = prefs.auto ?? true; // (on unless turned off: whoever has the code was invited)
$( '#open' ).checked = !! prefs.open;
for ( const id of [ '#cheats', '#pvp', '#auto', '#open' ] ) $( id ).addEventListener( 'change', keepPrefs );
$( '#open' ).addEventListener( 'change', showOnline );
showOnline();
show( 'main' );
const status = ( sel, text ) => { ( sel ? $( sel ) : statusEl() ).textContent = text; };
// the background's GPU device, for the game (none: it makes its own)
const device = async () => ( stage ? stage.handoff() : null );

async function play( seed, slot, worldName, size ) {

	const dev = await device();
	title.hidden = true;
	await startGame( { seed, size, name: myName(), cheats: $( '#cheats' ).checked, slot, worldName, device: dev } );

}

async function host( seed, slot, worldName, size ) {

	status( null, 'connecting…' );
	const session = await Session.host( { transport: transport(), name: myName(), look: loadLook(), seed, config: { physics: true, cheats: $( '#cheats' ).checked, pvp: $( '#pvp' ).checked, voice: voiceMode, size }, autoAccept: $( '#auto' ).checked } );
	const dev = await device();
	title.hidden = true;
	await startGame( { seed, size, session, name: myName(), slot, worldName, device: dev } );

}
// a saved world (its slot), or a new one (a new slot)
let starting = false;
async function start( seed, slot, worldName, size ) {

	if ( starting ) return;
	starting = true;
	const buttons = $$( '.screen.new button, .screen.load button' );
	for ( const b of buttons ) b.disabled = true;
	try { await ( online() ? host( seed, slot, worldName, size ) : play( seed, slot, worldName, size ) ); } catch ( err ) {

		console.error( err ); title.hidden = false; status( null, 'Could not start: ' + ( err.message ?? err ) );
		for ( const b of buttons ) b.disabled = false;
		starting = false;

	}

}
$( '#world-go' ).addEventListener( 'click', () => { const seed = seedOf(); start( seed, newSlot(), $( '#wname' ).value.trim() || `World ${ seed }`, worldSize ); } );
$( '#wname' ).addEventListener( 'keydown', ( e ) => { if ( e.key === 'Enter' ) $( '#world-go' ).click(); } );

async function join( code ) {

	status( '.join .status', 'looking for the session…' );
	const session = await Session.join( { transport: transport(), code, name: myName(), look: loadLook() } );
	status( '.join .status', 'asking the host to let you in…' );
	const slow = setTimeout( () => status( '.join .status', 'still waiting for the host — they may be tabbed out' ), 15000 );
	session.on( 'denied', ( why ) => { clearTimeout( slow ); status( '.join .status', why ); $( '#join-go' ).disabled = false; } );
	session.on( 'welcome', async ( w ) => {

		clearTimeout( slow );
		const dev = await device();
		title.hidden = true;
		await startGame( { seed: w.seed, session, welcomeSnap: w.snap, name: myName(), device: dev } );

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
else if ( q.get( 'solo' ) === '1' ) play( parseSeed( q.get( 'seed' ) ?? 7 ), q.get( 'slot' ) );
else if ( q.get( 'host' ) === '1' ) { $( '#auto' ).checked = q.get( 'auto' ) !== '0'; host( parseSeed( q.get( 'seed' ) ?? 7 ), q.get( 'slot' ) ); }
// (the title shown: its background, unless the URL went straight in; Character once she's there)
if ( navigator.gpu && q.get( 'solo' ) !== '1' && q.get( 'host' ) !== '1' && ! ( q.has( 'join' ) && q.has( 'name' ) ) && q.get( 'bg' ) !== '0' ) {

	// (index.html put the title's layout on already; with no scene, the plain centred title again)
	stage = createTitleStage( { onReady: () => { $( '#char-btn' ).hidden = false; }, onEditClosed: () => { title.hidden = false; }, onFail: () => document.body.classList.remove( 'title-3d' ) } );
	window.__titleTiming = stage.timing; // (ms from the start to each step: tests)

}
