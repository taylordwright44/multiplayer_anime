// A guest's punch in the real game, timed: Ann hosts (and runs the world: her window is visible), Ben plays in a
// second window beside it (visible too), both with a fixed network delay each way (the loopback transport's lag).
// Ben punches a crate; Ben's page counts the time until it has moved 3 cm on his screen (it's at rest before), with prediction and without
// (predict=0), and checks that after it settles his crate is where Ann's is.
// Usage: node tools/predict-windows.mjs [--lag=100] [--url=http://localhost:5180] [--out=dir]

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const arg = ( k, d ) => process.argv.find( ( a ) => a.startsWith( `--${ k }=` ) )?.split( '=' ).slice( 1 ).join( '=' ) ?? d;
const BASE = arg( 'url', 'http://localhost:5180' ), OUT = arg( 'out', tmpdir() ), LAG = Number( arg( 'lag', 100 ) );
const PORT = 9400 + Math.floor( Math.random() * 400 );
const sleep = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );
const FLAGS = [ '--enable-unsafe-webgpu', '--ozone-platform=x11', '--use-angle=vulkan', '--enable-features=Vulkan,VulkanFromANGLE', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows' ];

const profile = mkdtempSync( join( tmpdir(), 'cel-coop-chrome-' ) );
const chrome = spawn( process.env.CHROME ?? 'google-chrome', [ ...FLAGS, '--no-first-run', '--no-default-browser-check', `--remote-debugging-port=${ PORT }`, `--user-data-dir=${ profile }`, '--window-size=760,520', '--window-position=0,0', 'about:blank' ], { stdio: 'ignore', env: { ...process.env, __GL_SHADER_DISK_CACHE: '0' } } );

async function cdp( wsUrl ) {

	const ws = new WebSocket( wsUrl );
	await new Promise( ( r, j ) => { ws.onopen = r; ws.onerror = j; } );
	let id = 0;
	const pending = new Map(), log = [];
	ws.onmessage = ( e ) => {

		const m = JSON.parse( e.data );
		if ( m.id && pending.has( m.id ) ) { pending.get( m.id )( m ); pending.delete( m.id ); }
		if ( m.method === 'Runtime.exceptionThrown' ) log.push( m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text );

	};
	const send = ( method, params = {} ) => new Promise( ( r ) => { const i = ++ id; pending.set( i, r ); ws.send( JSON.stringify( { id: i, method, params } ) ); } );
	const evaluate = async ( expr ) => { const r = await send( 'Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true } ); if ( r.result?.exceptionDetails ) throw new Error( JSON.stringify( r.result.exceptionDetails ).slice( 0, 400 ) ); return r.result?.result?.value; };
	const shot = async ( file ) => { const r = await send( 'Page.captureScreenshot', { format: 'png' } ); writeFileSync( file, Buffer.from( r.result.data, 'base64' ) ); };
	return { send, evaluate, shot, log, close: () => ws.close() };

}

const fails = [];
const check = ( ok, what ) => { console.log( ( ok ? '  ok   ' : '  FAIL ' ) + what ); if ( ! ok ) fails.push( what ); };
const waitFor = async ( tab, expr, ms = 120000 ) => { const t0 = Date.now(); while ( Date.now() - t0 < ms ) { const v = await tab.evaluate( expr ).catch( () => null ); if ( v ) return v; await sleep( 500 ); } throw new Error( 'timed out: ' + expr ); };
const pages = [];

try {

	let ver;
	for ( let i = 0; i < 40; i ++ ) { try { ver = await ( await fetch( `http://127.0.0.1:${ PORT }/json/version` ) ).json(); break; } catch { await sleep( 250 ); } }
	const browser = await cdp( ver.webSocketDebuggerUrl );
	// a page in a window of its own (both visible at once: side by side)
	const open = async ( url, left ) => {

		const { result } = await browser.send( 'Target.createTarget', { url, newWindow: true, left, top: 0, width: 760, height: 520 } );
		const list = await ( await fetch( `http://127.0.0.1:${ PORT }/json/list` ) ).json();
		const p = await cdp( list.find( ( t ) => t.id === result.targetId ).webSocketDebuggerUrl );
		pages.push( p );
		return p;

	};
	const q = `t=loop&lag=${ LAG }&overlay=0`;

	for ( const predict of [ true, false ] ) {

		const A = await open( `${ BASE }/?${ q }&host=1&auto=1&seed=7&name=Ann`, 0 );
		const code = await waitFor( A, 'window.__game?.sim.running && window.__game.session.code' );
		const B = await open( `${ BASE }/?${ q }&join=${ code }&name=Ben${ predict ? '' : '&predict=0' }`, 780 );
		await waitFor( B, 'window.__game?.session?.status.get( window.__game.session.me )?.ready' );
		await sleep( 4000 );
		const vis = [ await A.evaluate( 'document.visibilityState' ), await B.evaluate( 'document.visibilityState' ) ];
		const runs = await B.evaluate( `(() => { const s = window.__game.session; return s.member( s.authority )?.name; })()` );
		check( vis.join() === 'visible,visible' && runs === 'Ann', `both windows visible (${ vis }), Ann runs the world (${ runs })` );

		// Ben punches the crate on top of the stack (6); his page times it until the ball moves 1 cm on his screen (frames drawn, so what he sees)
		// (first: the crate at rest on both sides)
		await waitFor( A, `! window.__game.sim.bodies.get( 6 ).awake`, 30000 ).catch( () => {} );
		await sleep( 500 );
		const { ms, trace } = await B.evaluate( `new Promise( ( done ) => {
			const g = window.__game, m = g.bodiesView.meshes.get( 6 ), p0 = m.position.clone(), t0 = performance.now(), trace = [];
			g.coop.act( { type: 'push', id: 6, impulse: [ 0, 30, - 50 ] } );
			const look = () => {
				const b = g.sim.bodies.get( 6 ), t = performance.now() - t0;
				trace.push( [ Math.round( t ), +m.position.distanceTo( p0 ).toFixed( 3 ), b.pred ? 'P' : '-', b.awake ? 'awake' : 'asleep' ] );
				if ( m.position.distanceTo( p0 ) > 0.03 ) done( { ms: t, trace } ); else if ( t > 3000 ) done( { ms: -1, trace } ); else requestAnimationFrame( look );
			};
			requestAnimationFrame( look );
		} )` );
		if ( process.argv.includes( '--trace' ) ) console.log( '  ' + trace.map( ( r ) => r.join( ' ' ) ).join( '\n  ' ) );
		console.log( `  ${ predict ? 'with' : 'without' } prediction, ${ LAG } ms each way: the crate moved on Ben's screen after ${ ms.toFixed( 0 ) } ms` );
		if ( predict ) check( ms >= 0 && ms < 60, 'with prediction: at once (within a few frames)' );
		else check( ms > 2 * LAG, 'without: after the round trip, as before' );
		// settled (asleep at Ann's): Ben's ball (as he sees it) where Ann's is
		await sleep( 1500 );
		await waitFor( A, `! window.__game.sim.bodies.get( 6 ).awake`, 30000 ).catch( () => console.log( '  (still moving after 30 s)' ) );
		await sleep( 1000 );
		const where = ( tab ) => tab.evaluate( `window.__game.bodiesView.meshes.get( 6 ).position.toArray()` );
		const [ a, b ] = [ await where( A ), await where( B ) ];
		const d = Math.hypot( a[ 0 ] - b[ 0 ], a[ 1 ] - b[ 1 ], a[ 2 ] - b[ 2 ] );
		check( d < 0.05 && ! await B.evaluate( `!! window.__game.sim.bodies.get( 6 ).pred` ), `settled: Ben's crate is where Ann's is (${ ( d * 1000 ).toFixed( 1 ) } mm apart)` );
		if ( predict ) { await B.shot( join( OUT, 'predict-ben.png' ) ); await A.shot( join( OUT, 'predict-ann.png' ) ); }
		for ( const [ n, p ] of [ [ 'Ann', A ], [ 'Ben', B ] ] ) if ( p.log.length ) console.log( `${ n } errors:\n  ` + p.log.slice( - 6 ).join( '\n  ' ) );
		check( ! A.log.length && ! B.log.length, 'no errors' );
		for ( const p of [ B, A ] ) { await p.send( 'Page.close' ).catch( () => {} ); p.close(); }
		pages.length = 0;
		await sleep( 1500 );

	}

	browser.close();

} catch ( e ) {

	console.error( e );
	fails.push( String( e ) );

} finally {

	for ( const p of pages ) p.close();
	chrome.kill();
	await sleep( 800 );
	rmSync( profile, { recursive: true, force: true } );
	console.log( fails.length ? `${ fails.length } FAILED` : 'all passed' );
	process.exit( fails.length ? 1 : 0 );

}
