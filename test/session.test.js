// The session's admission and authority handoff, over an in-memory network that's flushed by hand.
// node --test test/

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Session } from '../src/net/session.js';

let clock = 0;
const now = () => clock;

// net: null — instant and in order; or { rnd, lossy } — 20–150 ms latency, reliable messages in order per pair,
// unreliable ones reordered and (lossy) 5 % lost
class Hub {

	constructor( net = null ) { this.nodes = new Map(); this.queue = []; this.cut = new Set(); this.net = net; this.lastDue = new Map(); }
	push( item ) {

		if ( ! this.net ) { this.queue.push( item ); return; }
		const [ to, ev, from, channel ] = item;
		if ( ev === 'message' && channel === 'unreliable' && this.net.lossy && this.net.rnd() < 0.05 ) return;
		let due = clock + 20 + this.net.rnd() * 130;
		if ( ev !== 'message' || channel === 'reliable' ) { const k = from + '>' + to; due = Math.max( due, this.lastDue.get( k ) ?? 0 ); this.lastDue.set( k, due ); }
		this.queue.push( Object.assign( item, { due } ) );

	}

	flush( limit = 10000 ) {

		let n = 0;
		while ( n ++ < limit ) {

			let i = 0;
			if ( this.net ) { i = - 1; for ( let j = 0; j < this.queue.length; j ++ ) if ( this.queue[ j ].due <= clock && ( i < 0 || this.queue[ j ].due < this.queue[ i ].due ) ) i = j; }
			if ( i < 0 || ! this.queue.length ) break;
			const [ to, ev, ...a ] = this.queue.splice( i, 1 )[ 0 ];
			const node = this.nodes.get( to );
			if ( node && ! this.cut.has( a[ 0 ] ) && ! this.cut.has( to ) ) node.emit( ev, ...a );

		}

	}

}

class FakeTransport {

	constructor( hub, id ) { this.hub = hub; this.id = id; this.handlers = {}; this.ready = Promise.resolve(); this.lobby = null; this.peers = new Set(); hub.nodes.set( id, this ); }
	on( e, fn ) { ( this.handlers[ e ] ??= [] ).push( fn ); }
	emit( e, ...a ) { for ( const fn of this.handlers[ e ] ?? [] ) fn( ...a ); }
	async create() { this.lobby = 'CODE'; return 'CODE'; }
	async join( code ) {

		this.lobby = code;
		for ( const n of this.hub.nodes.values() ) if ( n !== this && n.lobby === code ) {

			n.peers.add( this.id ); this.peers.add( n.id );
			this.hub.push( [ n.id, 'connected', this.id ] ); this.hub.push( [ this.id, 'connected', n.id ] );

		}

		return code;

	}

	send( to, channel, data ) { if ( this.peers.has( to ) ) this.hub.push( [ to, 'message', this.id, channel, data ] ); }
	broadcast( channel, data ) { for ( const p of this.peers ) this.send( p, channel, data ); }
	drop( id ) { if ( this.peers.delete( id ) ) { this.hub.nodes.get( id )?.peers.delete( this.id ); this.hub.push( [ this.id, 'disconnected', id ] ); this.hub.push( [ id, 'disconnected', this.id ] ); } }
	leave() { for ( const p of [ ...this.peers ] ) this.drop( p ); this.lobby = null; }

}

// a player: a session, its visibility, and a toy simulation (a counter the authority steps)
function player( hub, id ) {

	let visible = true, fire = () => {};
	const t = new FakeTransport( hub, id );
	const p = { id, t, sim: { v: 0, running: false }, log: [] };
	p.visibility = { get: () => visible, on: ( fn ) => { fire = fn; } };
	p.setVisible = ( v ) => { visible = v; fire(); };
	p.wire = ( s ) => {

		p.s = s;
		clearInterval( s.timer );
		s.provider = () => ( { v: p.sim.v, tick: p.sim.v } );
		s.on( 'start', ( snap ) => { if ( snap ) p.sim.v = snap.v; p.sim.running = true; p.log.push( 'start' ); } );
		s.on( 'stop', () => { p.sim.running = false; p.log.push( 'stop' ); } );
		s.on( 'snapshot', ( snap ) => { p.sim.v = snap.v; } );
		s.on( 'welcome', ( w ) => { if ( w.snap ) p.sim.v = w.snap.v; } );
		s.on( 'ended', ( r ) => { p.ended = r; } );
		s.on( 'denied', ( r ) => { p.denied = r; } );
		return s;

	};
	return p;

}

// everyone steps time in 10 ms steps: the authority's simulation and its snapshots every 100 ms, heartbeats every
// 500 ms, messages delivered when due
function run( hub, players, ms = 500 ) {

	for ( let t = 0; t < ms; t += 10 ) {

		clock += 10;
		if ( clock % 100 === 0 ) for ( const p of players ) if ( p.s && ! p.s.ended && p.sim.running ) { p.sim.v ++; p.s.sendSnapshot( { v: p.sim.v, tick: p.sim.v } ); }
		if ( clock % 500 === 0 ) for ( const p of players ) if ( p.s && ! p.s.ended && ! hub.cut.has( p.id ) ) p.s.tick();
		hub.flush();

	}

}

async function party( n = 4, net = null ) {

	const hub = new Hub( net );
	const ps = [ ...'ABCD' ].slice( 0, n ).map( ( id ) => player( hub, id ) );
	const [ A, ...rest ] = ps;
	A.wire( await Session.host( { transport: A.t, name: 'A', seed: 42, now, visibility: A.visibility, autoAccept: false } ) ); // (asking: the deny tests)
	A.s.on( 'request', ( id ) => A.s.accept( id ) );
	A.s.setReady();
	for ( const p of rest ) {

		p.wire( await Session.join( { transport: p.t, code: 'CODE', name: p.id, now, visibility: p.visibility } ) );
		if ( net ) { for ( let i = 0; i < 100 && ! p.s.admitted; i ++ ) run( hub, ps, 50 ); } else hub.flush();
		p.s.setReady();
		if ( net ) run( hub, ps, 400 ); else hub.flush();

	}

	run( hub, ps, 1000 );
	return { hub, ps, A, B: ps[ 1 ], C: ps[ 2 ], D: ps[ 3 ] };

}

const agree = ( ps ) => {

	const live = ps.filter( ( p ) => ! p.s.ended );
	const a = live[ 0 ].s.authority;
	for ( const p of live ) assert.equal( p.s.authority, a, `${ p.id } thinks ${ p.s.authority }, ${ live[ 0 ].id } thinks ${ a }` );
	const running = live.filter( ( p ) => p.sim.running ).map( ( p ) => p.id );
	assert.ok( running.length <= 1, 'two simulations running: ' + running );
	return a;

};

test( 'the owner runs the world; everyone sees the same seed and roster', async () => {

	const { ps, A } = await party();
	assert.equal( agree( ps ), 'A' );
	for ( const p of ps ) { assert.equal( p.s.seed, 42 ); assert.equal( p.s.members.length, 4 ); }
	assert.ok( ps.every( ( p ) => Math.abs( p.sim.v - A.sim.v ) <= 1 ), 'replicas follow the authority' );

} );

test( 'owner tabs out: the next player continues from the same state, then hands back', async () => {

	const { hub, ps, A, B } = await party();
	const v = A.sim.v;
	A.setVisible( false );
	hub.flush();
	assert.equal( agree( ps ), 'B' );
	assert.equal( B.sim.v, v, 'B continues from where A stopped' );
	run( hub, ps, 1000 );
	assert.ok( B.sim.v > v );
	A.setVisible( true );
	hub.flush();
	run( hub, ps, 500 );
	assert.equal( agree( ps ), 'A', 'B hands back to the owner' );
	assert.ok( A.sim.v >= B.sim.v - 1 );

} );

test( 'everyone tabs out: paused; the first back resumes from the latest state', async () => {

	const { hub, ps, C } = await party();
	for ( const p of ps ) { p.setVisible( false ); hub.flush(); }
	assert.equal( agree( ps ), null );
	const v = ps.find( ( p ) => p.id === 'D' ).sim.v;
	run( hub, ps, 3000 );
	assert.ok( ps.every( ( p ) => p.sim.v === v ), 'nothing ran while paused' );
	C.setVisible( true );
	hub.flush();
	assert.equal( agree( ps ), 'C' );
	assert.equal( C.sim.v, v );

} );

test( 'authority vanishes without a word: the next one claims after the heartbeat goes stale', async () => {

	const { hub, ps, A, B, C } = await party();
	A.setVisible( false ); hub.flush(); // B runs it
	assert.equal( agree( ps ), 'B' );
	hub.cut.add( 'B' ); // B's machine sleeps: nothing in or out
	const others = ps.filter( ( p ) => p.id !== 'B' );
	run( hub, ps, 3000 );
	assert.equal( others[ 1 ].s.authority, 'C', 'C took over' );
	for ( const p of others ) assert.equal( p.s.authority, 'C' );
	// B wakes with its old term: its snapshots are ignored, and it learns the new term
	hub.cut.delete( 'B' );
	run( hub, ps, 1000 );
	assert.equal( agree( ps ), 'C' );
	assert.equal( B.sim.running, false );
	assert.ok( C.s.term >> 4 < 6, 'no claim war: ' + ( C.s.term >> 4 ) + ' changes' );

} );

test( 'two players return to a paused world at once: one wins, the other follows', async () => {

	const { hub, ps, C, D } = await party();
	for ( const p of ps ) { p.setVisible( false ); hub.flush(); }
	// both come back before either hears from the other
	C.setVisible( true ); D.setVisible( true );
	hub.flush();
	run( hub, ps, 1000 );
	assert.equal( agree( ps ), 'C' );
	assert.equal( D.sim.running, false );

} );

test( 'kick, deny, and the host leaving', async () => {

	const { hub, ps, A, C } = await party();
	A.s.kick( 'C' );
	run( hub, ps, 1000 );
	assert.match( C.ended, /removed/ );
	assert.equal( A.s.members.length, 3 );
	assert.ok( ps.filter( ( p ) => p !== C ).every( ( p ) => ! p.s.member( 'C' ) ) );

	// a stranger is denied
	const E = player( hub, 'E' );
	A.s.handlers.request = [ ( id ) => A.s.deny( id ) ];
	E.wire( await Session.join( { transport: E.t, code: 'CODE', name: 'E', now, visibility: E.visibility } ) );
	hub.flush();
	assert.match( E.denied, /said no/ );

	// the host closes the tab
	A.t.leave();
	hub.flush();
	for ( const p of ps.filter( ( p ) => p !== A && p !== C ) ) assert.match( p.ended, /host left/ );

} );

test( 'chat: to every member, tabbed out too; plain text, one line, capped; nothing from strangers', async () => {

	const { hub, ps, A, B, C } = await party( 3 );
	const got = new Map( ps.map( ( p ) => [ p.id, [] ] ) );
	for ( const p of ps ) p.s.on( 'chat', ( id, text ) => got.get( p.id ).push( [ id, text ] ) );
	C.setVisible( false );
	hub.flush();
	assert.equal( B.s.chat( '  hi <b>all</b>\n  there  ' ), 'hi <b>all</b> there' );
	assert.equal( B.s.chat( '   ' ), '', 'nothing to send' );
	assert.equal( A.s.chat( 'x'.repeat( 500 ) ).length, 200 );
	hub.flush();
	assert.deepEqual( got.get( 'A' ), [ [ 'B', 'hi <b>all</b> there' ] ] );
	assert.deepEqual( got.get( 'C' ).map( ( [ id ] ) => id ), [ 'B', 'A' ], 'a tabbed-out player gets them' );
	assert.equal( got.get( 'C' )[ 1 ][ 1 ].length, 200 );
	assert.deepEqual( got.get( 'B' ).map( ( [ id ] ) => id ), [ 'A' ], 'my own are not echoed back' );

	// someone still asking to join (or forcing a message through): ignored
	const E = player( hub, 'E' );
	A.s.handlers.request = [];
	E.wire( await Session.join( { transport: E.t, code: 'CODE', name: 'E', now, visibility: E.visibility } ) );
	hub.flush();
	assert.equal( E.s.chat( 'let me in' ), '', 'not admitted: not sent' );
	E.s.sendAll( { t: 'chat', text: 'let me in' } );
	hub.flush();
	assert.ok( ps.every( ( p ) => got.get( p.id ).every( ( [ id ] ) => id !== 'E' ) ) );

} );

test( 'the authority is handed a session while tabbed out: it passes it on at once', async () => {

	const { hub, ps, A, B, C } = await party();
	B.setVisible( false ); hub.flush(); // B is out, but A hasn't heard yet when it hides
	A.setVisible( false ); // (A's handoff goes to... whoever A thinks is next)
	hub.flush();
	run( hub, ps, 1000 );
	assert.equal( agree( ps ), 'C' );
	assert.equal( B.sim.running, false );

} );

for ( const [ label, mkNet ] of [ [ 'an instant network', () => null ], [ 'latency, reordering and loss', ( rnd ) => ( { rnd, lossy: true } ) ] ] )
test( 'chaos (' + label + '): random tab switches and network stalls: nobody\'s world goes back, and it settles on the owner', async () => {

	let seed = Number( process.env.CHAOS_SEED ?? 1 );
	const rnd = () => ( seed = ( seed * 16807 ) % 2147483647 ) / 2147483647;
	for ( let round = 0; round < Number( process.env.CHAOS_ROUNDS ?? 20 ); round ++ ) {

		const { hub, ps } = await party( 4, mkNet( rnd ) );
		// CHAOS_DEBUG=a12 (instant network, round 12) or l12 (latency): each step, and the control messages
		const debug = process.env.CHAOS_DEBUG === label[ 0 ] + round;
		const T = ( term ) => ( term >> 4 ) + '.' + ( term & 15 );
		if ( debug ) for ( const q of ps ) {

			const orig = q.s.receive.bind( q.s );
			q.s.receive = ( from, ch, data ) => {

				const m = JSON.parse( data );
				if ( ! [ 'snap', 'hb', 'pose' ].includes( m.t ) ) console.log( 'MSG', clock, from, '→', q.id, m.t, m.term !== undefined ? T( m.term ) : '', m.to ?? '', m.snap ? 'v' + m.snap.v : '', m.active !== undefined ? 'active=' + m.active : '', '| had', 'v' + q.sim.v, q.s.authority + '/' + T( q.s.term ) );
				orig( from, ch, data );

			};

		}
		const vis = new Map( ps.map( ( p ) => [ p.id, true ] ) );
		const seen = new Map(), rejoined = new Map(), cutDuring = new Set();
		for ( let step = 0; step < 60; step ++ ) {

			const p = ps[ Math.floor( rnd() * 4 ) ];
			const r = rnd();
			if ( r < 0.5 ) { vis.set( p.id, ! vis.get( p.id ) ); p.setVisible( vis.get( p.id ) ); }
			else if ( r < 0.6 && p.id !== 'A' ) { hub.cut.add( p.id ); cutDuring.add( p.id ); }
			else if ( r < 0.8 && hub.cut.delete( p.id ) ) rejoined.set( p.id, clock ); // (it catches up at the next heartbeats)
			const what = `${ p.id } ${ r < 0.5 ? ( vis.get( p.id ) ? 'shows' : 'hides' ) : r < 0.6 && p.id !== 'A' ? 'cut' : r < 0.8 ? 'uncut' : '-' }`;
			run( hub, ps, 100 + Math.floor( rnd() * 900 ) );
			if ( debug ) console.log( 'DBG', step, clock, what.padEnd( 9 ), ps.map( ( q ) => q.id + ( vis.get( q.id ) ? '' : '(h)' ) + ( hub.cut.has( q.id ) ? '(cut)' : '' ) + ':' + q.s.authority + '/' + T( q.s.term ) + ( q.sim.running ? '*' : '' ) + ' v' + q.sim.v ).join( '  ' ) );
			// what a player sees never goes back: each connected player's world only moves forward (one cut off during
			// the step, or reconnected in the last 1.5 s, may adopt the others' world: excused)
			for ( const q of ps ) {

				const was = seen.get( q.id ) ?? 0, linked = ! hub.cut.has( q.id ) && ! cutDuring.has( q.id ) && clock - ( rejoined.get( q.id ) ?? - Infinity ) > 1500;
				if ( linked ) assert.ok( q.sim.v >= was, `round ${ round } step ${ step }: ${ q.id }'s world went back ${ was } → ${ q.sim.v }` );
				seen.set( q.id, q.sim.v );

			}

			cutDuring.clear();

		}

		// calm: everyone back, connected, visible
		hub.cut.clear();
		for ( const p of ps ) { p.setVisible( true ); }
		run( hub, ps, 4000 );
		assert.equal( agree( ps ), 'A', `round ${ round }: the owner runs it once everyone's back` );
		assert.ok( ps.every( ( q ) => Math.abs( q.sim.v - ps[ 0 ].sim.v ) <= 5 ), `round ${ round }: everyone has the owner's world (within latency): ` + ps.map( ( q ) => q.sim.v ) );
		assert.ok( ps[ 0 ].s.term >> 4 < 100, 'no claim war: ' + ( ps[ 0 ].s.term >> 4 ) + ' changes in 60 steps' );

	}

} );
