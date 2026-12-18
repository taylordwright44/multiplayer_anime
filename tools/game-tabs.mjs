// Two players in the real game (WebGPU), as two tabs of one headed Chrome window: the host and a guest. Bringing a
// tab to the front hides the other (real visibility, real throttling). Checks: the guest is let in and loads the
// same world, each sees the other, the world is run by whoever is in front, a guest's punch moves a crate at the host.
// Screenshots go to --out= (default: the system temp folder).
// Usage: node tools/game-tabs.mjs [--netlib] [--url=http://localhost:5180] [--out=dir]

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const arg = ( k, d ) => process.argv.find( ( a ) => a.startsWith( `--${ k }=` ) )?.split( '=' ).slice( 1 ).join( '=' ) ?? d;
const BASE = arg( 'url', 'http://localhost:5180' ), OUT = arg( 'out', tmpdir() );
const T = process.argv.includes( '--netlib' ) ? '' : 't=loop&';
const PORT = 9400 + Math.floor( Math.random() * 400 );
const sleep = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
const FLAGS = [ '--enable-unsafe-webgpu', '--ozone-platform=x11', '--use-angle=vulkan', '--enable-features=Vulkan,VulkanFromANGLE' ];

const profile = mkdtempSync( join( tmpdir(), 'cel-coop-chrome-' ) );
const chrome = spawn( process.env.CHROME ?? 'google-chrome', [ ...FLAGS, '--no-first-run', '--no-default-browser-check', `--remote-debugging-port=${ PORT }`, `--user-data-dir=${ profile }`, '--window-size=1280,760', 'about:blank' ], { stdio: 'ignore', env: { ...process.env, __GL_SHADER_DISK_CACHE: '0' } } );
// closing Chrome: asked, then forced if it's still there 3 s later
const quit = async () => { if ( chrome.exitCode !== null || chrome.signalCode ) return; chrome.kill(); for ( let i = 0; i < 30 && chrome.exitCode === null && ! chrome.signalCode; i ++ ) await sleep( 100 ); if ( chrome.exitCode === null && ! chrome.signalCode ) chrome.kill( 'SIGKILL' ); };
for ( const sig of [ 'SIGINT', 'SIGTERM' ] ) process.on( sig, () => { try { chrome.kill( 'SIGKILL' ); } catch { /* gone */ } process.exit( 130 ); } );
const json = async ( path, method = 'GET' ) => ( await fetch( `http://127.0.0.1:${ PORT }${ path }`, { method } ) ).json();
async function cdp( wsUrl ) {

	const ws = new WebSocket( wsUrl );
	await new Promise( ( r, j ) => { ws.onopen = r; ws.onerror = j; } );
	let id = 0;
	const pending = new Map(), log = [];
	ws.onmessage = ( e ) => {

		const m = JSON.parse( e.data );
		if ( m.id && pending.has( m.id ) ) { pending.get( m.id )( m ); pending.delete( m.id ); }
		if ( m.method === 'Runtime.consoleAPICalled' && /error/.test( m.params.type ) ) log.push( m.params.args.map( ( a ) => a.value ?? a.description ).join( ' ' ) );
		if ( m.method === 'Runtime.exceptionThrown' ) log.push( m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text );

	};
	// (every step has a time limit: a hung page fails the run instead of hanging it)
	const send = ( method, params = {} ) => Promise.race( [ new Promise( ( r ) => { const i = ++ id; pending.set( i, r ); ws.send( JSON.stringify( { id: i, method, params } ) ); } ),
		sleep( 30000 ).then( () => { throw new Error( `timed out (30 s): ${ method } ${ String( params.expression ?? '' ).slice( 0, 80 ) }` ); } ) ] );
	await send( 'Runtime.enable' );
	const evaluate = async ( expr ) => { const r = await send( 'Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true } ); if ( r.result?.exceptionDetails ) throw new Error( JSON.stringify( r.result.exceptionDetails ).slice( 0, 400 ) ); return r.result?.result?.value; };
	const shot = async ( file ) => { const r = await send( 'Page.captureScreenshot', { format: 'png' } ); writeFileSync( file, Buffer.from( r.result.data, 'base64' ) ); };
	return { send, evaluate, shot, log, close: () => ws.close() };

}

const tabs = {};
const open = async ( name, url ) => { const t = await json( `/json/new?${ encodeURIComponent( url ) }`, 'PUT' ); tabs[ name ] = { id: t.id, ...( await cdp( t.webSocketDebuggerUrl ) ) }; return tabs[ name ]; };
const front = async ( name ) => { await fetch( `http://127.0.0.1:${ PORT }/json/activate/${ tabs[ name ].id }` ); await sleep( 300 ); };
const waitFor = async ( tab, expr, ms = 120000 ) => { const t0 = Date.now(); while ( Date.now() - t0 < ms ) { const v = await tab.evaluate( expr ).catch( () => null ); if ( v ) return v; await sleep( 500 ); } throw new Error( 'timed out: ' + expr ); };
const state = ( name ) => tabs[ name ].evaluate( `(() => { const g = window.__game, s = g?.session; return g && { vis: document.visibilityState, runs: s ? ( s.authority === s.me ? 'me' : s.member( s.authority )?.name ?? 'nobody' ) : 'solo', tick: g.sim.tick, running: g.sim.running, others: g.avatars.count, seen: [ ...g.avatars.avatars.values() ].filter( ( a ) => a.hero ).length, members: s?.members.length }; })()` );
const fails = [];
setTimeout( async () => { console.log( 'the whole run timed out (6 min)' ); await quit(); rmSync( profile, { recursive: true, force: true } ); process.exit( 2 ); }, 360000 ).unref();
const check = ( ok, what ) => { console.log( ( ok ? '  ok   ' : '  FAIL ' ) + what ); if ( ! ok ) fails.push( what ); };

try {

	for ( let i = 0; i < 40; i ++ ) { try { await json( '/json/version' ); break; } catch { await sleep( 250 ); } }
	const A = await open( 'A', `${ BASE }/?${ T }host=1&auto=1&seed=7&name=Ann&overlay=0` );
	const code = await waitFor( A, 'window.__game?.session?.code' );
	await waitFor( A, 'window.__game?.sim.running' );
	check( true, `host loaded the world and runs it (code ${ code })` );
	const B = await open( 'B', `${ BASE }/?${ T }join=${ code }&name=Ben&overlay=0` );
	await waitFor( B, 'window.__game?.session?.status.get( window.__game.session.me )?.ready' );
	await sleep( 3000 );
	let a = await state( 'A' ), b = await state( 'B' );
	console.log( 'A', JSON.stringify( a ), '\nB', JSON.stringify( b ) );
	check( b.runs === 'me' && b.running, 'Ben (in front) runs the world while Ann is tabbed out' );
	check( b.seen === 1, 'Ben sees Ann' );
	check( await B.evaluate( `window.__game.session.seed` ) === 7, 'Ben has the host\'s seed' );
	await B.shot( join( OUT, 'coop-ben.png' ) );
	await front( 'A' );
	await sleep( 3000 );
	a = await state( 'A' ); b = await state( 'B' );
	console.log( 'A', JSON.stringify( a ), '\nB', JSON.stringify( b ) );
	check( a.runs === 'me' && a.running && b.runs === 'Ann' && ! b.running, 'Ann back in front: she runs it again' );
	check( a.seen === 1, 'Ann sees Ben' );
	// Ann turns toward Ben (he spawned 1.4 m to her right) so he's in her screenshot
	await A.evaluate( `(() => { const g = window.__game; g.player.yaw = - Math.PI / 2 + 0.25; g.player.x -= 2.5; })()` );
	await sleep( 1500 );
	await A.shot( join( OUT, 'coop-ann.png' ) );
	// Ben (tabbed out) punches the big crate (id 7) from where he stands: the host does it
	const p0 = await A.evaluate( `[ ...window.__game.sim.bodies.get( 9 ).s ].slice( 0, 3 )` );
	await B.evaluate( `window.__game.coop.act( { type: 'push', id: 9, impulse: [ 0, 15, -30 ] } )` );
	await sleep( 2500 );
	const p1 = await A.evaluate( `[ ...window.__game.sim.bodies.get( 9 ).s ].slice( 0, 3 )` );
	const pb = await B.evaluate( `[ ...window.__game.sim.bodies.get( 9 ).s ].slice( 0, 3 )` );
	check( p1[ 2 ] < p0[ 2 ] - 1 && Math.abs( pb[ 2 ] - p1[ 2 ] ) < 0.3, `Ben's punch rolled ball 9 at Ann's (z ${ p0[ 2 ].toFixed( 2 ) } → ${ p1[ 2 ].toFixed( 2 ) }), Ben's copy agrees (${ pb[ 2 ].toFixed( 2 ) })` );
	check( await B.evaluate( `( window.__game.coop.act( { type: 'time', hour: 3 } ), window.__game.sim.clock.hour > 4 )` ), 'a guest can\'t change the time' );
	// Ben edits his look (in front, Ann watching from behind): a slider drag goes out live, at most ~8 a second; a
	// colour picked just before "done" goes out at done; Ann's view of him changes
	await front( 'B' );
	await sleep( 1500 );
	const benId = await B.evaluate( `window.__game.session.me` );
	await B.evaluate( `(() => { const g = window.__game; g.sent = 0; const s = g.session, f = s.setLook.bind( s ); s.setLook = ( l ) => { g.sent ++; f( l ); }; g.openCreator(); })()` );
	check( await B.evaluate( `!! window.__game.creator?.open` ), 'the creator opened on Ben\'s screen' );
	await B.evaluate( `(async () => { const r = document.querySelector( '#creator input[type=range]' ); for ( let i = 1; i <= 16; i ++ ) { r.value = String( i * 0.05 ); r.dispatchEvent( new Event( 'input' ) ); await new Promise( ( k ) => setTimeout( k, 16 ) ); } })()` );
	await sleep( 400 );
	const live = await A.evaluate( `window.__game.coop.players.get( '${ benId }' )?.look?.height` );
	const sent = await B.evaluate( `window.__game.sent` );
	check( Math.abs( live - 0.8 ) < 1e-6 && sent >= 2 && sent <= 5, `the slider reached Ann while Ben dragged it (height ${ live }; ${ sent } messages for 16 steps)` );
	await B.evaluate( `(() => { const c = document.querySelector( '#creator input[type=color]' ); c.value = '#d02040'; c.dispatchEvent( new Event( 'input' ) ); document.querySelector( '#creator .done' ).click(); })()` );
	await sleep( 250 );
	const colours = await A.evaluate( `window.__game.coop.players.get( '${ benId }' )?.look?.colours` );
	const first = await B.evaluate( `document.querySelector( '#creator' ) && window.__game.session.look.colours` );
	const group = Object.keys( first ).find( ( k ) => first[ k ] === '#d02040' );
	check( group && colours?.[ group ] === '#d02040' && ! await B.evaluate( `window.__game.creator.open` ), `the colour picked before "done" reached Ann at once (${ group })` );
	await front( 'A' );
	await sleep( 1500 );
	const seenLook = await A.evaluate( `window.__game.avatars.avatars.get( '${ benId }' )?.look` );
	check( seenLook?.height === 0.8 && seenLook.colours[ group ] === '#d02040', 'Ann\'s avatar of Ben wears the new look' );
	await A.evaluate( `(() => { const g = window.__game; g.player.yaw = - Math.PI / 2 + 0.25; })()` );
	await sleep( 800 );
	await A.shot( join( OUT, 'coop-look.png' ) );
	// chat, with real key presses: Ann (in front) presses Enter, types (W, among others: she mustn't walk) and sends;
	// Ben answers from his tab; each sees the other's line
	const key = ( tab, k, code = k ) => Promise.all( [ 'keyDown', 'keyUp' ].map( ( type ) => tab.send( 'Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: k === 'Enter' ? 13 : 0, ...( type === 'keyDown' && k === 'Enter' ? { text: '\r' } : {} ) } ) ) );
	const say = async ( tab, text ) => { await key( tab, 'Enter' ); await sleep( 150 ); await tab.send( 'Input.insertText', { text } ); await sleep( 150 ); const typing = await tab.evaluate( `[ window.__game.chat.typing, window.__game.player.keys.size ]` ); await key( tab, 'Enter' ); await sleep( 400 ); return typing; };
	const logOf = ( tab ) => tab.evaluate( `[ ...window.__game.chat.log.children ].map( ( r ) => r.textContent )` );
	const [ typing, held ] = await say( A, 'hello from Ann, wasd <b>not bold</b>' );
	check( typing && held === 0, 'Enter opened Ann\'s chat line; her keys typed, not walked' );
	check( ( await logOf( B ) ).includes( 'Ann: hello from Ann, wasd <b>not bold</b>' ), 'Ben got Ann\'s message (as plain text)' );
	check( ! await A.evaluate( `window.__game.chat.typing` ), 'the line closed after sending' );
	await front( 'B' );
	await say( B, 'hi Ann 👋' );
	await front( 'A' );
	check( ( await logOf( A ) ).includes( 'Ben: hi Ann 👋' ), 'Ann (tabbed out at the time) got Ben\'s answer' );
	await key( A, 'Enter' );
	await A.send( 'Input.insertText', { text: 'typing a third…' } );
	await sleep( 300 );
	await A.shot( join( OUT, 'coop-chat.png' ) );
	await key( A, 'Escape' );
	// cheats: off at first (Ben's !fly refused); Ann allows them, Ben's !time and !moon change the clock for both,
	// his !fly works; Ann turns them off and Ben lands. All typed for real
	const lastLines = async ( tab, n = 3 ) => ( await logOf( tab ) ).slice( - n ).join( ' | ' );
	await front( 'B' );
	await say( B, '!fly' );
	check( ! await B.evaluate( `window.__game.player.fly` ) && /only the host/.test( await lastLines( B ) ), `cheats off: Ben's !fly refused (${ await lastLines( B, 1 ) })` );
	await front( 'A' );
	await say( A, '!cheats on' );
	check( await A.evaluate( `window.__game.cheats` ), 'Ann allowed cheats' );
	await front( 'B' );
	await sleep( 500 );
	check( await B.evaluate( `window.__game.cheats` ) && /Cheats are allowed/.test( await lastLines( B, 6 ) ), 'Ben was told cheats are allowed' );
	await say( B, '!time 6:30' );
	await say( B, '!timespeed stop' );
	await sleep( 600 );
	const hourA = await A.evaluate( `window.__game.sim.clock.hour` ), hourB = await B.evaluate( `window.__game.sim.clock.hour` );
	check( Math.abs( hourA - 6.5 ) < 0.02 && Math.abs( hourB - 6.5 ) < 0.02, `Ben's !time 6:30 set the clock for both (${ hourA.toFixed( 3 ) }, ${ hourB.toFixed( 3 ) })` );
	await say( B, '!moon full' );
	await sleep( 600 );
	const ageB = await B.evaluate( `window.__forest.moonAge` ), upB = await B.evaluate( `window.__forest.moonDir.y` );
	await front( 'A' ); // (a tab behind draws nothing: its sky is read in front)
	await sleep( 500 );
	const ageA = await A.evaluate( `window.__forest.moonAge` ), upA = await A.evaluate( `window.__forest.moonDir.y` );
	await front( 'B' );
	check( Math.abs( ageB - 0.5 ) < 0.04 && Math.abs( ageA - ageB ) < 0.01 && upA > 0.2 && upB > 0.2, `!moon full: the same full moon, up in the sky, for both (age ${ ageA.toFixed( 3 ) } / ${ ageB.toFixed( 3 ) }, elevation ${ upA.toFixed( 2 ) } / ${ upB.toFixed( 2 ) })` );
	await say( B, '!fly' );
	check( await B.evaluate( `window.__game.player.fly` ), 'Ben flies' );
	await say( B, '!bogus' );
	check( /No command !bogus/.test( await lastLines( B, 1 ) ), 'an unknown command is answered' );
	await front( 'A' );
	await say( A, '!cheats off' );
	await front( 'B' );
	await sleep( 500 );
	check( ! await B.evaluate( `window.__game.player.fly` ) && ! await B.evaluate( `window.__game.cheats` ), 'cheats off: Ben landed' );
	// the map: Ann's waypoint shows on Ben's map in her colour, and each sees the other on it
	await front( 'A' );
	await A.evaluate( `window.__game.fullMap.setWaypoint( [ 120, - 340 ] )` );
	await sleep( 600 );
	await front( 'B' );
	await sleep( 600 );
	const seen = await B.evaluate( `JSON.stringify( window.__game.mapMarkers().map( ( m ) => [ m.kind, Math.round( m.x ), Math.round( m.z ), m.color, m.name ?? '' ] ) )` );
	const list = JSON.parse( seen ), annWp = list.find( ( m ) => m[ 0 ] === 'waypoint' ), ann = list.find( ( m ) => m[ 0 ] === 'player' );
	check( annWp && annWp[ 1 ] === 120 && annWp[ 2 ] === - 340 && ann && annWp[ 3 ] === ann[ 3 ] && ann[ 4 ] === 'Ann', `Ben's map shows Ann and her waypoint, in her colour (${ seen })` );
	check( await B.evaluate( `window.__game.minimap.visible && !! document.querySelector( '#minimap canvas' ).width` ), 'Ben\'s minimap is drawn' );
	await B.shot( join( OUT, 'coop-map.png' ) );
	// the menu: Esc opens it (the mouse isn't captured here), Tab goes to Players: both players listed; a guest can't
	// allow cheats; Esc goes back, then closes
	await B.evaluate( `window.__game.menu.close()` ); // (it opens by itself if the tab switch took the mouse)
	await sleep( 400 );
	await key( B, 'Escape', 'Escape' );
	await sleep( 200 );
	check( await B.evaluate( `window.__game.menu.isOpen && window.__game.menu.page === null` ), 'Esc opened Ben\'s menu' );
	await sleep( 300 );
	await key( B, 'Tab', 'Tab' );
	await sleep( 300 );
	check( await B.evaluate( `window.__game.menu.page === 'players' && document.querySelectorAll( '#game-menu .party .member' ).length === 2` ), 'Tab: the Players page, both players in it' );
	check( await B.evaluate( `[ ...document.querySelectorAll( '#game-menu .page:not([hidden]) .choices button' ) ].every( ( b ) => b.disabled )` ), 'a guest can\'t allow cheats' );
	await B.shot( join( OUT, 'menu-players.png' ) );
	await key( B, 'Escape', 'Escape' );
	await sleep( 200 );
	check( await B.evaluate( `window.__game.menu.isOpen && window.__game.menu.page === null` ), 'Esc: back to the menu\'s first page' );
	await B.evaluate( `[ ...document.querySelectorAll( '#game-menu .nav' ) ].find( ( b ) => b.textContent === 'Settings' ).click()` );
	await sleep( 300 );
	await B.shot( join( OUT, 'menu-settings.png' ) );
	await key( B, 'Escape', 'Escape' ); await sleep( 200 ); await key( B, 'Escape', 'Escape' ); await sleep( 200 );
	check( ! await B.evaluate( `window.__game.menu.isOpen` ), 'Esc again: closed' );
	// M: the full map, opened and closed again; the minimap stays up
	await key( B, 'm', 'KeyM' ); await sleep( 300 );
	check( await B.evaluate( `window.__game.menu.isOpen && window.__game.menu.page === 'map'` ), 'M opens the full map' );
	await key( B, 'm', 'KeyM' ); await sleep( 300 );
	check( await B.evaluate( `! window.__game.menu.isOpen && window.__game.minimap.visible` ), 'M again closes it; the minimap is still up' );
	// joins and leaves in the chat, by name
	check( ( await logOf( A ) ).some( ( t ) => /Ben joined/.test( t ) ), 'Ann\'s chat: "Ben joined"' );
	const bLog = B.log; await B.evaluate( `window.__game.session.leave()` ).catch( () => null );
	for ( let i = 0; i < 20 && ! ( await logOf( A ) ).some( ( t ) => /Ben left/.test( t ) ); i ++ ) await sleep( 300 );
	const aLog = await logOf( A );
	check( aLog.some( ( t ) => /Ben left/.test( t ) ) && ! aLog.some( ( t ) => /[Ss]omeone/.test( t ) ), `Ann's chat: "Ben left" (${ aLog.slice( - 3 ).join( ' | ' ) })` );
	bLog.length = 0; // (Ben's game after leaving: not checked)
	for ( const [ n, t ] of Object.entries( tabs ) ) if ( t.log.length ) console.log( `${ n } errors:\n  ` + t.log.slice( - 8 ).join( '\n  ' ) );
	check( Object.values( tabs ).every( ( t ) => t.log.length === 0 ), 'no errors in either tab' );

} catch ( e ) {

	console.error( e );
	fails.push( String( e ) );

} finally {

	for ( const t of Object.values( tabs ) ) t.close();
	await quit();
	rmSync( profile, { recursive: true, force: true } );
	console.log( fails.length ? `${ fails.length } FAILED` : 'all passed' );
	process.exit( fails.length ? 1 : 0 );

}
