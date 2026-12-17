// Drives the network lab (netlab.html) in one headed Chrome window: a host and two guests as tabs; bringing a tab to
// the front hides the others (real visibility changes, real background throttling). Checks who runs the world and
// that it never goes back. Usage: node tools/lab-tabs.mjs [--netlib] [--url=http://localhost:5180]
//
// (needs the dev server: npm run dev)

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const arg = ( k, d ) => process.argv.find( ( a ) => a.startsWith( `--${ k }=` ) )?.split( '=' ).slice( 1 ).join( '=' ) ?? d;
const BASE = arg( 'url', 'http://localhost:5180' );
const T = process.argv.includes( '--netlib' ) ? '' : 't=loop&';
const PORT = 9400 + Math.floor( Math.random() * 400 );
const sleep = ( ms ) => new Promise( ( r ) => setTimeout( r, ms ) );

const profile = mkdtempSync( join( tmpdir(), 'cel-coop-chrome-' ) );
const chrome = spawn( process.env.CHROME ?? 'google-chrome', [ '--no-first-run', '--no-default-browser-check', `--remote-debugging-port=${ PORT }`, `--user-data-dir=${ profile }`, '--window-size=1100,760', 'about:blank' ], { stdio: 'ignore' } );

const json = async ( path, method = 'GET' ) => ( await fetch( `http://127.0.0.1:${ PORT }${ path }`, { method } ) ).json();
async function cdp( wsUrl ) {

	const ws = new WebSocket( wsUrl );
	await new Promise( ( r, j ) => { ws.onopen = r; ws.onerror = j; } );
	let id = 0;
	const pending = new Map();
	ws.onmessage = ( e ) => { const m = JSON.parse( e.data ); if ( m.id && pending.has( m.id ) ) { pending.get( m.id )( m ); pending.delete( m.id ); } };
	const send = ( method, params = {} ) => new Promise( ( r ) => { const i = ++ id; pending.set( i, r ); ws.send( JSON.stringify( { id: i, method, params } ) ); } );
	const evaluate = async ( expr ) => { const r = await send( 'Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true } ); if ( r.result?.exceptionDetails ) throw new Error( JSON.stringify( r.result.exceptionDetails ).slice( 0, 400 ) ); return r.result?.result?.value; };
	return { send, evaluate, close: () => ws.close() };

}

const tabs = {};
async function open( name, url ) {

	const t = await json( `/json/new?${ encodeURIComponent( url ) }`, 'PUT' );
	tabs[ name ] = { id: t.id, ...( await cdp( t.webSocketDebuggerUrl ) ) };
	return tabs[ name ];

}

const front = async ( name ) => { await fetch( `http://127.0.0.1:${ PORT }/json/activate/${ tabs[ name ].id }` ); await sleep( 300 ); };
const state = ( name ) => tabs[ name ].evaluate( `(() => { const s = window.__lab?.session, sim = window.__lab?.sim; return s && { name: s.name, vis: document.visibilityState, auth: s.authority && s.member( s.authority )?.name, mine: s.mine, term: s.term, tick: sim?.tick ?? -1, running: !! sim?.running, members: s.members.length, ended: s.ended, handoffs: s.stats.handoffs, claims: s.stats.claims }; })()` );
const all = async () => Object.fromEntries( await Promise.all( Object.keys( tabs ).map( async ( n ) => [ n, await state( n ) ] ) ) );
const fails = [];
const check = ( ok, what ) => { console.log( ( ok ? '  ok   ' : '  FAIL ' ) + what ); if ( ! ok ) fails.push( what ); };
const show = ( s ) => Object.values( s ).map( ( v ) => v && `${ v.name }${ v.vis === 'visible' ? '' : '(hidden)' }: run by ${ v.auth ?? 'nobody' } t${ v.tick }${ v.running ? '*' : '' }` ).join( ' | ' );

try {

	for ( let i = 0; i < 40; i ++ ) { try { await json( '/json/version' ); break; } catch { await sleep( 250 ); } }
	const A = await open( 'A', `${ BASE }/netlab.html?${ T }name=Ann&host=1&auto=1` );
	let code = null;
	for ( let i = 0; i < 60 && ! code; i ++ ) { await sleep( 250 ); code = await A.evaluate( 'window.__lab?.session?.code ?? null' ); }
	check( !! code, `host made a session (code ${ code })` );
	await open( 'B', `${ BASE }/netlab.html?${ T }name=Ben&join=${ code }` );
	await sleep( 2500 );
	await open( 'C', `${ BASE }/netlab.html?${ T }name=Cat&join=${ code }` );
	await sleep( 2500 );
	let s = await all();
	console.log( show( s ) );
	check( Object.values( s ).every( ( v ) => v?.members === 3 ), 'three players on every roster' );

	const ticks = () => Object.values( s ).map( ( v ) => v.tick );
	let lastMax = 0;
	const step = async ( who, label, expect ) => {

		await front( who );
		await sleep( 2500 );
		s = await all();
		console.log( `${ label }:  ${ show( s ) }` );
		const runners = Object.values( s ).filter( ( v ) => v.running );
		check( runners.length === 1 && runners[ 0 ].name === expect, `${ label }: ${ expect } runs the world (running: ${ runners.map( ( r ) => r.name ) })` );
		check( Object.values( s ).every( ( v ) => v.auth === expect ), `${ label }: everyone agrees` );
		const max = Math.max( ...ticks() );
		check( max > lastMax, `${ label }: the world moved on (tick ${ lastMax } → ${ max })` );
		lastMax = max;

	};

	await step( 'A', 'host in front', 'Ann' );
	await step( 'B', 'Ben in front (host tabbed out)', 'Ben' );
	// a hidden tab still applies snapshots: Ann's copy keeps up while she's away
	const annTick = s.A.tick;
	await sleep( 6000 );
	s = await all();
	check( s.A.tick > annTick + 200, `hidden host's copy keeps up (tick ${ annTick } → ${ s.A.tick }; Ben ${ s.B.tick })` );
	await step( 'C', 'Cat in front', 'Cat' );
	await step( 'A', 'host back in front', 'Ann' );
	// a punch from Cat (tabbed out: the request still reaches the host, who runs the world) on a ball (id 8); everyone sees it move
	const x0 = await tabs.A.evaluate( `__lab.sim.bodies.get( 8 ).s[ 0 ]` );
	await tabs.C.evaluate( `__lab.coop.act( { type: 'push', id: 8, impulse: [ 30, 15, 0 ] } )` );
	await sleep( 2000 );
	const [ xa, xb ] = [ await tabs.A.evaluate( `__lab.sim.bodies.get( 8 ).s[ 0 ]` ), await tabs.B.evaluate( `__lab.sim.bodies.get( 8 ).s[ 0 ]` ) ];
	check( xa > x0 + 1 && Math.abs( xa - xb ) < 0.2, `Cat's punch rolled the ball at the host (x ${ x0.toFixed( 2 ) } → ${ xa.toFixed( 2 ) }), Ben sees it there (${ xb.toFixed( 2 ) })` );
	await tabs.A.evaluate( `__lab.session.kick( __lab.session.members.find( ( m ) => m.name === 'Cat' ).id )` );
	await sleep( 1500 );
	s = await all();
	check( s.C.ended && s.A.members === 2 && s.B.members === 2, `Cat kicked (Cat ended: ${ s.C.ended }, rosters ${ s.A.members }/${ s.B.members })` );
	console.log( 'host log:\n' + ( await tabs.A.evaluate( '__lab.logLines.join("\\n")' ) ) );
	console.log( 'Ben log:\n' + ( await tabs.B.evaluate( '__lab.logLines.join("\\n")' ) ) );

} catch ( e ) {

	console.error( e );
	fails.push( String( e ) );

} finally {

	for ( const t of Object.values( tabs ) ) t.close();
	chrome.kill();
	await sleep( 500 );
	rmSync( profile, { recursive: true, force: true } );
	console.log( fails.length ? `${ fails.length } FAILED` : 'all passed' );
	process.exit( fails.length ? 1 : 0 );

}
