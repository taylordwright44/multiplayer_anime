import * as THREE from 'three/webgpu';
import { uniform, vec2, vec3, vec4, float, instanceIndex, hash, mod, mrt, length, select } from 'three/tsl';

// Rain: thin streaks falling through a box that moves with the camera, laid out on the GPU (each drop's place from its
// index and the time: nothing written per frame). A drop keeps its place in the world as the camera moves (its
// position wraps round the box, not with it). How many fall: amount (env.rain); straight down (game.js passes no wind: drifting streaks that stay upright looked like sliding rain). Solid, pale and
// thin (see-through blends nothing in this renderer); marked as grass in the normal target (no outlines)
const DROPS = 7000, BOX = [ 30, 18, 30 ];

export function createRain( scene ) {

	const uAmount = uniform( 0 ), uTime = uniform( 0 ), uCam = uniform( new THREE.Vector3() ), uWind = uniform( new THREE.Vector2() );
	const uLight = uniform( 1 );
	const i = float( instanceIndex );
	const r = vec3( hash( i.mul( 1.17 ) ), hash( i.mul( 2.31 ).add( 7 ) ), hash( i.mul( 3.73 ).add( 13 ) ) );
	const speed = hash( i.mul( 5.1 ).add( 3 ) ).mul( 2.5 ).add( 8 ); // m/s
	const B = vec3( ...BOX );
	const fall = vec3( uWind.x, speed.negate(), uWind.y ).mul( uTime );
	const local = mod( r.mul( B ).add( fall ).sub( uCam ), B ); // (0 … B: the drop's place in the box, wrapping)
	const pos = uCam.add( local ).sub( B.mul( vec3( 0.5, 0.35, 0.5 ) ) );
	const shown = hash( i.mul( 7.7 ).add( 1 ) ).lessThan( uAmount );
	const mat = new THREE.SpriteNodeMaterial();
	mat.positionNode = pos;
	// (wider further off: a far drop still covers a pixel or so, and doesn't flicker in and out)
	const w = length( pos.sub( uCam ) ).mul( 0.0011 ).add( 0.005 );
	mat.scaleNode = select( shown, vec2( w, 0.38 ), vec2( 0 ) );
	mat.colorNode = vec3( 0.5, 0.55, 0.63 ).mul( uLight );
	mat.mrtNode = mrt( { normal: vec4( 0, 0, 1, 1 ) } );
	const sprite = new THREE.Sprite( mat );
	sprite.count = DROPS;
	sprite.frustumCulled = false;
	sprite.visible = false;
	scene.add( sprite );

	// amount: 0 … 1; wind: m/s sideways (x, z); light: how lit the drops look (the sky's light)
	const update = ( dt, amount, camera, wind, light ) => {

		sprite.visible = amount > 0.01;
		if ( ! sprite.visible ) return;
		uAmount.value = amount;
		uTime.value += dt;
		uCam.value.copy( camera.position );
		uWind.value.set( wind[ 0 ], wind[ 1 ] );
		uLight.value = light;

	};

	return { update, sprite };

}
