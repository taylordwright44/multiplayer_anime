// Voice chat between two players over real Netlib (voice.js): two tabs of one headed Chrome window, Chrome's fake
// microphone (a beep) and camera prompt answered. Checks: push-to-talk, hearing both ways, silence when let go,
// proximity (the voice at the character) and global (centred), mute, the host turning voice off.
// Needs the internet (Netlib's signalling server). Usage: node tools/voice-tabs.mjs [--url=http://localhost:5180] [--out=dir]

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const arg = ( k, d ) => process.argv.find( ( a ) => a.startsWith( `--${ k }=` ) )?.split( '=' ).slice( 1 ).join( '=' ) ?? d;
const BASE = arg( 'url', 'http://localhost:5180' ), OUT = arg( 'out', tmpdir() );
const PORT = 9400 + Math.floor( Math.random() * 400 );
const sleep = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
const FLAGS = [ '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--enable-unsafe-webgpu', '--ozone-platform=x11', '--use-angle=vulkan', '--enable-features=Vulkan,VulkanFromANGLE' ];

const profile = mkdtempSync( join( tmpdir(), 'cel-coop-voice-' ) );
const chrome = spawn( process.env.CHROME ?? 'google-chrome', [ ...FLAGS, '--no-first-run', '--no-default-browser-check', `--remote-debugging-port=${ PORT }`, `--user-data-dir=${ profile }`, '--window-size=1280,760', 'about:blank' ], { stdio: 'ignore', env: { ...process.env, __GL_SHADER_DISK_CACHE: '0' } } );
// closing Chrome: asked, then forced if it's still there 3 s later (with a microphone open it may ignore the first)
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
setTimeout( async () => { console.log( 'the whole run timed out (5 min)' ); await quit(); rmSync( profile, { recursive: true, force: true } ); process.exit( 2 ); }, 300000 ).unref();
const check = ( ok, what ) => { console.log( ( ok ? '  ok   ' : '  FAIL ' ) + what ); if ( ! ok ) fails.push( what ); };


// how loud a voice arrives (RMS of what B's analyser hears from A), measured right now
const heard = ( tab, who ) => tab.evaluate( `(() => { const g = window.__game, s = g.session, id = s.members.find( ( m ) => m.name === '${ who }' )?.id, r = g.voice.remotes.get( id );
	if ( ! r ) return -1; r.analyser.getFloatTimeDomainData( r.buf ); let q = 0; for ( const v of r.buf ) q += v * v; return Math.sqrt( q / r.buf.length ); })()` );
const peak = async ( tab, who, ms = 1500 ) => { let m = -1; const t0 = Date.now(); while ( Date.now() - t0 < ms ) { m = Math.max( m, await heard( tab, who ) ); await sleep( 100 ); } return m; };

try {

	for ( let i = 0; i < 40; i ++ ) { try { await json( '/json/version' ); break; } catch { await sleep( 250 ); } }
	const A = await open( 'A', `${ BASE }/?host=1&auto=1&seed=7&name=Ann&voice=proximity&overlay=0` );
	const code = await waitFor( A, 'window.__game?.session?.code' );
	await waitFor( A, 'window.__game?.sim.running' );
	check( true, `Ann hosts over Netlib with proximity voice (code ${ code })` );
	const B = await open( 'B', `${ BASE }/?join=${ code }&name=Ben&overlay=0` );
	await waitFor( B, 'window.__game?.session?.status.get( window.__game.session.me )?.ready' );
	check( await B.evaluate( 'window.__game.voice.mode' ) === 'proximity', 'Ben gets the host\'s voice mode' );

	// Ann holds push-to-talk: the microphone (Chrome's fake one: a beep) is asked for, added to the connection
	await front( 'A' );
	await A.evaluate( 'window.__game.talk( true )' );
	await waitFor( A, `window.__game.voice.state === 'ready'`, 15000 );
	check( await A.evaluate( 'window.__game.voice.transmitting' ), 'Ann: microphone ready, transmitting while T is held' );
	await waitFor( B, `window.__game.voice.remotes.size > 0`, 20000 ).catch( () => null );
	await front( 'B' );
	// (bringing Ben's tab forward blurs Ann's window, which lets go of push-to-talk, as a missed key-up would: held again)
	check( ! await A.evaluate( 'window.__game.voice.transmitting' ), 'Ann\'s window loses focus: push-to-talk let go' );
	await A.evaluate( 'window.__game.talk( true )' );
	const t0 = Date.now(); let on = -1;
	while ( Date.now() - t0 < 8000 && on <= 0.02 ) { on = Math.max( on, await heard( B, 'Ann' ) ); await sleep( 100 ); }
	console.log( `   (first heard after ${ Date.now() - t0 } ms)` );
	check( on > 0.02, `Ben hears Ann (level ${ on.toFixed( 3 ) })` );
	await sleep( 600 );
	check( await B.evaluate( `window.__game.coop.players.get( window.__game.session.members.find( ( m ) => m.name === 'Ann' ).id )?.talking === true` ), 'Ben sees Ann talking (her tag)' );
	const panB = await B.evaluate( `(() => { const g = window.__game, id = g.session.members.find( ( m ) => m.name === 'Ann' ).id, r = g.voice.remotes.get( id ), p = g.coop.players.get( id ).pose;
		return { model: r.panner.panningModel, x: r.panner.positionX.value, z: r.panner.positionZ.value, px: p.x, pz: p.z }; })()` );
	check( panB.model === 'HRTF' && Math.hypot( panB.x - panB.px, panB.z - panB.pz ) < 1.5, `proximity: Ann's voice comes from her character (${ JSON.stringify( panB ) })` );

	// let go: silence (the track is disabled: WebRTC sends silence)
	await A.evaluate( 'window.__game.talk( false )' );
	await sleep( 800 );
	const off = await peak( B, 'Ann', 1200 );
	check( off >= 0 && off < 0.005, `Ann lets go of T: silence at Ben (level ${ off.toFixed( 4 ) })` );

	// Ben talks back
	await B.evaluate( 'window.__game.talk( true )' );
	await waitFor( B, `window.__game.voice.state === 'ready'`, 15000 );
	await waitFor( A, `window.__game.voice.remotes.size > 0`, 20000 ).catch( () => null );
	const back = await peak( A, 'Ben' );
	check( back > 0.02, `Ann hears Ben (level ${ back.toFixed( 3 ) })` );
	await B.evaluate( 'window.__game.talk( false )' );

	// Ben mutes Ann
	await A.evaluate( 'window.__game.talk( true )' );
	await B.evaluate( `window.__game.voice.mute( window.__game.session.members.find( ( m ) => m.name === 'Ann' ).id, true )` );
	check( await B.evaluate( `[ ...window.__game.voice.remotes.values() ][ 0 ].gain.gain.value` ) === 0, 'Ben mutes Ann: her voice\'s gain 0 (here only)' );
	await B.evaluate( `window.__game.voice.mute( window.__game.session.members.find( ( m ) => m.name === 'Ann' ).id, false )` );

	// the host switches to global: everyone centred
	await A.evaluate( `window.__game.session.setConfig( { voice: 'global' } )` );
	await sleep( 1500 );
	const g = await B.evaluate( `(() => { const g = window.__game, r = [ ...g.voice.remotes.values() ][ 0 ], c = g.camera.position; return { mode: g.voice.mode, model: r.panner.panningModel, d: Math.hypot( r.panner.positionX.value - c.x, r.panner.positionZ.value - c.z ) }; })()` );
	check( g.mode === 'global' && g.model === 'equalpower' && g.d < 1, `global: Ann's voice centred on Ben (${ JSON.stringify( g ) })` );
	check( await peak( B, 'Ann' ) > 0.02, 'global: Ben still hears her' );
	await B.shot( join( OUT, 'voice-ben.png' ) );

	// the host turns voice off: tracks removed, the pill gone
	await A.evaluate( `window.__game.session.setConfig( { voice: 'none' } )` );
	await sleep( 2500 );
	const none = await A.evaluate( `(() => { const g = window.__game; return { state: g.voice.state, tx: g.voice.transmitting, senders: [ ...window.__game.session.t.net.peers.values() ][ 0 ].conn.getSenders().filter( ( s ) => s.track ).length, hud: document.querySelector( '#voice-hud' ).hidden }; })()` );
	check( none.state === 'none' && ! none.tx && none.senders === 0 && none.hud, `voice off: Ann sends nothing, no pill (${ JSON.stringify( none ) })` );
	check( await B.evaluate( `!! window.__game.session?.code && window.__game.session.members.length === 2` ), 'the session carries on (data channels unharmed by the renegotiations)' );

	for ( const [ n, t ] of Object.entries( tabs ) ) if ( t.log.length ) console.log( n, 'errors:', t.log.slice( 0, 5 ) );

} catch ( e ) {

	console.log( 'FAIL', e.message ); fails.push( e.message );

} finally {

	for ( const t of Object.values( tabs ) ) t.close();
	await quit();
	rmSync( profile, { recursive: true, force: true } );

}

console.log( fails.length ? `${ fails.length } failed` : 'all passed' );
process.exit( fails.length ? 1 : 0 );
