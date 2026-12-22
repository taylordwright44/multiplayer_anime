// The feeling of speed: past a speed (flying fast, the rolling orb at full tilt, a long fall) the view widens, the
// edges of the frame blur toward its middle and darken a little, white speed lines stream out from the middle, and
// the camera trembles. All of it scaled by one amount, rush (0 → 1, eased), from how fast the camera's target moves.
// Screen-space only: no particles, no extra pass (the lines and the blur are in the display pass, game.js), the blur's
// taps skipped while there is no rush. Settings → Speed effects; URL speedfx=0.
//
//   const fx = createSpeedFx( { camera, baseFov, onFov } )
//   fx.update( dt, x, y, z, add )   each frame, with the player's position: measures the speed, eases rush, sets the
//                                fov (add: degrees wider at full rush — default FOV_ADD; more in the orb, game.js)
//   fx.shakeCamera( camera )     after the camera is placed
//   fx.sample( tex )             TSL: the scene's colour at screenUV, blurred toward the middle by rush
//   fx.lines()                   TSL: the speed lines' light, added after the grade
//   fx.enabled                   off: rush eases back to 0 (and the fov with it)
//   fx.force                     a rush to show whatever the speed (tests; null: from the speed)

import * as THREE from 'three/webgpu';
import { Fn, If, uniform, texture, screenUV, vec2, vec3, float, length, atan, fract, floor, smoothstep, hash } from 'three/tsl';

// rush from speed (m/s): none walking, running or riding the orb gently; all of it flying fast, the orb near its top
// speed (50), falling far. Fov: up to this many degrees wider
const SPEED = { from: 16, to: 48 }, FOV_ADD = 12, TAPS = 6;

export function createSpeedFx( { camera, baseFov = camera.fov, onFov = null, aspect = 16 / 9 } ) {

	const uRush = uniform( 0 ), uTime = uniform( 0 ), uAspect = uniform( aspect );
	let rush = 0, speed = 0, last = null, t = 0, fovSet = baseFov, fovAdd = FOV_ADD;
	const fx = { enabled: true, force: null, uRush, get rush() { return rush; }, get speed() { return speed; } };

	fx.update = ( dt, x, y, z, add = FOV_ADD ) => {

		if ( dt <= 0 ) return;
		t += dt;
		if ( last ) {

			const v = Math.hypot( x - last.x, y - last.y, z - last.z ) / dt;
			// (a jump of hundreds of m/s is a teleport, a respawn: not speed)
			if ( v < 400 ) speed += ( v - speed ) * ( 1 - Math.exp( - 6 * dt ) );

		} else last = new THREE.Vector3();
		last.set( x, y, z );
		const want = fx.force ?? ( fx.enabled ? THREE.MathUtils.smoothstep( speed, SPEED.from, SPEED.to ) : 0 );
		// (in quickly, out a little slower: the speed felt, then let go of)
		rush += ( want - rush ) * ( 1 - Math.exp( - ( want > rush ? 3 : 2 ) * dt ) );
		if ( rush < 1e-3 && want === 0 ) rush = 0;
		uRush.value = rush; uTime.value = t;
		fovAdd += ( add - fovAdd ) * ( 1 - Math.exp( - 3 * dt ) ); // (into the orb or out of it: eased, not a jump)
		const fov = baseFov + fovAdd * rush * ( 2 - rush ); // (eased: most of the widening early)
		if ( Math.abs( fov - camera.fov ) > 1e-3 ) { camera.fov = fov; camera.updateProjectionMatrix(); }
		// (whatever else follows the camera's frustum — the shadow cascades — only once it has moved a degree)
		if ( onFov && ( Math.abs( fov - fovSet ) > 1 || ( rush === 0 && fovSet !== baseFov ) ) ) { fovSet = fov; onFov(); }

	};

	// a tremble, small: a few hundredths of a degree at full rush, quick and uneven (sums of sines)
	fx.shakeCamera = ( cam ) => {

		if ( rush <= 0 ) return;
		const k = rush * rush;
		cam.rotation.x += ( Math.sin( t * 31 ) * 0.6 + Math.sin( t * 53 + 1 ) * 0.4 ) * k * 0.0035;
		cam.rotation.y += ( Math.sin( t * 37 + 2 ) * 0.6 + Math.sin( t * 59 ) * 0.4 ) * k * 0.0035;
		cam.rotation.z += Math.sin( t * 23 + 3 ) * k * 0.002;

	};

	// the scene's colour, the edges smeared toward the middle (a zoom blur), more the further out: TAPS taps, only
	// while rushing (a uniform branch: none when still)
	fx.sample = ( tex ) => Fn( () => {

		const col = texture( tex, screenUV ).rgb.toVar();
		If( uRush.greaterThan( 0.01 ), () => {

			const d = screenUV.sub( 0.5 ), r = length( d.mul( vec2( uAspect, 1 ) ) );
			const step = d.mul( smoothstep( 0.15, 0.75, r ).mul( uRush ).mul( 0.045 / TAPS ) );
			const sum = col.toVar();
			for ( let i = 1; i <= TAPS; i ++ ) sum.addAssign( texture( tex, screenUV.sub( step.mul( i ) ) ).level( 0 ).rgb );
			col.assign( sum.div( TAPS + 1 ) );
			// (and a little darker at the edges: the eye drawn to the middle)
			col.mulAssign( float( 1 ).sub( smoothstep( 0.35, 0.95, r ).mul( uRush ).mul( 0.3 ) ) );

		} );
		return col;

	} )();

	// speed lines: thin streaks along the rays from the middle, in 160 slots round it; a few lit at a time, each a dash
	// that runs outward and is gone, the middle of the view left clear
	fx.lines = () => Fn( () => {

		const out = vec3( 0 ).toVar();
		If( uRush.greaterThan( 0.01 ), () => {

			const d = screenUV.sub( 0.5 ).mul( vec2( uAspect, 1 ) ), r = length( d );
			const a = atan( d.y, d.x ).div( Math.PI * 2 ).add( 0.5 ).mul( 160 );
			const slot = floor( a ), across = fract( a ).sub( 0.5 ).abs();
			const seed = hash( slot ), speedOf = seed.mul( 0.8 ).add( 0.9 );
			// (each slot's dash: where along the ray it is now, starting again each pass, at its own phase and pace)
			const run = fract( uTime.mul( speedOf ).mul( 1.6 ).add( hash( slot.add( 17 ) ).mul( 9 ) ) );
			const head = run.mul( 1.1 ).add( 0.15 ), len = seed.mul( 0.18 ).add( 0.12 );
			const along = smoothstep( head.sub( len ), head, r ).mul( smoothstep( head.add( 0.01 ), head, r ) );
			// (only some slots lit: more of them the more rush; thin, and thinner toward the middle)
			const lit = smoothstep( float( 1 ).sub( uRush.mul( 0.55 ) ), float( 1.02 ).sub( uRush.mul( 0.55 ) ), hash( slot.add( floor( uTime.mul( speedOf ).mul( 1.6 ).add( hash( slot.add( 17 ) ).mul( 9 ) ) ).mul( 7.13 ) ) ) );
			const thin = smoothstep( r.mul( 0.25 ).add( 0.03 ), 0.0, across );
			const edge = smoothstep( 0.22, 0.6, r );
			out.assign( vec3( 1 ).mul( along.mul( lit ).mul( thin ).mul( edge ).mul( uRush ).mul( 0.35 ) ) );

		} );
		return out;

	} )();

	return fx;

}
