// The network lab: the real session, handoff and physics, drawn from above in 2D — for testing with several tabs
// (t=loop: tabs of one browser over a BroadcastChannel; default: Poki Netlib, across machines).
// URL: t=loop|netlib  name=  host=1 (host at once)  join=CODE  auto=1 (auto-accept)

import { NetlibTransport, LoopbackTransport } from './net/transport.js';
import { Session } from './net/session.js';
import { connect } from './net/coop.js';
import { createSim, startingBodies } from './sim/sim.js';
import { createTerrain } from './engine/terrain-gen.js';

const q = new URLSearchParams( location.search );
const $ = ( id ) => document.getElementById( id );
const useLoop = q.get( 't' ) === 'loop';
$( 'tname' ).textContent = useLoop ? 'loopback (this browser)' : 'Poki Netlib';
$( 'name' ).value = q.get( 'name' ) ?? 'player' + Math.floor( Math.random() * 100 );
$( 'auto' ).checked = q.get( 'auto' ) === '1';
const logLines = [];
const log = ( s ) => { logLines.push( `${ ( performance.now() / 1000 ).toFixed( 1 ) } ${ s }` ); if ( logLines.length > 14 ) logLines.shift(); $( 'log' ).textContent = logLines.join( '\n' ); console.log( '[lab]', s ); };

let session = null, coop = null, sim = null;
const me = { x: 0, y: 0, z: 0, yaw: 0, keys: new Set() };
window.__lab = { get session() { return session; }, get sim() { return sim; }, get coop() { return coop; }, me, logLines };

async function world( seed ) {

	const T = createTerrain( seed );
	const ground = { heightAt: ( x, z ) => T.height( x, z ), trunks: [], sea: 0 };
	sim = await createSim( { physics: true, ground } );
	return ground;

}

function wire( s ) {

	session = s;
	s.on( 'request', ( id, r ) => {

		log( `${ r.name } asks to join` );
		document.title = '(!) join request';
		const row = document.createElement( 'div' );
		row.className = 'row';
		row.innerHTML = `<span>${ r.name.replace( /</g, '' ) } wants to join</span>`;
		for ( const [ label, fn ] of [ [ 'accept', () => s.accept( id ) ], [ 'deny', () => s.deny( id ) ] ] ) {

			const b = document.createElement( 'button' );
			b.textContent = label;
			b.onclick = () => { fn(); row.remove(); document.title = 'cel-coop — network lab'; };
			row.appendChild( b );

		}

		$( 'requests' ).appendChild( row );

	} );
	s.on( 'authority', ( a ) => log( `authority: ${ a.id === s.me ? 'me' : nameOf( a.id ) } (term ${ a.term >> 4 }.${ a.term & 15 })` ) );
	s.on( 'start', ( snap ) => log( `I run the world${ snap ? ' (from a handed-over state)' : '' }` ) );
	s.on( 'stop', () => log( 'I stopped running the world' ) );
	s.on( 'left', ( id ) => log( `${ id } left` ) );
	s.on( 'ended', ( r ) => { log( 'session over: ' + r ); } );
	s.on( 'denied', ( r ) => { log( 'denied: ' + r ); } );
	s.on( 'roster', renderRoster );

}

const nameOf = ( id ) => session?.member( id )?.name ?? id ?? 'nobody';

function renderRoster() {

	const r = $( 'roster' );
	r.innerHTML = '';
	for ( const m of session.members ) {

		const row = document.createElement( 'div' );
		row.className = 'row';
		row.textContent = `${ m.name }${ m.id === session.ownerId ? ' (host)' : '' }${ m.id === session.me ? ' (me)' : '' }`;
		if ( session.isOwner && m.id !== session.me ) { const b = document.createElement( 'button' ); b.textContent = 'kick'; b.onclick = () => session.kick( m.id ); row.appendChild( b ); }
		r.appendChild( row );

	}

}

$( 'host' ).onclick = async () => {

	const transport = useLoop ? new LoopbackTransport() : new NetlibTransport();
	const seed = Number( q.get( 'seed' ) ?? 7 );
	const ground = await world( seed );
	const s = await Session.host( { transport, name: $( 'name' ).value, seed, config: { physics: true }, autoAccept: $( 'auto' ).checked } );
	wire( s );
	$( 'code' ).value = s.code;
	startingBodies( sim, ground, { x: 0, z: 0 } );
	coop = connect( s, sim );
	s.setReady();
	renderRoster();
	log( `hosting: code ${ s.code }` );
	history.replaceState( null, '', `?${ useLoop ? 't=loop&' : '' }name=${ encodeURIComponent( $( 'name' ).value ) }` );

};

$( 'join' ).onclick = async () => {

	const transport = useLoop ? new LoopbackTransport() : new NetlibTransport();
	const s = await Session.join( { transport, code: $( 'code' ).value, name: $( 'name' ).value } );
	wire( s );
	log( `asking to join ${ s.code }…` );
	s.on( 'welcome', async ( w ) => {

		log( `in: seed ${ w.seed }` );
		await world( w.seed );
		coop = connect( s, sim );
		if ( w.snap ) sim.apply( w.snap, performance.now(), true );
		s.setReady();
		renderRoster();

	} );

};

addEventListener( 'keydown', ( e ) => {

	if ( e.target.tagName === 'INPUT' ) return;
	me.keys.add( e.code );
	if ( e.code === 'Space' && sim ) {

		// the nearest body within 1.5 m: a punch away from me, a little up
		let best = null, bd = 1.5;
		for ( const b of sim.bodies.values() ) { const s = sim.where( b ), d = Math.hypot( s[ 0 ] - me.x, s[ 2 ] - me.z ); if ( d < bd ) { bd = d; best = b; } }
		if ( best ) { const bs = sim.where( best ), dx = ( bs[ 0 ] - me.x ) / bd, dz = ( bs[ 2 ] - me.z ) / bd; coop.act( { type: 'push', id: best.id, impulse: [ dx * 45, 25, dz * 45 ] } ); log( `punch ${ best.id }` ); }

	}

	if ( e.code === 'KeyB' && sim ) coop.act( { type: 'spawn', desc: { shape: 'box', size: [ 0.7, 0.7, 0.7 ], mass: 25 }, at: [ me.x, sim.physics ? me.y + 3 : 3, me.z - 1.5 ] } );

} );
addEventListener( 'keyup', ( e ) => me.keys.delete( e.code ) );

const cv = $( 'view' ), ctx = cv.getContext( '2d' ), S = 20; // px per m
const pose = new Array( 7 );
let last = performance.now();
function loop() {

	const now = performance.now(), dt = Math.min( 0.05, ( now - last ) / 1000 );
	last = now;
	if ( sim && coop ) {

		const k = me.keys, sp = 4.5 * dt;
		if ( k.has( 'KeyW' ) ) me.z -= sp; if ( k.has( 'KeyS' ) ) me.z += sp; if ( k.has( 'KeyA' ) ) me.x -= sp; if ( k.has( 'KeyD' ) ) me.x += sp;
		me.y = sim.physics ? createTerrainHeight( me.x, me.z ) : 0;
		coop.frame( dt, now, { x: me.x, y: me.y, z: me.z, yaw: 0 } );

	}

	ctx.clearRect( 0, 0, cv.width, cv.height );
	ctx.save();
	ctx.translate( cv.width / 2 - me.x * S, cv.height / 2 - me.z * S );
	ctx.strokeStyle = 'rgba(0,0,0,.15)';
	for ( let g = - 40; g <= 40; g += 2 ) { ctx.beginPath(); ctx.moveTo( g * S, - 800 ); ctx.lineTo( g * S, 800 ); ctx.moveTo( - 800, g * S ); ctx.lineTo( 800, g * S ); ctx.stroke(); }
	if ( sim ) for ( const b of sim.bodies.values() ) {

		sim.pose( b.id, pose, now );
		const [ x, , z, qx, qy, qz, qw ] = pose;
		const yaw = Math.atan2( 2 * ( qw * qy + qx * qz ), 1 - 2 * ( qy * qy + qx * qx ) );
		ctx.save();
		ctx.translate( x * S, z * S );
		ctx.rotate( - yaw );
		ctx.fillStyle = b.awake ? '#e0b54a' : '#b98d3c';
		if ( b.desc.shape === 'ball' ) { ctx.beginPath(); ctx.arc( 0, 0, b.desc.size[ 0 ] * S, 0, 7 ); ctx.fill(); } else { const w = b.desc.size[ 0 ] * S; ctx.fillRect( - w / 2, - w / 2, w, w ); }
		ctx.restore();

	}

	if ( coop ) for ( const p of coop.players.values() ) if ( p.pose ) {

		ctx.fillStyle = p.away ? '#8a8f96' : '#3f6fb4';
		ctx.beginPath(); ctx.arc( p.pose.x * S, p.pose.z * S, 0.35 * S, 0, 7 ); ctx.fill();
		ctx.fillStyle = '#fff'; ctx.fillText( p.name + ( p.away ? ' (away)' : '' ), p.pose.x * S + 10, p.pose.z * S - 8 );

	}

	ctx.fillStyle = '#c0453b';
	ctx.beginPath(); ctx.arc( me.x * S, me.z * S, 0.35 * S, 0, 7 ); ctx.fill();
	ctx.restore();

	if ( session ) {

		const st = [ ...session.status ].map( ( [ id, v ] ) => `${ nameOf( id ) }: ${ v.ready ? 'loaded' : 'loading' }, ${ v.active ? 'here' : 'tabbed out' }` ).join( '\n' );
		$( 'info' ).textContent = `code ${ session.code }   ${ session.isOwner ? 'HOST' : 'guest' }\nworld run by: ${ session.authority === session.me ? 'ME' : nameOf( session.authority ) } (term ${ session.term >> 4 }.${ session.term & 15 })\ntick ${ sim?.tick ?? '-' }   time ${ sim ? sim.clock.hour.toFixed( 2 ) : '-' }   bodies ${ sim?.bodies.size ?? 0 }   ground tiles ${ sim?.physics?.tiles ?? 0 }\n${ st }\nsent ${ session.stats.sent }  received ${ session.stats.received }  handoffs ${ session.stats.handoffs }  claims ${ session.stats.claims }`;

	}

	requestAnimationFrame( loop );

}

let T0 = null;
const createTerrainHeight = ( x, z ) => ( T0 ??= createTerrain( session?.seed ?? 7 ) ).height( x, z );
requestAnimationFrame( loop );

if ( q.get( 'host' ) === '1' ) $( 'host' ).click();
if ( q.get( 'join' ) ) { $( 'code' ).value = q.get( 'join' ); $( 'join' ).click(); }
