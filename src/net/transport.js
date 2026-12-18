// Transports: how messages reach other players. One interface, two implementations:
//
//   NetlibTransport    the real one: Poki's Netlib (WebRTC data channels, full mesh, lobby codes)
//   LoopbackTransport  tabs of one browser, over a BroadcastChannel: offline tests of the session logic
//
// Interface (both):
//   await t.ready                     signalling up
//   t.id                              my peer id
//   await t.create( { maxPlayers } )  a new lobby → its code
//   await t.join( code )
//   t.send( peerId, channel, data )   channel: 'reliable' | 'unreliable'; data: a string
//   t.broadcast( channel, data )
//   t.drop( peerId )                  close the connection to one peer
//   t.leave()                         leave the lobby, close every connection
//   t.on( 'connected' | 'disconnected' | 'message' | 'error' | 'closed', fn )
//     connected( id ), disconnected( id ), message( id, channel, data ), error( err ), closed( reason )

import { NETLIB_ID } from '../game/name.js';
import { Network } from '@poki/netlib';

// Netlib's lobbies are scoped by game id (a UUID: any, for a game not published on Poki)
export const GAME_ID = NETLIB_ID; // (name.js)

class Emitter {

	constructor() { this.handlers = {}; }
	on( e, fn ) { ( this.handlers[ e ] ??= [] ).push( fn ); return this; }
	off( e, fn ) { this.handlers[ e ] = ( this.handlers[ e ] ?? [] ).filter( ( f ) => f !== fn ); }
	emit( e, ...a ) { for ( const fn of this.handlers[ e ] ?? [] ) { try { fn( ...a ); } catch ( err ) { console.error( err ); } } }

}

export class NetlibTransport extends Emitter {

	constructor( { gameId = GAME_ID } = {} ) {

		super();
		this.net = new Network( gameId );
		this.ready = new Promise( ( resolve, reject ) => {

			this.net.on( 'ready', resolve );
			this.net.on( 'failed', () => reject( new Error( 'could not reach the matchmaking server' ) ) );

		} );
		this.net.on( 'connected', ( peer ) => this.emit( 'connected', peer.id ) );
		this.net.on( 'disconnected', ( peer ) => this.emit( 'disconnected', peer.id ) );
		this.net.on( 'message', ( peer, channel, data ) => this.emit( 'message', peer.id, channel, data ) );
		this.net.on( 'signalingerror', ( e ) => this.emit( 'error', e ) );
		this.net.on( 'rtcerror', ( e ) => this.emit( 'error', e ) );
		this.net.on( 'close', ( reason ) => this.emit( 'closed', reason ) );

	}

	get id() { return this.net.id; }

	async create( { maxPlayers = 4 } = {} ) {

		await this.ready;
		return this.net.create( { maxPlayers, public: false, codeFormat: 'short' } );

	}

	async join( code ) {

		await this.ready;
		let info;
		try { info = await this.net.join( code.trim().toUpperCase() ); } catch ( e ) {

			throw new Error( /not found/i.test( e?.message ?? '' ) ? 'no game with that code' : ( e?.message ?? String( e ) ) );

		}

		if ( ! info ) throw new Error( 'no game with that code' );
		// Netlib's server keeps a lobby after everyone has left it (and lets anyone in): a closed game's code still
		// "joins", into an empty room. Counting me, nobody else is there: that game has ended
		if ( info.playerCount <= 1 ) { await this.leave(); throw new Error( 'that game has ended: nobody is in it' ); }
		return info.code;

	}

	// a player's RTCPeerConnection (voice.js adds the microphone to it; Netlib's Peer.conn, public in its typings)
	peerConnection( peerId ) { return this.net.peers.get( peerId )?.conn ?? null; }
	send( peerId, channel, data ) { if ( this.net.peers.has( peerId ) ) this.net.send( channel, peerId, data ); }
	broadcast( channel, data ) { this.net.broadcast( channel, data ); }
	drop( peerId ) { this.net.peers.get( peerId )?.close( 'dropped' ); }
	async leave() { try { await this.net.leave(); } catch { /* already out */ } }
	close() { this.net.close( 'bye' ); }

}

// Same-browser stand-in: a lobby is a BroadcastChannel; peers find each other with hi / hi-back. Unreliable messages
// are delivered too (no loss): enough to test who-does-what, not network conditions — beyond a fixed delay: lag (ms,
// each way: messages arrive that much later, in order)
export class LoopbackTransport extends Emitter {

	constructor( { lag = 0 } = {} ) {

		super();
		this.lag = lag;
		this.id = Math.random().toString( 36 ).slice( 2, 8 );
		this.peers = new Set();
		this.dropped = new Set();
		this.bc = null;
		this.ready = Promise.resolve();
		addEventListener( 'pagehide', () => this.leave() );

	}

	open( code ) {

		this.code = code;
		this.bc = new BroadcastChannel( GAME_ID + '-lobby-' + code );
		this.bc.onmessage = ( { data: m } ) => {

			if ( m.from === this.id || ( m.to && m.to !== this.id ) || this.dropped.has( m.from ) ) return;
			if ( m.k === 'hi' || m.k === 'hi-back' ) {

				if ( m.k === 'hi' ) this.bc.postMessage( { k: 'hi-back', from: this.id, to: m.from } );
				if ( ! this.peers.has( m.from ) ) { this.peers.add( m.from ); this.emit( 'connected', m.from ); }

			} else if ( m.k === 'bye' ) {

				if ( this.peers.delete( m.from ) ) this.emit( 'disconnected', m.from );

			} else if ( m.k === 'msg' && this.peers.has( m.from ) ) {

				if ( this.lag > 0 ) setTimeout( () => this.peers.has( m.from ) && this.emit( 'message', m.from, m.channel, m.data ), this.lag );
				else this.emit( 'message', m.from, m.channel, m.data );

			}

		};
		this.bc.postMessage( { k: 'hi', from: this.id } );

	}

	async create() { const code = Math.random().toString( 36 ).slice( 2, 6 ).toUpperCase(); this.open( code ); return code; }
	async join( code ) { this.open( code.trim().toUpperCase() ); return this.code; }
	send( peerId, channel, data ) { this.bc?.postMessage( { k: 'msg', from: this.id, to: peerId, channel, data } ); }
	broadcast( channel, data ) { this.bc?.postMessage( { k: 'msg', from: this.id, channel, data } ); }
	drop( peerId ) { this.dropped.add( peerId ); this.bc?.postMessage( { k: 'bye', from: this.id, to: peerId } ); if ( this.peers.delete( peerId ) ) this.emit( 'disconnected', peerId ); }
	async leave() { if ( ! this.bc ) return; this.bc.postMessage( { k: 'bye', from: this.id } ); this.bc.close(); this.bc = null; this.peers.clear(); }
	close() { this.leave(); }

}
