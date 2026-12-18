// Voice chat, over the players' own WebRTC connections: the microphone's track is added to each admitted player's
// RTCPeerConnection, and theirs arrive on it. No server carries the audio (but a relayed connection relays it too).
//
// Netlib has no voice API: this uses its Peer's `conn` (the RTCPeerConnection; typed as public in its index.d.ts) and
// relies on it renegotiating when a track is added ('negotiationneeded' → its "perfect negotiation" over its own
// signalling; netlib.js 0.0.21). A Netlib update may change that: this file is the place to look first.
//
// Modes (the host's: session.config.voice): 'none'; 'proximity' (each voice comes from its player's character —
// panned, fading out by 40 m); 'global' (everyone at full volume, centred).
// The microphone (mine): push-to-talk (held: talk( true / false )), open (always on), or off. Asked for the first
// time it's needed (a talk, or open mic chosen).
//
//   const voice = createVoice( { transport, session, players } )   players: coop.players (positions; .talking set)
//   voice.update( camera )   each frame: the listener at the camera, each voice at its player
//   voice.talk( on )         push-to-talk
//   voice.input = 'ptt' | 'open' | 'off'     voice.volume = 0 … 2     voice.mute( id, on ), voice.muted( id )
//   voice.state: 'none' (no voice in this session) | 'unavailable' (no WebRTC here: tests) | 'idle' | 'asking' |
//                'denied' | 'ready';  voice.transmitting, voice.talking( id )

import { Vector3 } from 'three/webgpu';

const HEAR_MAX = 40, HEAR_FULL = 3; // m: proximity: full volume within 3 m, silent past 40
const SPEAK_LEVEL = 0.012; // RMS: someone's talking above it

export function createVoice( { transport, session, players } ) {

	const peers = new Map(); // id → { conn, sender, listening }
	const remotes = new Map(); // id → { stream, el, source, gain, panner, analyser, buf, level, heard }
	const mutedIds = new Set();
	let ctx = null, master = null, mic = null, micTrack = null, micAnalyser = null, micBuf = null;
	let state = transport.peerConnection ? 'idle' : 'unavailable';
	let input = 'ptt', holding = false, volume = 1, asking = null;
	const mode = () => session.config.voice ?? 'none';

	// the audio graph: made on the first gesture (a browser starts audio only after one)
	const audio = () => {

		if ( ! ctx ) {

			ctx = new AudioContext();
			master = ctx.createGain();
			master.gain.value = volume;
			master.connect( ctx.destination );

		}

		if ( ctx.state === 'suspended' ) ctx.resume().catch( () => {} );
		return ctx;

	};
	for ( const t of [ 'pointerdown', 'keydown', 'touchstart' ] ) addEventListener( t, () => { if ( mode() !== 'none' ) audio(); }, { capture: true } );

	const askMic = () => {

		if ( mic || asking || state === 'unavailable' ) return asking;
		state = 'asking';
		asking = navigator.mediaDevices.getUserMedia( { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false } ).then( ( s ) => {

			mic = s; micTrack = s.getAudioTracks()[ 0 ];
			micTrack.enabled = false;
			audio();
			micAnalyser = ctx.createAnalyser(); micAnalyser.fftSize = 512; micBuf = new Float32Array( micAnalyser.fftSize );
			ctx.createMediaStreamSource( s ).connect( micAnalyser );
			state = 'ready';
			sync();

		} ).catch( ( e ) => { console.warn( 'microphone:', e ); state = 'denied'; } ).finally( () => { asking = null; } );
		return asking;

	};

	const transmitting = () => !! micTrack && mode() !== 'none' && ( input === 'open' || ( input === 'ptt' && holding ) );
	const applyTx = () => { if ( micTrack ) micTrack.enabled = transmitting(); };

	// a voice arriving: through an (unheard) audio element — Chrome plays a remote WebRTC stream into Web Audio only
	// while an element holds it — then gain (mute, volume) and a panner (proximity), into the master volume
	const hear = ( id, stream ) => {

		audio();
		const old = remotes.get( id );
		if ( old && old.stream.getAudioTracks()[ 0 ] === stream.getAudioTracks()[ 0 ] ) return;
		old?.source.disconnect();
		const el = new Audio();
		el.srcObject = stream; el.muted = true;
		el.play().catch( () => {} );
		const source = ctx.createMediaStreamSource( stream ), gain = ctx.createGain(), panner = ctx.createPanner(), analyser = ctx.createAnalyser();
		Object.assign( panner, { panningModel: 'HRTF', distanceModel: 'linear', refDistance: HEAR_FULL, maxDistance: HEAR_MAX, rolloffFactor: 1 } );
		analyser.fftSize = 512;
		source.connect( analyser );
		source.connect( gain ).connect( panner ).connect( master );
		gain.gain.value = mutedIds.has( id ) ? 0 : 1;
		remotes.set( id, { stream, el, source, gain, panner, analyser, buf: new Float32Array( analyser.fftSize ), level: 0, heard: 0 } );

	};

	const drop = ( id ) => {

		const r = remotes.get( id );
		if ( r ) { r.source.disconnect(); r.gain.disconnect(); r.panner.disconnect(); r.el.srcObject = null; remotes.delete( id ); }
		const p = peers.get( id );
		if ( p?.sender && p.conn.connectionState !== 'closed' ) { try { p.conn.removeTrack( p.sender ); } catch { /* closed */ } }
		peers.delete( id );

	};

	// the connections: each admitted player's (not someone still asking to join): listen for their voice; send mine
	// while voice is on (the track's added once: Netlib renegotiates; then only enabled / disabled)
	function sync() {

		if ( state === 'unavailable' ) return;
		const want = mode() !== 'none';
		const ids = new Set( session.members.map( ( m ) => m.id ).filter( ( id ) => id !== session.me ) );
		for ( const id of [ ...peers.keys() ] ) if ( ! ids.has( id ) ) drop( id );
		for ( const id of ids ) {

			const conn = transport.peerConnection( id );
			if ( ! conn || conn.connectionState === 'closed' ) { if ( peers.has( id ) ) drop( id ); continue; }
			let p = peers.get( id );
			if ( p && p.conn !== conn ) { drop( id ); p = null; }
			if ( ! p ) {

				p = { conn, sender: null };
				conn.addEventListener( 'track', ( e ) => { if ( e.track.kind === 'audio' ) hear( id, e.streams[ 0 ] ?? new MediaStream( [ e.track ] ) ); } );
				// (a track that came before this listener: picked up from the receivers)
				for ( const r of conn.getReceivers() ) if ( r.track?.kind === 'audio' && r.track.readyState === 'live' && ! remotes.has( id ) ) hear( id, new MediaStream( [ r.track ] ) );
				peers.set( id, p );

			}

			if ( want && micTrack && ! p.sender ) p.sender = conn.addTrack( micTrack, mic );
			else if ( ! want && p.sender ) { try { conn.removeTrack( p.sender ); } catch { /* closed */ } p.sender = null; }

		}

		applyTx();

	}

	const timer = setInterval( sync, 500 );
	session.on( 'roster', sync );
	session.on( 'config', () => { if ( mode() !== 'none' && input === 'open' ) askMic(); sync(); } );
	session.on( 'ended', () => api.close() );

	const rms = ( an, buf ) => { an.getFloatTimeDomainData( buf ); let s = 0; for ( let i = 0; i < buf.length; i ++ ) s += buf[ i ] * buf[ i ]; return Math.sqrt( s / buf.length ); };
	let myLevel = 0, mySpoke = 0;

	const api = {
		get state() { return mode() === 'none' ? 'none' : state; },
		get mode() { return mode(); },
		get transmitting() { return transmitting(); },
		get speaking() { return transmitting() && performance.now() - mySpoke < 300; },
		get input() { return input; },
		set input( v ) { input = v; if ( v === 'open' && mode() !== 'none' ) askMic(); applyTx(); },
		get volume() { return volume; },
		set volume( v ) { volume = v; if ( master ) master.gain.value = v; },
		talk( on ) {

			holding = on;
			if ( on && mode() !== 'none' && input === 'ptt' && ! mic ) askMic();
			applyTx();

		},
		mute( id, on = ! mutedIds.has( id ) ) { if ( on ) mutedIds.add( id ); else mutedIds.delete( id ); const r = remotes.get( id ); if ( r ) r.gain.gain.value = on ? 0 : 1; },
		muted: ( id ) => mutedIds.has( id ),
		talking: ( id ) => { const r = remotes.get( id ); return !! r && ! mutedIds.has( id ) && performance.now() - r.heard < 300; },
		hasVoice: ( id ) => remotes.has( id ),
		/** each frame: the listener at the camera; each voice at its player's head (proximity) or at the listener */
		update( camera ) {

			if ( ! ctx || mode() === 'none' ) return;
			const L = ctx.listener, t = ctx.currentTime, p = camera.position;
			const f = camera.getWorldDirection( _dir ), u = _up.set( 0, 1, 0 ).applyQuaternion( camera.quaternion );
			const set = ( param, v ) => { if ( param ) param.setTargetAtTime( v, t, 0.04 ); };
			if ( L.positionX ) { set( L.positionX, p.x ); set( L.positionY, p.y ); set( L.positionZ, p.z ); set( L.forwardX, f.x ); set( L.forwardY, f.y ); set( L.forwardZ, f.z ); set( L.upX, u.x ); set( L.upY, u.y ); set( L.upZ, u.z ); }
			else { L.setPosition( p.x, p.y, p.z ); L.setOrientation( f.x, f.y, f.z, u.x, u.y, u.z ); }
			const now = performance.now(), global = mode() === 'global';
			for ( const [ id, r ] of remotes ) {

				const pose = players.get( id )?.pose;
				const x = global || ! pose ? p.x : pose.x, y = global || ! pose ? p.y : pose.y + 1.5, z = global || ! pose ? p.z : pose.z;
				r.panner.panningModel = global ? 'equalpower' : 'HRTF';
				set( r.panner.positionX, x ); set( r.panner.positionY, y ); set( r.panner.positionZ, z );
				r.level = rms( r.analyser, r.buf );
				if ( r.level > SPEAK_LEVEL ) r.heard = now;
				const pl = players.get( id );
				if ( pl ) pl.talking = api.talking( id );

			}

			if ( micAnalyser && transmitting() ) { myLevel = rms( micAnalyser, micBuf ); if ( myLevel > SPEAK_LEVEL ) mySpoke = now; }

		},
		close() {

			clearInterval( timer );
			for ( const id of [ ...peers.keys() ] ) drop( id );
			for ( const id of [ ...remotes.keys() ] ) drop( id );
			mic?.getTracks().forEach( ( t ) => t.stop() );
			mic = micTrack = null;
			ctx?.close().catch( () => {} ); ctx = null;

		},
		// (tests)
		get remotes() { return remotes; },
		get level() { return myLevel; }
	};
	return api;

}

const _dir = new Vector3(), _up = new Vector3();
