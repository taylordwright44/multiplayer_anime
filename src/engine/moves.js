// Animation clips (public/anims/<set>.json, made from Mixamo FBX by tools/anims/convert.mjs) on a VRM's normalized
// humanoid bones: poses are sampled from clips and blended here; character.js decides the weights.
//
// A pose: one quaternion per bone of the set (normalized-bone space, VRM 1.0 axes) and the hips' position in hips
// heights. character.js applies it (x and z flipped for a VRM 0.x, the hips scaled to the model).

const sets = new Map();

/** a clip set by URL (fetched once, shared by every character using it) */
export function loadMoves( url ) {

	if ( ! sets.has( url ) ) sets.set( url, fetch( url ).then( ( r ) => {

		if ( ! r.ok || ! /json/.test( r.headers.get( 'content-type' ) ?? '' ) ) throw new Error( 'moves: no clip set at ' + url );
		return r.json();

	} ).then( prepare ) );
	return sets.get( url );

}

function prepare( json ) {

	const clips = Object.values( json.clips );
	const bones = [ ...new Set( clips.flatMap( ( c ) => Object.keys( c.bones ) ) ) ];
	for ( const c of clips ) {

		// per clip: one Float32Array per bone in the set's order (null: the clip doesn't move it)
		c.q = bones.map( ( b ) => c.bones[ b ] ? Float32Array.from( c.bones[ b ] ) : null );
		c.h = Float32Array.from( c.hips );
		delete c.bones; delete c.hips;

	}
	return { bones, clips: json.clips };

}

/**
 * `set`'s clips with their bones in `base`'s order (a weapon's set used on a body's: the poses must line up; the same
 * converter writes both, so usually they already do), base's clips under them: `set`'s own win, base's fill in the rest
 */
const merged = new WeakMap();
export function over( set, base ) {

	let byBase = merged.get( set );
	if ( ! byBase ) merged.set( set, byBase = new WeakMap() );
	if ( byBase.has( base ) ) return byBase.get( base );
	const same = set.bones.length === base.bones.length && set.bones.every( ( b, i ) => b === base.bones[ i ] );
	const clips = { ...base.clips };
	for ( const [ k, c ] of Object.entries( set.clips ) ) clips[ k ] = same ? c : { ...c, q: base.bones.map( ( b ) => c.q[ set.bones.indexOf( b ) ] ?? null ) };
	byBase.set( base, clips );
	return clips;

}

export const newPose = ( set ) => ( { q: new Float32Array( set.bones.length * 4 ).fill( 0 ).map( ( v, i ) => ( i % 4 === 3 ? 1 : 0 ) ), h: new Float32Array( [ 0, 1, 0 ] ) } );

/** the clip at time t (s; looped, or held at the ends with loop false) into pose `out` */
export function sample( out, clip, t, loop = true ) {

	const d = clip.duration;
	t = loop ? ( ( t % d ) + d ) % d : Math.min( Math.max( t, 0 ), d );
	const f = t * clip.fps, i0 = Math.min( Math.floor( f ), clip.frames - 1 ), i1 = Math.min( i0 + 1, clip.frames - 1 ), k = f - i0;
	const q = out.q;
	for ( let b = 0; b < clip.q.length; b ++ ) {

		const a = clip.q[ b ];
		if ( ! a ) { q[ b * 4 ] = q[ b * 4 + 1 ] = q[ b * 4 + 2 ] = 0; q[ b * 4 + 3 ] = 1; continue; }
		nlerpInto( q, b * 4, a, i0 * 4, a, i1 * 4, k );

	}
	const h = clip.h;
	for ( let c = 0; c < 3; c ++ ) out.h[ c ] = h[ i0 * 3 + c ] + ( h[ i1 * 3 + c ] - h[ i0 * 3 + c ] ) * k;
	return out;

}

/** a ← a toward b by w (0: a, 1: b) */
export function blend( a, b, w ) {

	if ( w <= 1e-4 ) return a;
	if ( w >= 1 - 1e-4 ) { a.q.set( b.q ); a.h.set( b.h ); return a; }
	for ( let i = 0; i < a.q.length; i += 4 ) nlerpInto( a.q, i, a.q, i, b.q, i, w );
	for ( let c = 0; c < 3; c ++ ) a.h[ c ] += ( b.h[ c ] - a.h[ c ] ) * w;
	return a;

}

// normalized lerp of two quaternions (the shorter way round): close enough to slerp between neighbouring frames and
// for blending poses
function nlerpInto( out, o, a, ia, b, ib, k ) {

	const ax = a[ ia ], ay = a[ ia + 1 ], az = a[ ia + 2 ], aw = a[ ia + 3 ];
	let bx = b[ ib ], by = b[ ib + 1 ], bz = b[ ib + 2 ], bw = b[ ib + 3 ];
	if ( ax * bx + ay * by + az * bz + aw * bw < 0 ) { bx = - bx; by = - by; bz = - bz; bw = - bw; }
	const x = ax + ( bx - ax ) * k, y = ay + ( by - ay ) * k, z = az + ( bz - az ) * k, w = aw + ( bw - aw ) * k;
	const n = 1 / ( Math.hypot( x, y, z, w ) || 1 );
	out[ o ] = x * n; out[ o + 1 ] = y * n; out[ o + 2 ] = z * n; out[ o + 3 ] = w * n;

}

/** the clip mirrored left ↔ right (a left jab → a right one): bones swapped by side, each rotation reflected in the
 * body's middle plane (x: −x; in quaternions y and z flip), the hips' sideways sway too. Made once per clip */
export function mirrored( set, clip ) {

	if ( clip.mirror ) return clip.mirror;
	const other = ( n ) => n.startsWith( 'left' ) ? 'right' + n.slice( 4 ) : n.startsWith( 'right' ) ? 'left' + n.slice( 5 ) : n;
	const q = set.bones.map( ( n ) => {

		const a = clip.q[ set.bones.indexOf( other( n ) ) ];
		if ( ! a ) return null;
		const m = new Float32Array( a.length );
		for ( let i = 0; i < a.length; i += 4 ) { m[ i ] = a[ i ]; m[ i + 1 ] = - a[ i + 1 ]; m[ i + 2 ] = - a[ i + 2 ]; m[ i + 3 ] = a[ i + 3 ]; }
		return m;

	} );
	const h = Float32Array.from( clip.h );
	for ( let i = 0; i < h.length; i += 3 ) h[ i ] = - h[ i ];
	const hand = clip.hand === 'left' ? 'right' : clip.hand === 'right' ? 'left' : clip.hand;
	clip.mirror = { ...clip, q, h, hand, mirror: clip };
	return clip.mirror;

}

/** a ← a toward b, the bones `upper` marks by wUp, the rest (and the hips' position) by wLow */
export function blendSplit( a, b, upper, wUp, wLow ) {

	if ( wUp <= 1e-4 && wLow <= 1e-4 ) return a;
	for ( let i = 0, k = 0; i < a.q.length; i += 4, k ++ ) {

		const w = upper[ k ] ? wUp : wLow;
		if ( w > 1e-4 ) nlerpInto( a.q, i, a.q, i, b.q, i, Math.min( w, 1 ) );

	}
	for ( let c = 0; c < 3; c ++ ) a.h[ c ] += ( b.h[ c ] - a.h[ c ] ) * wLow;
	return a;

}

/** which of the set's bones are the upper body (spine up: the torso, arms, hands, neck and head) */
export const upperBody = ( set ) => Uint8Array.from( set.bones, ( n ) => /^(spine|chest|upperChest|neck|head|left(Shoulder|UpperArm|LowerArm|Hand|Thumb|Index|Middle|Ring|Little)|right(Shoulder|UpperArm|LowerArm|Hand|Thumb|Index|Middle|Ring|Little)|.*Eye|jaw)/.test( n ) ? 1 : 0 );
