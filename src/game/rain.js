import * as THREE from 'three/webgpu';
import { uniform, vec2, vec3, vec4, float, instanceIndex, hash, mod, mrt, length, select, texture, sin, cos, uv } from 'three/tsl';

// Rain: thin streaks falling through a box that moves with the camera, laid out on the GPU (each drop's place from its
// index and the time: nothing written per frame). A drop keeps its place in the world as the camera moves (its
// position wraps round the box, not with it). How many fall: amount (env.rain); straight down (game.js passes no wind: drifting streaks that stay upright looked like sliding rain). Solid, pale and
// thin (see-through blends nothing in this renderer); marked as grass in the normal target (no outlines)
// In the cold country (update's cold, 0 … 1) that share of the drops are snowflakes: slow, drifting, round and white
const DROPS = 7000, BOX = [ 30, 18, 30 ];
// what's built keeps the rain off (setCover): the highest roof, floor or foundation top over each spot, in a window of
// 64 m round the camera (0.25 m a texel; moved along as it goes 16 m), and no drop drawn below it
const COVER_N = 256, COVER_M = 0.25, COVER_STEP = 16, NONE = - 1e9;

export function createRain( scene ) {

	const uAmount = uniform( 0 ), uTime = uniform( 0 ), uCam = uniform( new THREE.Vector3() ), uWind = uniform( new THREE.Vector2() );
	const uLight = uniform( 1 ), uCold = uniform( 0 );
	const i = float( instanceIndex );
	const r = vec3( hash( i.mul( 1.17 ) ), hash( i.mul( 2.31 ).add( 7 ) ), hash( i.mul( 3.73 ).add( 13 ) ) );
	const flake = hash( i.mul( 9.3 ).add( 5 ) ).lessThan( uCold );
	const pace = hash( i.mul( 5.1 ).add( 3 ) ), speed = select( flake, pace.mul( 0.7 ).add( 0.9 ), pace.mul( 2.5 ).add( 8 ) ); // m/s
	const B = vec3( ...BOX );
	const fall = vec3( uWind.x, speed.negate(), uWind.y ).mul( uTime );
	const local = mod( r.mul( B ).add( fall ).sub( uCam ), B ); // (0 … B: the drop's place in the box, wrapping)
	const turn = uTime.mul( pace.add( 0.6 ) ).add( i ), drift = select( flake, vec3( sin( turn ), 0, cos( turn.mul( 0.8 ) ) ).mul( 0.35 ), vec3( 0 ) );
	const pos = uCam.add( local ).sub( B.mul( vec3( 0.5, 0.35, 0.5 ) ) ).add( drift );
	const coverData = new Float32Array( COVER_N * COVER_N ).fill( NONE );
	const coverTex = new THREE.DataTexture( coverData, COVER_N, COVER_N, THREE.RedFormat, THREE.FloatType );
	coverTex.magFilter = coverTex.minFilter = THREE.NearestFilter;
	coverTex.needsUpdate = true;
	const uCoverAt = uniform( new THREE.Vector2( 1e7, 1e7 ) );
	const roofTop = texture( coverTex, pos.xz.sub( uCoverAt ).div( COVER_N * COVER_M ) ).level( 0 ).r;
	const shown = hash( i.mul( 7.7 ).add( 1 ) ).lessThan( uAmount ).and( pos.y.greaterThan( roofTop ) );
	const mat = new THREE.SpriteNodeMaterial();
	mat.positionNode = pos;
	// (wider further off: a far drop still covers a pixel or so, and doesn't flicker in and out)
	const w = length( pos.sub( uCam ) ).mul( 0.0011 ).add( 0.005 );
	mat.scaleNode = select( shown, select( flake, vec2( w.mul( 2.2 ).add( pace.mul( 0.02 ) ).add( 0.02 ) ), vec2( w, 0.38 ) ), vec2( 0 ) );
	// (a flake: round, cut out of its square)
	mat.colorNode = vec4( select( flake, vec3( 0.95, 0.97, 1 ), vec3( 0.5, 0.55, 0.63 ) ).mul( uLight ), select( flake, float( 1 ).sub( length( uv().sub( 0.5 ) ) ), float( 1 ) ) );
	mat.alphaTest = 0.5;
	mat.mrtNode = mrt( { normal: vec4( 0, 0, 1, 1 ) } );
	const sprite = new THREE.Sprite( mat );
	sprite.count = DROPS;
	sprite.frustumCulled = false;
	sprite.visible = false;
	scene.add( sprite );

	// amount: 0 … 1; wind: m/s sideways (x, z); light: how lit the drops look (the sky's light)
	const update = ( dt, amount, camera, wind, light, cold = 0 ) => {

		sprite.visible = amount > 0.01;
		if ( ! sprite.visible ) return;
		uAmount.value = amount;
		uTime.value += dt;
		uCam.value.copy( camera.position );
		moveCover( camera.position );
		uWind.value.set( wind[ 0 ], wind[ 1 ] );
		uLight.value = light;
		uCold.value = cold;

	};

	// rects: [ { x, z, rot, hx, hz, y, rise } ] — a top over |lx| ≤ hx, |lz| ≤ hz in its frame (rot: three's
	// rotation.y), at y + rise · ( lz + hz ) (a roof slopes up its local +z)
	let cover = [], coverAt = null;
	const drawCover = () => {

		coverData.fill( NONE );
		const ox = uCoverAt.value.x, oz = uCoverAt.value.y;
		for ( const c of cover ) {

			const cs = Math.cos( c.rot ), sn = Math.sin( c.rot ), R = Math.hypot( c.hx, c.hz );
			// (inside the window's edge only: the clamped lookup beyond it finds no cover)
			const i0 = Math.max( 1, Math.floor( ( c.x - R - ox ) / COVER_M ) ), i1 = Math.min( COVER_N - 2, Math.ceil( ( c.x + R - ox ) / COVER_M ) );
			const j0 = Math.max( 1, Math.floor( ( c.z - R - oz ) / COVER_M ) ), j1 = Math.min( COVER_N - 2, Math.ceil( ( c.z + R - oz ) / COVER_M ) );
			for ( let j = j0; j <= j1; j ++ ) for ( let i = i0; i <= i1; i ++ ) {

				const dx = ox + ( i + 0.5 ) * COVER_M - c.x, dz = oz + ( j + 0.5 ) * COVER_M - c.z;
				const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
				if ( Math.abs( lx ) > c.hx || Math.abs( lz ) > c.hz ) continue;
				const k = j * COVER_N + i, top = c.y + ( c.rise ?? 0 ) * ( lz + c.hz );
				if ( top > coverData[ k ] ) coverData[ k ] = top;

			}

		}
		coverTex.needsUpdate = true;

	};
	const moveCover = ( p, force = false ) => {

		const cx = Math.round( p.x / COVER_STEP ) * COVER_STEP, cz = Math.round( p.z / COVER_STEP ) * COVER_STEP;
		if ( ! force && coverAt && coverAt[ 0 ] === cx && coverAt[ 1 ] === cz ) return;
		coverAt = [ cx, cz ];
		uCoverAt.value.set( cx - COVER_N * COVER_M / 2, cz - COVER_N * COVER_M / 2 );
		if ( cover.length || force ) drawCover();

	};
	const setCover = ( rects ) => { cover = rects; if ( coverAt ) moveCover( { x: coverAt[ 0 ], z: coverAt[ 1 ] }, true ); };

	return { update, sprite, setCover };

}
