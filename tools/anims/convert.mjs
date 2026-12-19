// Mixamo FBX clips → one clip set for the game (public/anims/<set>.json), retargeted onto VRM humanoid bones.
//
//   node tools/anims/convert.mjs <set> <dir> name=file.fbx …
//   e.g. node tools/anims/convert.mjs female ~/Downloads/mixamo/female idle=idle.fbx walk=walking.fbx run=running.fbx jump=jump.fbx
//
// Download from Mixamo as FBX Binary, Without Skin, 30 fps, no keyframe reduction (In Place or not: the forward motion
// of a walk or run is measured and taken out here, its length kept as the clip's stride).
//
// Retargeting (as three-vrm's Mixamo example does): VRM normalized bones rest at identity with world-aligned axes, so
// each Mixamo key goes to world-aligned form: parent's rest world rotation × key × own rest world rotation⁻¹. Done for
// a VRM 1.0 (facing +Z, like Mixamo); character.js flips x and z for a VRM 0.x. The hips' position is stored in
// hips heights (the motion's rest hips height = 1), scaled to the character at load.
//
// Per clip: duration, fps, bones { vrmBone: [x, y, z, w, …] per frame }, hips [x, y, z, …] per frame, and
// - walk / run (any clip named walk* or run*): stride (hips heights travelled per loop, forward motion removed),
//   phase (fraction of the loop where the left foot is furthest forward: walk and run line up by it)
// - jump: takeoff and land (s: both feet leave the ground; the first comes back)
// - hardLand* (a landing from a fall): land (s: the first frame a foot is down)
// - swim*, sprint*, strafe*, back*, crouchWalk*, fly*, roll*: their travel taken out too (stride kept)
// - runJump*: like jump
// - roll*: start, end (s: the hips go down; they're back up)
// A clip made facing backwards (its hips turned over 135° on average: Mixamo's Run Backward) is turned round
// - punch*: hand ('left' | 'right': the fist that goes out), start (s: it starts out), strike (s: furthest out). Its
//   first frame is the guard (character.js holds it to block)
// - slash*, attack* (a weapon's swing): start (s: the right hand gets going), strike (s: at its fastest: the blow),
//   end (s: slowed again — the rest is the recovery), top (s: the right hand highest before the blow: a wind-up's top)
//
// three's FBXLoader (r187) reads past the end of these files' data (FBX 7.7: it misses the top-level null record and
// takes the footer for a node: "Unknown property type"), so each file is cut at that record first.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
globalThis.window ??= globalThis; globalThis.self ??= globalThis;
const THREE = await import( 'three' );
const { FBXLoader } = await import( 'three/examples/jsm/loaders/FBXLoader.js' );

const MAP = {
	Hips: 'hips', Spine: 'spine', Spine1: 'chest', Spine2: 'upperChest', Neck: 'neck', Head: 'head',
	LeftShoulder: 'leftShoulder', LeftArm: 'leftUpperArm', LeftForeArm: 'leftLowerArm', LeftHand: 'leftHand',
	RightShoulder: 'rightShoulder', RightArm: 'rightUpperArm', RightForeArm: 'rightLowerArm', RightHand: 'rightHand',
	LeftUpLeg: 'leftUpperLeg', LeftLeg: 'leftLowerLeg', LeftFoot: 'leftFoot', LeftToeBase: 'leftToes',
	RightUpLeg: 'rightUpperLeg', RightLeg: 'rightLowerLeg', RightFoot: 'rightFoot', RightToeBase: 'rightToes'
};
for ( const s of [ 'Left', 'Right' ] ) {

	const v = s.toLowerCase();
	MAP[ s + 'HandThumb1' ] = v + 'ThumbMetacarpal'; MAP[ s + 'HandThumb2' ] = v + 'ThumbProximal'; MAP[ s + 'HandThumb3' ] = v + 'ThumbDistal';
	for ( const [ m, f ] of [ [ 'Index', 'Index' ], [ 'Middle', 'Middle' ], [ 'Ring', 'Ring' ], [ 'Pinky', 'Little' ] ] ) {

		MAP[ s + 'Hand' + m + '1' ] = v + f + 'Proximal'; MAP[ s + 'Hand' + m + '2' ] = v + f + 'Intermediate'; MAP[ s + 'Hand' + m + '3' ] = v + f + 'Distal';

	}

}

// the file up to (and with) its top-level null record
function cut( buf ) {

	const dv = new DataView( buf.buffer, buf.byteOffset, buf.byteLength );
	const version = dv.getUint32( 23, true );
	if ( buf.subarray( 0, 18 ).toString( 'latin1' ) !== 'Kaydara FBX Binary' ) throw new Error( 'not a binary FBX' );
	const W = version >= 7500 ? 8 : 4, rd = ( o ) => W === 8 ? Number( dv.getBigUint64( o, true ) ) : dv.getUint32( o, true );
	let o = 27;
	while ( o + 3 * W + 1 <= buf.length ) {

		const end = rd( o );
		if ( end === 0 ) return buf.subarray( 0, o + 3 * W + 1 );
		o = end;

	}
	return buf;

}

function load( file ) {

	const b = cut( readFileSync( file ) );
	return new FBXLoader().parse( b.buffer.slice( b.byteOffset, b.byteOffset + b.byteLength ), '' );

}

const r4 = ( v ) => Math.round( v * 1e4 ) / 1e4;

function convert( file, name ) {

	const obj = load( file );
	// (some files hold an empty take besides Mixamo's: the longest one)
	const clip = obj.animations.reduce( ( a, c ) => ( ! a || c.duration > a.duration ? c : a ), null );
	if ( ! ( clip?.duration > 0 ) ) throw new Error( file + ': no animation' );
	const node = ( m ) => obj.getObjectByName( 'mixamorig' + m );
	const hips = node( 'Hips' );
	if ( ! hips ) throw new Error( file + ': no mixamorig Hips (not a Mixamo rig?)' );
	obj.updateMatrixWorld( true );
	const v = new THREE.Vector3(), q = new THREE.Quaternion();

	// the rest: world rotations, the hips' height
	const rest = new Map();
	for ( const m of Object.keys( MAP ) ) {

		const n = node( m );
		if ( n ) rest.set( m, { n, inv: n.getWorldQuaternion( new THREE.Quaternion() ).invert(), parent: n.parent.getWorldQuaternion( new THREE.Quaternion() ) } );

	}
	const restHips = hips.getWorldPosition( new THREE.Vector3() );
	const foot = { L: node( 'LeftToeBase' ) ?? node( 'LeftFoot' ), R: node( 'RightToeBase' ) ?? node( 'RightFoot' ) };
	const H = restHips.y;
	const toe0 = Math.min( foot.L.getWorldPosition( new THREE.Vector3() ).y, foot.R.getWorldPosition( new THREE.Vector3() ).y ); // (the feet's rest height)

	// sampled at the clip's own rate
	const fps = 30, frames = Math.max( 2, Math.round( clip.duration * fps ) + 1 );
	const mixer = new THREE.AnimationMixer( obj );
	const action = mixer.clipAction( clip ); action.setLoop( THREE.LoopOnce ); action.clampWhenFinished = true; action.play();
	const out = { duration: r4( clip.duration ), fps, frames, bones: {}, hips: [] };
	for ( const m of rest.keys() ) out.bones[ MAP[ m ] ] = [];
	const hp = [], fz = [], fy = [], hz = [], aimAt = [], rh = [];
	const chestN = node( 'Spine2' ) ?? node( 'Spine1' ), handN = { left: node( 'LeftHand' ), right: node( 'RightHand' ) };
	for ( let i = 0; i < frames; i ++ ) {

		mixer.setTime( Math.min( i / fps, clip.duration ) );
		obj.updateMatrixWorld( true );
		for ( const [ m, r ] of rest ) {

			q.copy( r.n.quaternion ).premultiply( r.parent ).multiply( r.inv );
			out.bones[ MAP[ m ] ].push( q.x, q.y, q.z, q.w );

		}
		hips.getWorldPosition( v );
		hp.push( v.clone() );
		const l = foot.L.getWorldPosition( new THREE.Vector3() ), rr = foot.R.getWorldPosition( new THREE.Vector3() );
		fz.push( l.z - v.z );
		fy.push( [ l.y, rr.y ] );
		const ch = chestN.getWorldPosition( new THREE.Vector3() );
		hz.push( { left: handN.left.getWorldPosition( new THREE.Vector3() ).z - ch.z, right: handN.right.getWorldPosition( new THREE.Vector3() ).z - ch.z } );
		// each fist's direction from its shoulder, as a yaw (0: straight ahead, +Z)
		const dir = ( h, sh ) => { const d = handN[ h ].getWorldPosition( new THREE.Vector3() ).sub( node( sh ).getWorldPosition( new THREE.Vector3() ) ); return Math.atan2( d.x, d.z ); };
		aimAt.push( { left: dir( 'left', 'LeftArm' ), right: dir( 'right', 'RightArm' ) } );
		rh.push( handN.right.getWorldPosition( new THREE.Vector3() ).sub( v ) ); // (the right hand, from the hips: a swing's speed)

	}
	// facing backwards (the hips' forward, on average): the whole clip turned half round (hips rotation and travel)
	let fx = 0, fzs = 0;
	for ( let i = 0; i < frames; i ++ ) { const hq = out.bones.hips; q.set( hq[ i * 4 ], hq[ i * 4 + 1 ], hq[ i * 4 + 2 ], hq[ i * 4 + 3 ] ); v.set( 0, 0, 1 ).applyQuaternion( q ); fx += v.x; fzs += v.z; }
	if ( Math.abs( Math.atan2( fx, fzs ) ) > 0.75 * Math.PI ) {

		const turn = new THREE.Quaternion().setFromAxisAngle( new THREE.Vector3( 0, 1, 0 ), Math.PI ), hq = out.bones.hips;
		for ( let i = 0; i < frames; i ++ ) { q.set( hq[ i * 4 ], hq[ i * 4 + 1 ], hq[ i * 4 + 2 ], hq[ i * 4 + 3 ] ).premultiply( turn ); hq[ i * 4 ] = q.x; hq[ i * 4 + 1 ] = q.y; hq[ i * 4 + 2 ] = q.z; hq[ i * 4 + 3 ] = q.w; }
		for ( const p of hp ) { p.x = - p.x; p.z = - p.z; }
		restHips.x = - restHips.x; restHips.z = - restHips.z;
		out.turned = true;

	}
	// quaternions kept on one hemisphere frame to frame (no flips when interpolated)
	for ( const a of Object.values( out.bones ) ) for ( let i = 4; i < a.length; i += 4 ) {

		if ( a[ i ] * a[ i - 4 ] + a[ i + 1 ] * a[ i - 3 ] + a[ i + 2 ] * a[ i - 2 ] + a[ i + 3 ] * a[ i - 1 ] < 0 ) for ( let k = 0; k < 4; k ++ ) a[ i + k ] = - a[ i + k ];

	}
	for ( const k of Object.keys( out.bones ) ) out.bones[ k ] = out.bones[ k ].map( r4 );

	// clips in the air (jumps, falls, a hard landing's start): the body lowered by however far its lowest foot is off
	// the ground, frame by frame — the game moves her up and down itself (her feet at its height)
	if ( /^(jump|runJump|fall|hardLand)/.test( name ) ) for ( let i = 0; i < frames; i ++ ) hp[ i ].y -= Math.max( 0, Math.min( fy[ i ][ 0 ], fy[ i ][ 1 ] ) - toe0 );
	const loco = /^(walk|run|sprint|swim|strafe|back|crouchWalk|fly|roll)/.test( name ); // (moving clips: their travel taken out; runJump too)
	// climbing a wall: the loops' travel taken out, up and down too (the game moves her: rise, hips heights a loop); the
	// pull over the top keeps its rise and its step forward (top: the game moves her to the top over the clip). wall:
	// how far in front of the hips the wall is (hands and toes on it, on average), in hips heights
	const climbLoop = /^climb(Up|Down)/.test( name );
	if ( /^climb/.test( name ) ) {

		const dd = hp[ frames - 1 ].clone().sub( hp[ 0 ] );
		out.rise = r4( dd.y / H ); out.ahead = r4( dd.z / H );
		let w = 0; for ( let i = 0; i < frames; i ++ ) w += ( rh[ i ].z + fz[ i ] ) / 2; out.wall = r4( w / frames / H );

	}
	const d = hp[ frames - 1 ].clone().sub( hp[ 0 ] );
	for ( let i = 0; i < frames; i ++ ) {

		const t = i / ( frames - 1 );
		const p = hp[ i ].clone();
		if ( loco ) p.x -= d.x * t, p.z -= d.z * t; // (the forward motion out; the sway stays)
		if ( climbLoop ) p.x -= d.x * t, p.y -= d.y * t, p.z -= d.z * t;
		// relative to the rest's x, z (what's left of the travel's start centred), in hips heights
		out.hips.push( r4( ( p.x - ( loco ? hp[ 0 ].x : restHips.x ) ) / H ), r4( p.y / H ), r4( ( p.z - ( loco ? hp[ 0 ].z : restHips.z ) ) / H ) );

	}
	if ( loco ) {

		// centre the sway on 0
		for ( const c of [ 0, 2 ] ) { let m = 0; for ( let i = c; i < out.hips.length; i += 3 ) m += out.hips[ i ]; m /= frames; for ( let i = c; i < out.hips.length; i += 3 ) out.hips[ i ] = r4( out.hips[ i ] - m ); }
		out.stride = r4( Math.hypot( d.x, d.z ) / H );
		let best = 0;
		for ( let i = 1; i < frames - 1; i ++ ) if ( fz[ i ] > fz[ best ] ) best = i;
		out.phase = r4( best / ( frames - 1 ) );

	}
	if ( /^(jump|runJump)/.test( name ) ) {

		const g = Math.min( ...fy.map( ( [ a, b ] ) => Math.min( a, b ) ) ), up = 0.06 * H;
		const off = fy.map( ( [ a, b ] ) => a > g + up && b > g + up );
		const t0 = off.indexOf( true ), t1 = off.indexOf( false, t0 );
		out.takeoff = r4( t0 / fps ); out.land = r4( ( t1 < 0 ? frames - 1 : t1 ) / fps );

	}
	if ( /^roll/.test( name ) ) {

		const y = hp.map( ( p ) => p.y ), y0 = y[ 0 ], y1 = y[ frames - 1 ];
		const i0 = y.findIndex( ( v ) => v < 0.95 * y0 );
		let i1 = frames - 1;
		while ( i1 > i0 && y[ i1 ] > 0.85 * y1 ) i1 --;
		out.start = r4( Math.max( 0, i0 ) / fps ); out.end = r4( Math.min( frames - 1, i1 + 1 ) / fps );

	}
	if ( /^hardLand/.test( name ) ) {

		const g = Math.min( ...fy.map( ( [ a, b ] ) => Math.min( a, b ) ) ), up = 0.06 * H;
		const t1 = fy.findIndex( ( [ a, b ] ) => Math.min( a, b ) <= g + up );
		out.land = r4( Math.max( 0, t1 ) / fps );

	}
	if ( /^punch/.test( name ) ) {

		const reach = ( side ) => Math.max( ...hz.map( ( h ) => h[ side ] - hz[ 0 ][ side ] ) );
		const hand = reach( 'left' ) >= reach( 'right' ) ? 'left' : 'right', e = hz.map( ( h ) => h[ hand ] - hz[ 0 ][ hand ] );
		let k = 0;
		for ( let i = 1; i < frames; i ++ ) if ( e[ i ] > e[ k ] ) k = i;
		let i0 = k;
		while ( i0 > 0 && e[ i0 - 1 ] > 0.1 * e[ k ] ) i0 --;
		out.hand = hand; out.start = r4( i0 / fps ); out.strike = r4( k / fps );
		out.aim = r4( aimAt[ k ][ hand ] ); // (the fist's yaw at the strike: character.js turns the punch by −aim, so it goes straight)

	}
	if ( /^(slash|attack)/.test( name ) ) {

		const sp = rh.map( ( p, i ) => i ? p.distanceTo( rh[ i - 1 ] ) * fps / H : 0 );
		let k = 0;
		for ( let i = 1; i < frames; i ++ ) if ( sp[ i ] > sp[ k ] ) k = i;
		let i0 = k, i1 = k;
		while ( i0 > 0 && sp[ i0 - 1 ] > 0.25 * sp[ k ] ) i0 --;
		while ( i1 < frames - 1 && sp[ i1 + 1 ] > 0.15 * sp[ k ] ) i1 ++;
		out.start = r4( i0 / fps ); out.strike = r4( k / fps ); out.end = r4( i1 / fps );
		let top = 0;
		for ( let i = 1; i < k; i ++ ) if ( rh[ i ].y > rh[ top ].y ) top = i;
		out.top = r4( top / fps );

	}
	console.log( `  ${ name.padEnd( 8 ) } ${ file.split( '/' ).pop().padEnd( 26 ) } ${ out.duration.toFixed( 2 ) } s, ${ Object.keys( out.bones ).length } bones` +
		( loco ? `, stride ${ ( out.stride * H / 100 ).toFixed( 2 ) } m (motion's scale), left foot forward at ${ out.phase }` : '' ) +
		( out.takeoff !== undefined ? `, off the ground ${ out.takeoff }–${ out.land } s` : out.land !== undefined ? `, lands at ${ out.land } s` : '' ) +
		( out.end !== undefined && out.strike === undefined ? `, down ${ out.start }–${ out.end } s` : '' ) + ( out.turned ? ', turned round' : '' ) +
		( out.strike !== undefined && ! out.hand ? `, swings ${ out.start }–${ out.end } s, the blow at ${ out.strike } s` : '' ) +
		( out.rise !== undefined ? `, rises ${ ( out.rise * H / 100 ).toFixed( 2 ) } m, forward ${ ( out.ahead * H / 100 ).toFixed( 2 ) } m, the wall ${ ( out.wall * H / 100 ).toFixed( 2 ) } m ahead (motion's scale)` : '' ) +
		( out.hand ? `, ${ out.hand } fist out from ${ out.start } s, furthest at ${ out.strike } s, aimed ${ ( out.aim * 180 / Math.PI ).toFixed( 0 ) }° off straight` : '' ) );
	return out;

}

const [ set, dir, ...pairs ] = process.argv.slice( 2 );
if ( ! set || ! dir || ! pairs.length ) { console.log( 'usage: node tools/anims/convert.mjs <set> <dir> name=file.fbx …' ); process.exit( 1 ); }
const clips = {};
console.log( set + ':' );
for ( const p of pairs ) { const [ name, file ] = p.split( /=(.*)/ ); clips[ name ] = convert( resolve( dir, file ), name ); }
const outDir = join( import.meta.dirname, '../../public/anims' );
mkdirSync( outDir, { recursive: true } );
const json = JSON.stringify( { set, source: 'Mixamo', clips } );
writeFileSync( join( outDir, set + '.json' ), json );
console.log( `→ public/anims/${ set }.json (${ ( json.length / 1024 ).toFixed( 0 ) } KB)` );
