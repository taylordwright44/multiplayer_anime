// A multiplayer session: the owner's roster and admission, who's present, and who runs the shared simulation
// (docs/multiplayer.md). The game talks to it through events and a few calls; the simulation itself is the game's.
//
//   const s = await Session.host( { transport, name, look, seed, config } )   (owner)
//   const s = await Session.join( { transport, code, name, look } )           (then wait for 'welcome')
//   s.provider = () => fullSnapshot          the simulation's whole state, for handoffs, claims and joiners; its
//                                            .tick counts the steps taken (the newer of two states: the higher)
//   s.currentTick = () => tick               the same tick, cheaply (checked on every snapshot received)
//   s.setReady()                             my world is loaded (I can now be chosen to run it)
//
// Events
//   welcome( { seed, config, snap } )     joiner admitted: build the world from seed, then load snap (may be null)
//   denied( reason )                       joiner turned away
//   request( id, { name } )                owner: someone asks to join → s.accept( id ) / s.deny( id )
//   roster( members )                      [ { id, name, look, order } ]
//   authority( { id, term, mine } )        who runs the simulation now (id null: nobody — paused)
//   start( snap )                          I run it from now on; snap: the state to continue from (null: mine as it is).
//                                          May come again while running: a newer state turned up — continue from it
//   stop()                                 I no longer run it
//   snapshot( snap, full )                 the authority's state: apply it (non-authorities)
//   pose( id, pose )                       another player's avatar
//   look( id, look )                       another player changed their look
//   chat( id, text )                       a chat message (from a member; mine are not echoed)
//   action( id, act )                      (authority) a player asks for something to happen in the world
//   left( id )                             a player is gone
//   ended( reason )                        session over (host left, kicked, host ended it)

import { elect, STALE_MS } from './election.js';

const HEARTBEAT_MS = 500;
const CLAIM_WAIT_MS = 1500; // the election names me but the current authority is alive: it should hand over by then
const PROTOCOL = 1;
export const CHAT_MAX = 200;
// one line of plain text (shown with textContent, never as HTML), at most CHAT_MAX characters
const cleanChat = ( t ) => ( typeof t === 'string' ? t.replace( /[\s\u0000-\u001f\u007f]+/g, ' ' ).trim().slice( 0, CHAT_MAX ) : '' );

export class Session {

	constructor( { transport, name, look = null, now = () => performance.now(), visibility = null } ) {

		this.t = transport;
		this.name = name;
		this.look = look;
		this.now = now;
		this.handlers = {};
		this.isOwner = false;
		this.ownerId = null;
		this.code = null;
		this.seed = null;
		this.config = {};
		this.members = [];
		this.status = new Map(); // id → { ready, active, seen }
		this.pending = new Map(); // owner: id → { name, look } asking to join
		this.banned = new Set();
		this.term = 0;
		this.authority = null;
		this.admitted = false;
		this.ended = false;
		this.autoAccept = false;
		this.provider = () => null;
		this.currentTick = () => this.provider()?.tick ?? 0; // (the game gives a cheap one: checked on every snapshot)
		this.claimWaitSince = 0;
		this.nextOrder = 1;
		this.stats = { handoffs: 0, claims: 0, sent: 0, received: 0 };

		// visibility: the document's, unless given (tests). A hidden tab is throttled: it gives the simulation away
		// at once (this handler runs as the tab is hidden)
		this.visibility = visibility ?? {
			get: () => document.visibilityState === 'visible',
			on: ( fn ) => document.addEventListener( 'visibilitychange', fn )
		};
		this.visibility.on( () => this.setActive( this.visibility.get() ) );

		this.t.on( 'message', ( from, channel, data ) => this.receive( from, channel, data ) );
		this.t.on( 'connected', ( id ) => this.connected( id ) );
		this.t.on( 'disconnected', ( id ) => this.disconnected( id ) );
		this.t.on( 'closed', () => this.finish( 'the connection closed' ) );
		this.timer = setInterval( () => this.tick(), HEARTBEAT_MS );

	}

	// ---------------------------------------------------------------- starting
	static async host( { transport, name, look, seed, config = {}, autoAccept = true, ...o } ) { // (autoAccept: whoever has the code was invited)

		const s = new Session( { transport, name, look, ...o } );
		await transport.ready;
		s.isOwner = true;
		s.admitted = true;
		s.ownerId = transport.id;
		s.seed = seed;
		s.config = config;
		s.autoAccept = autoAccept;
		s.members = [ { id: transport.id, name, look, order: 0 } ];
		s.status.set( transport.id, { ready: false, active: s.visibility.get(), seen: s.now() } );
		s.code = await transport.create( { maxPlayers: 4 } );
		return s;

	}

	static async join( { transport, code, name, look, ...o } ) {

		const s = new Session( { transport, name, look, ...o } );
		await transport.ready;
		s.code = await transport.join( code );
		return s;

	}

	get me() { return this.t.id; }
	get mine() { return this.authority === this.me; }
	on( e, fn ) { ( this.handlers[ e ] ??= [] ).push( fn ); return this; }
	emit( e, ...a ) { for ( const fn of this.handlers[ e ] ?? [] ) fn( ...a ); }
	member( id ) { return this.members.find( ( m ) => m.id === id ); }

	// ---------------------------------------------------------------- wire
	sendTo( id, msg, channel = 'reliable' ) { this.stats.sent ++; this.t.send( id, channel, JSON.stringify( msg ) ); }
	sendAll( msg, channel = 'reliable' ) { this.stats.sent ++; this.t.broadcast( channel, JSON.stringify( msg ) ); }

	connected( id ) {

		// everyone greets a new connection; only the owner answers a stranger's greeting
		this.sendTo( id, { t: 'hello', name: this.name, look: this.look, v: PROTOCOL } );

	}

	disconnected( id ) {

		if ( this.ended ) return;
		if ( id === this.ownerId && ! this.isOwner ) { this.finish( 'the host left' ); return; }
		this.pending.delete( id );
		if ( ! this.member( id ) ) return;
		this.status.delete( id );
		this.members = this.members.filter( ( m ) => m.id !== id );
		this.emit( 'left', id );
		if ( this.isOwner ) this.sendAll( { t: 'roster', members: this.members } );
		this.emit( 'roster', this.members );
		this.reconcile();

	}

	receive( from, channel, data ) {

		if ( this.ended ) return;
		let m;
		try { m = JSON.parse( data ); } catch { return; }
		this.stats.received ++;
		const known = !! this.member( from );
		const fromOwner = from === this.ownerId;

		switch ( m.t ) {

			case 'hello':
				if ( this.isOwner && ! known ) this.request( from, m );
				return;

			case 'welcome':
				if ( this.admitted ) return;
				this.admitted = true;
				this.ownerId = from;
				this.seed = m.seed;
				this.config = m.config;
				this.term = m.term;
				this.authority = m.authority;
				this.setMembers( m.members );
				for ( const mem of m.members ) if ( mem.id !== this.me ) this.status.set( mem.id, { ...m.status?.[ mem.id ], seen: this.now() } );
				this.status.set( this.me, { ready: false, active: this.visibility.get(), seen: this.now() } );
				this.emit( 'welcome', { seed: m.seed, config: m.config, snap: m.snap ?? null } );
				this.emit( 'authority', { id: this.authority, term: this.term, mine: false } );
				this.sendAll( { t: 'vis', active: this.visibility.get(), ready: false } );
				return;

			case 'deny':
				if ( ! this.admitted ) this.finish( m.reason ?? 'the host said no', 'denied' );
				return;

		}

		if ( ! known ) return; // not on the roster: ignored
		const st = this.status.get( from );
		if ( st ) st.seen = this.now(); // (anything from it: it's alive)

		switch ( m.t ) {

			case 'roster':
				if ( ! fromOwner ) return;
				this.setMembers( m.members );
				for ( const id of [ ...this.status.keys() ] ) if ( ! this.member( id ) ) { this.status.delete( id ); this.t.drop( id ); this.emit( 'left', id ); }
				this.reconcile();
				break;

			case 'kick':
				if ( ! fromOwner ) return;
				if ( m.id === this.me ) this.finish( m.reason ?? 'the host removed you from the session', 'kicked' );
				else this.t.drop( m.id );
				break;

			case 'end':
				if ( fromOwner ) this.finish( 'the host ended the session' );
				break;

			case 'config':
				if ( ! fromOwner ) return;
				this.config = { ...this.config, ...m.config };
				this.emit( 'config', this.config );
				break;

			case 'vis': case 'hb': {

				const s = this.status.get( from ) ?? { ready: false, active: false, seen: 0 };
				const changed = s.active !== m.active || ( m.ready !== undefined && s.ready !== m.ready );
				s.active = m.active;
				if ( m.ready !== undefined ) s.ready = m.ready;
				s.seen = this.now();
				this.status.set( from, s );
				if ( m.t === 'vis' && m.ready && this.mine && m.full ) this.sendTo( from, { t: 'snap', term: this.term, full: true, snap: this.provider() } );
				// (behind: told how things stand. Anyone tells: the authority may not know. Ahead of me: that player tells me)
				if ( m.term !== undefined && m.term < this.term ) this.correct( from );
				if ( changed || m.t === 'vis' ) this.reconcile();
				break;

			}

			case 'handoff': case 'claim':
				this.takeOver( from, m );
				break;

			case 'newer': // I claimed from an older state than this player's: continue from theirs
				if ( this.mine && m.term === this.term && ( m.snap?.tick ?? 0 ) > this.currentTick() ) {

					this.emit( 'start', m.snap );
					this.sendSnapshot( this.provider(), true, true );

				}

				break;

			case 'snap':
				if ( m.term < this.term && this.mine ) this.correct( from );
				// a newer term's snapshot: I missed a change of hands — its sender runs the world now
				if ( m.term > this.term ) this.takeOver( from, { t: 'claim', term: m.term } );
				if ( m.term !== this.term || from !== this.authority || this.mine ) return;
				// a copy only moves forward: a state older than mine (the authority continued an older world — it was cut
				// off) isn't applied; it's sent mine, to continue from
				if ( this.behindMe( m.snap ) ) { this.offerNewer( from ); return; }
				this.emit( 'snapshot', m.snap, !! m.full );
				break;

			case 'pose':
				this.emit( 'pose', from, m.p );
				break;

			case 'look': // a player changed their look (character creator)
				if ( ! this.member( from ) ) break;
				this.member( from ).look = m.look;
				this.emit( 'look', from, m.look );
				break;

			case 'act':
				if ( this.mine ) this.emit( 'action', from, m.act );
				break;

			case 'chat': { // (members only: not someone still asking to join, nor one kicked)

				const text = cleanChat( m.text );
				if ( known && text ) this.emit( 'chat', from, text );
				break;

			}

		}

	}

	setMembers( members ) { this.members = members; this.emit( 'roster', members ); }

	// ---------------------------------------------------------------- admission (owner)
	request( id, m ) {

		if ( this.banned.has( id ) ) { this.sendTo( id, { t: 'deny', reason: 'you were removed from this session' } ); this.t.drop( id ); return; }
		if ( m.v !== PROTOCOL ) { this.sendTo( id, { t: 'deny', reason: 'a different version of the game: reload the page' } ); this.t.drop( id ); return; }
		if ( this.members.length >= 4 ) { this.sendTo( id, { t: 'deny', reason: 'the session is full' } ); this.t.drop( id ); return; }
		this.pending.set( id, { name: String( m.name ?? 'player' ).slice( 0, 24 ), look: m.look ?? null } );
		if ( this.autoAccept ) this.accept( id ); else this.emit( 'request', id, this.pending.get( id ) );

	}

	accept( id ) {

		const p = this.pending.get( id );
		if ( ! p || ! this.isOwner ) return;
		this.pending.delete( id );
		this.members = [ ...this.members, { id, name: p.name, look: p.look, order: this.nextOrder ++ } ];
		this.status.set( id, { ready: false, active: false, seen: this.now() } );
		const status = Object.fromEntries( [ ...this.status ].map( ( [ k, v ] ) => [ k, { ready: v.ready, active: v.active } ] ) );
		this.sendTo( id, { t: 'welcome', seed: this.seed, config: this.config, members: this.members, status, term: this.term, authority: this.authority, snap: this.provider() } );
		this.sendAll( { t: 'roster', members: this.members } );
		this.emit( 'roster', this.members );

	}

	deny( id, reason = 'the host said no' ) {

		if ( ! this.pending.delete( id ) ) return;
		this.sendTo( id, { t: 'deny', reason } );
		setTimeout( () => this.t.drop( id ), 300 );

	}

	kick( id ) {

		if ( ! this.isOwner || id === this.me || ! this.member( id ) ) return;
		this.banned.add( id );
		this.sendAll( { t: 'kick', id } );
		this.members = this.members.filter( ( m ) => m.id !== id );
		this.status.delete( id );
		this.sendAll( { t: 'roster', members: this.members } );
		this.emit( 'roster', this.members );
		this.emit( 'left', id );
		setTimeout( () => this.t.drop( id ), 300 );
		this.reconcile();

	}

	setConfig( patch ) {

		if ( ! this.isOwner ) return;
		this.config = { ...this.config, ...patch };
		this.sendAll( { t: 'config', config: patch } );
		this.emit( 'config', this.config );

	}

	end() { if ( this.isOwner ) this.sendAll( { t: 'end' } ); setTimeout( () => this.finish( 'you ended the session' ), 200 ); }
	leave() { this.finish( 'you left' ); }

	finish( reason, kind = 'ended' ) {

		if ( this.ended ) return;
		this.ended = true;
		clearInterval( this.timer );
		const wasMine = this.mine;
		this.authority = null;
		if ( wasMine ) this.emit( 'stop' );
		this.t.leave();
		this.emit( kind === 'denied' ? 'denied' : 'ended', reason, kind );

	}

	// ---------------------------------------------------------------- presence
	presence() { const s = this.status.get( this.me ); return { active: !! s?.active, ready: !! s?.ready }; }

	setReady() {

		const s = this.status.get( this.me );
		if ( ! s ) throw new Error( 'setReady before being admitted (wait for welcome)' );
		s.ready = true;
		s.active = this.visibility.get();
		// (full: ask the authority for its whole state now — the welcome's may be seconds old after loading)
		this.sendAll( { t: 'vis', active: s.active, ready: true, full: true } );
		this.reconcile();

	}

	setActive( active ) {

		const s = this.status.get( this.me );
		if ( ! s || s.active === active ) return;
		s.active = active;
		this.reconcile(); // (hidden and running it: handed over right here — before the news that I'm hidden, which
		// would otherwise reach the others first and have them claim from their older copies)
		this.sendAll( { t: 'vis', active, ready: s.ready, term: this.term } );

	}

	tick() {

		if ( this.ended || ! this.admitted ) return;
		const s = this.status.get( this.me );
		s.seen = this.now();
		// (hidden too: its timers still fire, ~1/s — so whoever sees it behind can tell it, and it stays current)
		this.sendAll( { t: 'hb', active: s.active, ready: s.ready, term: this.term }, 'unreliable' );
		this.reconcile(); // (catches an authority that went silent)

	}

	// ---------------------------------------------------------------- authority
	reconcile() {

		if ( this.ended || ! this.admitted ) return;
		const now = this.now();
		const want = elect( { members: this.members, ownerId: this.ownerId, status: this.status, me: this.me, now, current: this.authority } );
		if ( this.mine ) {

			if ( want !== this.me ) this.handOff( want );
			return;

		}

		if ( want !== this.me ) { this.claimWaitSince = 0; return; }
		// nobody runs it, or whoever did has gone silent: take it now. Still heard from (it hid, or I'm the owner,
		// back): it hands over with its latest state — give it a moment, then take it
		const st = this.authority === null ? null : this.status.get( this.authority );
		if ( ! st || now - st.seen >= STALE_MS ) { this.claim(); return; }
		if ( this.claimWaitSince === 0 ) this.claimWaitSince = now;
		else if ( now - this.claimWaitSince > CLAIM_WAIT_MS ) this.claim();

	}

	// the next term: one more than any seen, made unique to its maker — the step counts in the high part, the maker's
	// rank (who joined first: higher) in the low 4 bits. Two players stepping from the same term at once (a claim
	// here, a handover there) never make the same number, so which came "later" is never in doubt
	nextTerm() {

		const order = this.member( this.me )?.order ?? 15;
		return ( Math.floor( this.term / 16 ) + 1 ) * 16 + ( 15 - ( order % 16 ) );

	}

	handOff( to ) {

		const snap = this.provider();
		this.term = this.nextTerm();
		this.authority = to;
		this.stats.handoffs ++;
		this.sendAll( { t: 'handoff', term: this.term, to, snap, me: this.presence() } );
		this.emit( 'stop' );
		this.emit( 'authority', { id: to, term: this.term, mine: false } );

	}

	claim() {

		this.claimWaitSince = 0;
		this.term = this.nextTerm();
		const was = this.mine;
		this.authority = this.me;
		this.stats.claims ++;
		if ( ! was ) this.emit( 'start', null ); // (from my state as it is: the latest I received)
		this.sendAll( { t: 'claim', term: this.term, snap: this.provider(), me: this.presence() } );
		this.emit( 'authority', { id: this.me, term: this.term, mine: true } );

	}

	// someone is behind (it slept through a claim or a handover, and may think it runs the world, or that someone
	// else does): tell it how things stand — the authority with a claim; anyone else by repeating the last handover
	// as it knows it (which may name that very player: it was handed the world while cut off)
	correct( id ) {

		const t = this.now();
		this.corrected ??= new Map();
		if ( t - ( this.corrected.get( id ) ?? - Infinity ) < 1000 ) return;
		this.corrected.set( id, t );
		if ( this.mine ) this.sendTo( id, { t: 'claim', term: this.term, snap: this.provider(), me: this.presence() } );
		else this.sendTo( id, { t: 'handoff', term: this.term, to: this.authority, snap: this.provider(), me: this.presence() } );

	}

	behindMe( snap ) { return !! snap && this.currentTick() > ( snap.tick ?? 0 ); }

	offerNewer( to ) {

		const t = this.now();
		this.offered ??= new Map();
		if ( t - ( this.offered.get( to ) ?? - Infinity ) < 1000 ) return;
		this.offered.set( to, t );
		this.sendTo( to, { t: 'newer', term: this.term, snap: this.provider() } );

	}

	takeOver( from, m ) {

		const to = m.t === 'handoff' ? m.to : from;
		const newer = m.term > this.term;
		if ( ! newer ) {

			// a stale claim: whoever made it missed the newer term — if I run the world, tell them
			if ( m.term < this.term ) this.correct( from );
			return;

		}

		// states count their steps (tick): one older than mine (its maker was cut off, or missed the latest) isn't
		// applied over mine — I keep mine and give it to whoever runs the world next. The world that ran longest wins
		const older = this.behindMe( m.snap );
		const wasMine = this.mine;
		this.term = m.term;
		this.authority = to;
		const st = this.status.get( from );
		if ( st && m.me ) { st.active = m.me.active; st.ready = m.me.ready; } // (the maker's own presence, as it says)
		this.claimWaitSince = 0;
		if ( wasMine && to !== this.me ) this.emit( 'stop' );
		if ( to === this.me ) {

			this.emit( 'start', older ? null : m.snap ?? null );
			if ( older ) this.sendSnapshot( this.provider(), true, true );

		} else if ( m.snap && ! older ) this.emit( 'snapshot', m.snap, true );
		this.emit( 'authority', { id: to, term: this.term, mine: to === this.me } );
		if ( older && to && to !== this.me ) this.offerNewer( to );
		this.reconcile(); // (handed to me while I'm tabbed out, say: passed on at once)

	}

	// ---------------------------------------------------------------- the game's traffic
	sendPose( p ) { this.sendAll( { t: 'pose', p }, 'unreliable' ); }

	setLook( look ) {

		this.look = look;
		const m = this.member( this.me );
		if ( m ) m.look = look;
		this.sendAll( { t: 'look', look } );

	}

	// a chat message to everyone; returns what was sent ('' if nothing)
	chat( text ) {

		text = cleanChat( text );
		if ( ! text || ! this.admitted || this.ended ) return '';
		this.sendAll( { t: 'chat', text } );
		return text;

	}

	// a snapshot: on the unreliable channel by default (Netlib's is ordered: a lost one is skipped, never overtaken);
	// reliable for the ones that must arrive (a newer state taken over)
	sendSnapshot( snap, full = false, reliable = false ) {

		if ( ! this.mine ) return;
		this.sendAll( { t: 'snap', term: this.term, full, snap }, reliable ? 'reliable' : 'unreliable' );

	}

	// ask the authority to do something to the world (it may be me). Dropped while the world is paused
	sendAction( act ) {

		if ( this.mine ) this.emit( 'action', this.me, act );
		else if ( this.authority ) this.sendTo( this.authority, { t: 'act', act } );

	}

}
