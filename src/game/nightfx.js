import * as THREE from 'three/webgpu';
import { Fn, uniform, vec3, vec4, float, uv, length, smoothstep, pow, mrt, instancedDynamicBufferAttribute, dot, clamp, normalize, mix, max } from 'three/tsl';

// Evening and night touches: fireflies over the grass at dusk, now and then a shooting star.

// ---------------------------------------------------------------- fireflies
// Glowing specks drifting and blinking over grassy ground near the camera, from just before sunset into the first hours
// of the night (game.js: by the hour). One instanced sprite, positions written each frame: a solid bright disc (see-
// through blends nothing in this renderer) swelling as it flashes and shrinking to nothing between; marked as grass in
// the normal target (no outlines round them)
const FLIES = 110, NEAR = 2, FAR = 20;

export function createFireflies( scene, world ) {

	const buf = new THREE.InstancedBufferAttribute( new Float32Array( FLIES * 4 ), 4 ); // xyz, glow
	buf.setUsage( THREE.DynamicDrawUsage );
	const inst = instancedDynamicBufferAttribute( buf );
	const mat = new THREE.SpriteNodeMaterial( { alphaTest: 0.5 } );
	mat.positionNode = inst.xyz;
	const d = length( uv().sub( 0.5 ) ).mul( 2 ), r = clamp( inst.w.sqrt().mul( 1.1 ), 0, 1 );
	mat.colorNode = vec3( 0.75, 1.3, 0.08 ).mul( smoothstep( r, 0, d ).mul( 2.5 ).add( 1.6 ) ).mul( inst.w.mul( 0.7 ).add( 0.5 ) );
	mat.opacityNode = d.lessThan( r ).select( 1, 0 );
	mat.scaleNode = float( 0.17 );
	mat.mrtNode = mrt( { normal: vec4( 0, 0, 1, 1 ) } );
	const sprite = new THREE.Sprite( mat );
	sprite.count = FLIES;
	sprite.frustumCulled = false;
	sprite.visible = false;
	scene.add( sprite );

	const flies = Array.from( { length: FLIES }, () => ( { p: new THREE.Vector3(), v: new THREE.Vector3(), h: 1, ph: 0, per: 3, life: 0, age: 0, on: false } ) );
	const grassy = ( x, z ) => world.bioAt( x, z, 2 ) > 0.45 && world.bioAt( x, z, 0 ) < 0.4;
	let t = 0;

	const spawn = ( f, cx, cz ) => {

		for ( let k = 0; k < 6; k ++ ) {

			const a = Math.random() * Math.PI * 2, r = NEAR + Math.sqrt( Math.random() ) * ( FAR - NEAR );
			const x = cx + Math.cos( a ) * r, z = cz + Math.sin( a ) * r;
			if ( ! grassy( x, z ) ) continue;
			f.h = 0.8 + Math.random() * 1.6; // (most above the tall grass)
			f.p.set( x, world.heightAt( x, z ) + f.h, z );
			f.v.set( Math.random() - 0.5, 0, Math.random() - 0.5 ).multiplyScalar( 0.6 );
			f.ph = Math.random() * 10; f.per = 2 + Math.random() * 3.5;
			f.life = 8 + Math.random() * 14; f.age = 0; f.on = true;
			return;

		}
		f.on = false; f.age = 0; f.life = 1 + Math.random(); // (no grass here: try again in a moment)

	};

	// amount: 0 … 1 (the hour); camera: where they gather
	const update = ( dt, amount, camera ) => {

		sprite.visible = amount > 0.01;
		if ( ! sprite.visible ) return;
		t += dt;
		const cx = camera.position.x, cz = camera.position.z, a = buf.array;
		for ( let i = 0; i < FLIES; i ++ ) {

			const f = flies[ i ];
			f.age += dt;
			const far = Math.hypot( f.p.x - cx, f.p.z - cz ) > FAR + 6;
			if ( f.age > f.life || far ) spawn( f, cx, cz );
			let glow = 0;
			if ( f.on && i < FLIES * amount ) {

				// wander: a drift that turns slowly, held near its height over the ground
				f.v.x += ( Math.random() - 0.5 ) * 1.6 * dt; f.v.z += ( Math.random() - 0.5 ) * 1.6 * dt;
				const gy = world.heightAt( f.p.x, f.p.z );
				f.v.y += ( ( gy + f.h + 0.25 * Math.sin( t * 0.7 + f.ph ) ) - f.p.y ) * 1.5 * dt + ( Math.random() - 0.5 ) * 0.6 * dt;
				f.v.multiplyScalar( Math.exp( - 0.6 * dt ) );
				const s = Math.hypot( f.v.x, f.v.z ); if ( s > 0.7 ) { f.v.x *= 0.7 / s; f.v.z *= 0.7 / s; }
				f.p.addScaledVector( f.v, dt );
				if ( f.p.y < gy + 0.15 ) { f.p.y = gy + 0.15; f.v.y = Math.abs( f.v.y ); }
				// the blink: a slow glow up, a bright flash, dark again; in and out over its life
				const b = Math.max( 0, Math.sin( ( t / f.per + f.ph ) * Math.PI * 2 ) );
				const life = THREE.MathUtils.smoothstep( f.age, 0, 1.5 ) * ( 1 - THREE.MathUtils.smoothstep( f.age, f.life - 1.5, f.life ) );
				glow = ( 0.3 + b ** 4 ) * life;

			}
			a[ i * 4 ] = f.p.x; a[ i * 4 + 1 ] = f.p.y; a[ i * 4 + 2 ] = f.p.z; a[ i * 4 + 3 ] = glow;

		}
		buf.needsUpdate = true;

	};

	return { update, sprite };

}

// how many fireflies by the hour: from half an hour before sunset (~18:45) to a couple of hours into the night
export const firefliesAt = ( hour ) => THREE.MathUtils.smoothstep( hour, 18.0, 18.9 ) * ( 1 - THREE.MathUtils.smoothstep( hour, 21.5, 22.6 ) );

// ---------------------------------------------------------------- shooting stars
// Now and then a streak across the night sky. Scheduled by the wall clock (UTC, the same on every machine to a
// fraction of a second): every SLOT seconds a hash of the slot says whether one falls, where and how fast, so everyone
// playing together sees the same one. Drawn in the sky shader (game.js grade: meteorNode), behind clouds and hills
const SLOT = 8, CHANCE = 0.3;
const hash = ( n ) => { const s = Math.sin( n * 127.1 + 311.7 ) * 43758.5453; return s - Math.floor( s ); };
const dirOf = ( az, el ) => new THREE.Vector3( Math.cos( az ) * Math.cos( el ), Math.sin( el ), Math.sin( az ) * Math.cos( el ) );

export function createMeteors() {

	const uA = uniform( new THREE.Vector3( 0, 1, 0 ) ), uB = uniform( new THREE.Vector3( 0, 1, 0 ) ), uT = uniform( - 1 );

	// one meteor's light in view direction dir: a bright head, a tail fading behind it
	const node = ( dir ) => Fn( () => {

		const t = clamp( uT, 0, 1 );
		const H = normalize( mix( uA, uB, t ) ), T = normalize( mix( uA, uB, max( t.sub( 0.3 ), 0 ) ) );
		const seg = H.sub( T ), s = clamp( dot( dir.sub( T ), seg ).div( max( dot( seg, seg ), 1e-8 ) ), 0, 1 );
		const d = length( dir.sub( T.add( seg.mul( s ) ) ) );
		const line = smoothstep( 0.0022, 0.0, d ).add( smoothstep( 0.007, 0.0, d ).mul( 0.25 ) );
		const fade = smoothstep( 0, 0.15, t ).mul( smoothstep( 1, 0.7, t ) ).mul( uT.greaterThanEqual( 0 ).select( 1, 0 ) );
		return vec3( 1.5, 1.6, 2.0 ).mul( 2.2 ).mul( line ).mul( pow( s, 1.6 ) ).mul( fade );

	} )();

	const update = ( on ) => {

		uT.value = - 1;
		if ( ! on ) return;
		const now = Date.now() / 1000, slot = Math.floor( now / SLOT );
		// (this slot's meteor, or the last one's still falling across into it)
		for ( const k of [ slot, slot - 1 ] ) {

			if ( hash( k ) > CHANCE ) continue;
			const r = ( i ) => hash( k * 7.31 + i * 1.97 );
			const dur = 0.55 + 0.6 * r( 1 ), start = k * SLOT + r( 2 ) * ( SLOT - 1 );
			const t = ( now - start ) / dur;
			if ( t < 0 || t > 1 ) continue;
			const az = r( 3 ) * Math.PI * 2, el = 0.45 + 0.6 * r( 4 ), side = r( 5 ) < 0.5 ? - 1 : 1;
			uA.value.copy( dirOf( az, el ) );
			uB.value.copy( dirOf( az + side * ( 0.25 + 0.3 * r( 6 ) ), el - 0.15 - 0.25 * r( 7 ) ) );
			uT.value = t;
			return;

		}

	};

	return { node, update, uniforms: { uA, uB, uT }, get falling() { return uT.value >= 0; } };

}
