// The camp at the world's spawn: a tent, a campfire and a small climbing wall — beside the crates and balls (physics)
// and the punching bag (combat), so a new player sees what the game does before leaving it.
//
//   const camp = createCamp( world )   (before anything reads world.heightAt or world.colliders: game.js)
//   camp.update( dt, night )           the fire (flames, embers, smoke, its light)
//
// The climbing wall is ground, not a thing: world.heightAt is wrapped so the wall's shape (a frustum, its faces at 65°)
// is part of the terrain everywhere it's asked — walking (too steep: blocked), climbing (it takes hold, game.js),
// the physics' ground tiles (crates bounce off it), the creatures' paths. The mesh is drawn to the same shape. The
// tent and the fire's stones are round colliders (world.colliders: trunks and rocks).
//
// The fire, cel-style: flame cards facing the camera, teardrops in flat bands of colour — a pale core out to a red edge —
// unlit and without outlines, licking (noise scrolling up through their outline and bands), with embers rising, a
// few puffs of smoke, and a warm point light that flickers (stronger at night).

import * as THREE from 'three/webgpu';
import { vec3, vec4, sin, time, normalView, mrt, color, positionWorld, fract, step, mix, max, min, floor, uv, pow, abs, float, mx_noise_float } from 'three/tsl';
import { toon } from '../engine/world.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// a prop's static parts merged by material, one mesh each: every mesh costs CPU in every pass of every frame (the
// main view and the 4 shadow passes: measured 2026-12-21, the camp's ~70 small meshes — knobs, beams, rods, stones —
// were a good share of the shadow passes' cost). Meshes under root (nested groups too), kept where they are
const _rel = new THREE.Matrix4(), _inv = new THREE.Matrix4();
function mergeByMaterial( root ) {

	root.updateMatrixWorld( true );
	_inv.copy( root.matrixWorld ).invert();
	const byMat = new Map(), gone = [];
	root.traverse( ( o ) => {

		if ( ! o.isMesh || o === root || Array.isArray( o.material ) || o.isInstancedMesh || o.isSkinnedMesh ) return;
		let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
		for ( const k of Object.keys( g.attributes ) ) if ( k !== 'position' && k !== 'normal' && k !== 'uv' ) g.deleteAttribute( k );
		if ( ! g.attributes.normal ) g.computeVertexNormals();
		if ( ! g.attributes.uv ) g.setAttribute( 'uv', new THREE.Float32BufferAttribute( new Float32Array( g.attributes.position.count * 2 ), 2 ) );
		g.applyMatrix4( _rel.multiplyMatrices( _inv, o.matrixWorld ) );
		if ( ! byMat.has( o.material ) ) byMat.set( o.material, [] );
		byMat.get( o.material ).push( g );
		gone.push( o );

	} );
	for ( const o of gone ) o.removeFromParent();
	for ( const g of root.children.slice() ) if ( g.isGroup && g.children.length === 0 ) g.removeFromParent();
	for ( const [ mat, geos ] of byMat ) root.add( new THREE.Mesh( mergeGeometries( geos ), mat ) );

}

const WALL = { dx: 8.5, dz: - 3.5, hw: 2.6, hd: 2.3, H: 3, k: 2.14 }; // (from the spawn; half sizes; height; faces' slope: 65°)
const FIRE = { dx: - 5, dz: - 1.5 };
const TENT = { dx: - 9.2, dz: 0.8 };

export function createCamp( world ) {

	const { scene, spawn } = world;
	const terrain = world.heightAt;

	// ---------------------------------------------------------------- the climbing wall (as ground)
	const wx = spawn.x + WALL.dx, wz = spawn.z + WALL.dz, base = terrain( wx, wz );
	const SINK = 0.6, out = SINK / WALL.k; // (its foot: under the ground a little, wherever the ground slopes)
	const wallAt = ( x, z ) => {

		const u = Math.abs( x - wx ), v = Math.abs( z - wz );
		if ( u > WALL.hw + out || v > WALL.hd + out ) return - Infinity;
		return base + Math.min( WALL.H, Math.min( WALL.hw - u, WALL.hd - v ) * WALL.k );

	};
	const heightAt = ( x, z ) => Math.max( terrain( x, z ), wallAt( x, z ) );
	world.heightAt = world.height = heightAt;

	const wood = ( col ) => {

		// (planks: a dark seam every 30 cm up, and now and then across)
		const m = toon( { col, rimStrength: 0.25 } );
		const seam = max( step( 0.9, fract( positionWorld.y.mul( 3.3 ) ) ), step( 0.96, fract( positionWorld.x.add( positionWorld.z ).mul( 0.7 ).add( floor( positionWorld.y.mul( 3.3 ) ).mul( 0.37 ) ) ) ) );
		m.colorNode = mix( color( col ), color( col ).mul( 0.62 ), seam );
		return m;

	};
	{

		const g = new THREE.Group();
		g.position.set( wx, base, wz );
		const tw = WALL.hw - WALL.H / WALL.k, td = WALL.hd - WALL.H / WALL.k, bw = WALL.hw + out, bd = WALL.hd + out, y0 = - SINK, y1 = WALL.H;
		// four faces and the top, flat-shaded
		const B = [ [ - bw, y0, bd ], [ bw, y0, bd ], [ bw, y0, - bd ], [ - bw, y0, - bd ] ], T = [ [ - tw, y1, td ], [ tw, y1, td ], [ tw, y1, - td ], [ - tw, y1, - td ] ];
		const pos = [];
		const quad = ( a, b, c, d ) => pos.push( ...a, ...b, ...c, ...a, ...c, ...d );
		for ( let i = 0; i < 4; i ++ ) quad( B[ i ], B[ ( i + 1 ) % 4 ], T[ ( i + 1 ) % 4 ], T[ i ] );
		const top = [];
		top.push( ...T[ 0 ], ...T[ 1 ], ...T[ 2 ], ...T[ 0 ], ...T[ 2 ], ...T[ 3 ] );
		const faces = new THREE.BufferGeometry();
		faces.setAttribute( 'position', new THREE.Float32BufferAttribute( pos, 3 ) );
		faces.computeVertexNormals();
		const topG = new THREE.BufferGeometry();
		topG.setAttribute( 'position', new THREE.Float32BufferAttribute( top, 3 ) );
		topG.computeVertexNormals();
		const sides = new THREE.Mesh( faces, wood( 0xc08a52 ) ), lid = new THREE.Mesh( topG, wood( 0x9a6a3c ) );
		// (the corners: beams up the slanted edges, and round the top)
		const beamMat = toon( { col: 0x5a3b22, rimStrength: 0.2 } ), beams = [];
		const beam = ( a, b, r = 0.09 ) => {

			const A = new THREE.Vector3( ...a ), Bv = new THREE.Vector3( ...b ), L = A.distanceTo( Bv );
			const m = new THREE.Mesh( new THREE.BoxGeometry( r * 2, L + r, r * 2 ), beamMat );
			m.position.copy( A ).add( Bv ).multiplyScalar( 0.5 );
			m.quaternion.setFromUnitVectors( new THREE.Vector3( 0, 1, 0 ), Bv.clone().sub( A ).normalize() );
			beams.push( m );

		};
		for ( let i = 0; i < 4; i ++ ) { beam( B[ i ], T[ i ] ); beam( T[ i ], T[ ( i + 1 ) % 4 ], 0.07 ); }
		// holds: bright knobs on the faces (most on the front, toward the spawn), pressed into the planks
		const holdGeo = new THREE.IcosahedronGeometry( 1, 0 ), holdMats = [ 0xe8402e, 0xf2c230, 0x2f7fe0, 0x3fb24a, 0x9a4fd0 ].map( ( col ) => toon( { col, rimStrength: 0.4 } ) );
		let r = 12345;
		const rnd = () => ( ( r = ( r * 16807 ) % 2147483647 ) / 2147483647 );
		const holds = [];
		for ( let f = 0; f < 4; f ++ ) {

			const n = f === 0 ? 16 : 7, a = B[ f ], b = B[ ( f + 1 ) % 4 ], c = T[ ( f + 1 ) % 4 ], d = T[ f ];
			const nrm = new THREE.Vector3( ...b ).sub( new THREE.Vector3( ...a ) ).cross( new THREE.Vector3( ...d ).sub( new THREE.Vector3( ...a ) ) ).normalize();
			for ( let i = 0; i < n; i ++ ) {

				const t = 0.24 + 0.7 * ( i + rnd() * 0.8 ) / n, s = 0.12 + 0.76 * rnd(); // (up the face; across it)
				const lo = new THREE.Vector3( ...a ).lerp( new THREE.Vector3( ...b ), s ), hi = new THREE.Vector3( ...d ).lerp( new THREE.Vector3( ...c ), s );
				const p = lo.lerp( hi, t );
				const m = new THREE.Mesh( holdGeo, holdMats[ Math.floor( rnd() * holdMats.length ) ] );
				const sz = 0.08 + 0.06 * rnd();
				m.scale.set( sz * 1.3, sz, sz * 0.6 );
				m.position.copy( p ).addScaledVector( nrm, 0.02 );
				m.lookAt( m.position.clone().add( nrm ) );
				m.rotateZ( rnd() * Math.PI );
				holds.push( m );

			}

		}
		g.add( sides, lid, ...beams, ...holds );
		mergeByMaterial( g );
		g.traverse( ( o ) => { if ( o.isMesh ) o.castShadow = o.receiveShadow = true; } );
		scene.add( g );

	}

	// ---------------------------------------------------------------- the tent
	{

		const tx = spawn.x + TENT.dx, tz = spawn.z + TENT.dz, fx = spawn.x + FIRE.dx, fz = spawn.z + FIRE.dz;
		const g = new THREE.Group();
		g.position.set( tx, heightAt( tx, tz ) - 0.05, tz );
		g.rotation.y = Math.atan2( fx - tx, fz - tz ); // (its door toward the fire: local +z)
		const W = 1.35, Ht = 1.7, L = 2.8, slant = Math.hypot( W, Ht ), ang = Math.atan2( Ht, W );
		const canvas = toon( { col: 0xd9c393, rimStrength: 0.3 } ), canvasDark = toon( { col: 0x8d7a52, rimStrength: 0.15 } ), inside = toon( { col: 0x3b3124, rimStrength: 0 } );
		for ( const sx of [ - 1, 1 ] ) {

			const p = new THREE.Mesh( new THREE.BoxGeometry( slant + 0.08, 0.05, L ), canvas );
			p.position.set( sx * W / 2, Ht / 2, 0 );
			p.rotation.z = - sx * ang;
			g.add( p );

		}
		const tri = ( pts, mat ) => {

			const geo = new THREE.BufferGeometry();
			geo.setAttribute( 'position', new THREE.Float32BufferAttribute( pts.flat(), 3 ) );
			geo.computeVertexNormals();
			const m = new THREE.Mesh( geo, mat );
			mat.side = THREE.DoubleSide;
			return m;

		};
		// the back, closed; the inside dark (seen through the door)
		g.add( tri( [ [ - W, 0, - L / 2 ], [ W, 0, - L / 2 ], [ 0, Ht, - L / 2 ] ], canvasDark ) );
		g.add( tri( [ [ - W + 0.1, 0.02, - L / 2 + 0.05 ], [ W - 0.1, 0.02, - L / 2 + 0.05 ], [ 0, Ht - 0.1, - L / 2 + 0.05 ] ], inside ) );
		const floor = new THREE.Mesh( new THREE.BoxGeometry( W * 2 - 0.2, 0.04, L - 0.1 ), inside );
		floor.position.y = 0.04;
		g.add( floor );
		// the door's flaps, tied back to either side
		for ( const sx of [ - 1, 1 ] ) g.add( tri( [ [ 0, Ht, L / 2 ], [ sx * W, 0, L / 2 ], [ sx * ( W + 0.25 ), 0, L / 2 - 0.55 ] ], canvasDark.clone() ) );
		// poles, the ridge, guy ropes to pegs
		const poleMat = toon( { col: 0x6b4a2c, rimStrength: 0.2 } ), ropeMat = toon( { col: 0xb8a98a, rimStrength: 0.1 } );
		const rod = ( a, b, r, mat ) => {

			const A = new THREE.Vector3( ...a ), Bv = new THREE.Vector3( ...b );
			const m = new THREE.Mesh( new THREE.CylinderGeometry( r, r, A.distanceTo( Bv ), 6 ), mat );
			m.position.copy( A ).add( Bv ).multiplyScalar( 0.5 );
			m.quaternion.setFromUnitVectors( new THREE.Vector3( 0, 1, 0 ), Bv.clone().sub( A ).normalize() );
			g.add( m );

		};
		for ( const z of [ - 1, 1 ] ) { rod( [ 0, 0, z * ( L / 2 + 0.05 ) ], [ 0, Ht + 0.15, z * ( L / 2 + 0.05 ) ], 0.035, poleMat ); rod( [ 0, Ht + 0.1, z * ( L / 2 + 0.05 ) ], [ 0, 0, z * ( L / 2 + 1.1 ) ], 0.012, ropeMat ); rod( [ 0, - 0.1, z * ( L / 2 + 1.1 ) ], [ 0, 0.15, z * ( L / 2 + 1.1 ) ], 0.03, poleMat ); }
		rod( [ 0, Ht + 0.02, - L / 2 - 0.05 ], [ 0, Ht + 0.02, L / 2 + 0.05 ], 0.03, poleMat );
		// a bedroll inside
		const roll = new THREE.Mesh( new THREE.CylinderGeometry( 0.17, 0.17, 0.8, 14 ), toon( { col: 0xa8443a, rimStrength: 0.3 } ) );
		roll.rotation.z = Math.PI / 2; roll.position.set( 0.35, 0.2, - 0.6 );
		g.add( roll );
		mergeByMaterial( g );
		g.traverse( ( o ) => { if ( o.isMesh ) o.castShadow = o.receiveShadow = true; } );
		scene.add( g );
		// (solid: three round colliders along it)
		const c = Math.cos( g.rotation.y ), s = Math.sin( g.rotation.y );
		for ( const lz of [ - 0.9, 0, 0.9 ] ) world.colliders.push( [ tx + s * lz, tz + c * lz, 1.0 ] );

	}

	// ---------------------------------------------------------------- the campfire
	const fx = spawn.x + FIRE.dx, fz = spawn.z + FIRE.dz, fy = heightAt( fx, fz );
	const fire = new THREE.Group();
	fire.position.set( fx, fy, fz );
	scene.add( fire );
	world.colliders.push( [ fx, fz, 0.75 ] );
	{

		// the ring of stones
		const stoneGeo = new THREE.IcosahedronGeometry( 1, 1 ), stoneMat = toon( { col: 0x8a8780, rimStrength: 0.25 } );
		for ( let i = 0; i < 9; i ++ ) {

			const a = i / 9 * Math.PI * 2, m = new THREE.Mesh( stoneGeo, stoneMat );
			m.position.set( Math.sin( a ) * 0.62, 0.06, Math.cos( a ) * 0.62 );
			m.scale.set( 0.17 + 0.04 * ( i % 3 ), 0.12 + 0.03 * ( i % 2 ), 0.15 );
			m.rotation.set( i, i * 2.3, 0 );
			fire.add( m );

		}
		// logs in a teepee, charred at the tips; a bed of embers
		const logMat = toon( { col: 0x6e4a2c, rimStrength: 0.2 } ), charMat = toon( { col: 0x231a14, rimStrength: 0.1 } );
		for ( let i = 0; i < 5; i ++ ) {

			const a = i / 5 * Math.PI * 2 + 0.3, lg = new THREE.Group();
			const log = new THREE.Mesh( new THREE.CylinderGeometry( 0.055, 0.07, 0.8, 7 ), logMat ), tip = new THREE.Mesh( new THREE.CylinderGeometry( 0.045, 0.056, 0.18, 7 ), charMat );
			tip.position.y = 0.45;
			lg.add( log, tip );
			lg.position.set( Math.sin( a ) * 0.2, 0.3, Math.cos( a ) * 0.2 );
			lg.rotation.set( Math.cos( a ) * - 0.6, 0, Math.sin( a ) * 0.6 );
			fire.add( lg );

		}
		const bed = new THREE.Mesh( new THREE.CylinderGeometry( 0.42, 0.48, 0.06, 16 ), toon( { col: 0x2a1e18, rimStrength: 0 } ) );
		bed.position.y = 0.02;
		fire.add( bed );
		mergeByMaterial( fire ); // (the stones, logs and bed: the flames, embers and smoke come after, apart)
		fire.traverse( ( o ) => { if ( o.isMesh ) o.castShadow = o.receiveShadow = true; } );

	}
	// the flames: cards turned to the camera (about the vertical), each a teardrop drawn in flat bands — a pale core,
	// yellow, orange, a red edge — its outline and bands licked about by noise scrolling up; cut out (alpha test),
	// unlit, no outline. A big one and two smaller ones beside it, each on its own phase
	const noLine = mrt( { normal: vec4( normalView, 1 ) } );
	const flameGeo = new THREE.PlaneGeometry( 1, 1 ).translate( 0, 0.5, 0 );
	const flame = ( phase ) => {

		const m = new THREE.MeshBasicNodeMaterial();
		const u = uv(), y = u.y, t = time.add( phase );
		const n = mx_noise_float( vec3( u.x.mul( 3.2 ), y.mul( 2.6 ).sub( t.mul( 2.4 ) ), t.mul( 0.35 ) ) ); // (−1 … 1)
		const prof = pow( max( sin( min( y.mul( 1.12 ), 1 ).mul( Math.PI ) ), 0 ), 0.65 ).mul( pow( max( float( 1 ).sub( y ), 0 ), 0.55 ) ); // (the teardrop's half-width)
		const sway = sin( t.mul( 3.1 ).add( y.mul( 4 ) ) ).mul( 0.14 ).mul( y );
		const d = abs( u.x.sub( 0.5 ).mul( 2 ).add( sway ).add( n.mul( 0.22 ).mul( y ) ) ).div( max( prof, 0.001 ) );
		const v = float( 1 ).sub( d ).sub( y.mul( 0.32 ) ).add( n.mul( 0.1 ) );
		const band = ( k, a, b ) => mix( a, b, step( k, v ) );
		m.colorNode = band( 0.62, band( 0.4, band( 0.18, color( 0xff3d1a ), color( 0xff8a1e ) ), color( 0xffc53a ) ), color( 0xfff0b0 ) ).mul( 1.3 );
		m.opacityNode = step( 0.0, v );
		m.alphaTest = 0.5;
		m.side = THREE.DoubleSide;
		m.mrtNode = noLine;
		return m;

	};
	const flames = [ [ 0, 0, 0, 0.95, 1.55 ], [ 2.7, - 0.2, 0.06, 0.55, 0.95 ], [ 5.1, 0.22, 0.04, 0.5, 0.8 ] ].map( ( [ ph, side, fwd, w, h ] ) => {

		const m = new THREE.Mesh( flameGeo, flame( ph ) );
		m.scale.set( w, h, 1 );
		fire.add( m );
		return { m, side, fwd, h };

	} );
	// embers rising, smoke puffs drifting up (pooled; solid, tiny)
	const emberGeo = new THREE.TetrahedronGeometry( 0.025 ), emberMat = new THREE.MeshBasicNodeMaterial( { color: 0xffb040 } );
	emberMat.colorNode = color( 0xffb040 ).mul( 1.6 ); emberMat.mrtNode = noLine;
	const embers = Array.from( { length: 14 }, () => { const m = new THREE.Mesh( emberGeo, emberMat ); fire.add( m ); return { m, life: 0, v: new THREE.Vector3() }; } );
	const smokeGeo = new THREE.IcosahedronGeometry( 1, 1 ), smokeMat = toon( { col: 0xdcd8d0, rimStrength: 0.4 } );
	const puffs = Array.from( { length: 4 }, ( _, i ) => { const m = new THREE.Mesh( smokeGeo, smokeMat ); m.scale.setScalar( 1e-4 ); fire.add( m ); return { m, life: - i * 0.7, max: 2.8, s: 0.6 + 0.4 * ( i % 2 ), side: i % 2 ? 1 : - 1 }; } );
	// its light: warm, flickering, reaching ~10 m (no shadows)
	const light = new THREE.PointLight( 0xff9a40, 4, 11, 1.6 );
	light.position.set( 0, 0.9, 0 );
	fire.add( light );

	let T = 0;
	const update = ( dt, night = false, camera = null ) => {

		dt = Math.min( dt, 0.05 );
		T += dt;
		const flick = 0.82 + 0.1 * Math.sin( T * 11.3 ) + 0.06 * Math.sin( T * 23.1 + 1 ) + 0.05 * Math.sin( T * 5.7 );
		light.intensity = ( night ? 9 : 2.5 ) * flick;
		// (the cards toward the camera; the small ones beside the big one as seen, a little in front)
		if ( camera ) {

			const yaw = Math.atan2( camera.position.x - fx, camera.position.z - fz ), sx = Math.cos( yaw ), sz = - Math.sin( yaw );
			for ( const f of flames ) {

				f.m.rotation.y = yaw;
				f.m.position.set( sx * f.side + Math.sin( yaw ) * f.fwd, 0.05, sz * f.side + Math.cos( yaw ) * f.fwd );

			}

		}
		for ( const e of embers ) {

			if ( ( e.life -= dt ) <= 0 ) {

				e.life = 0.8 + Math.random() * 1.2;
				e.m.position.set( ( Math.random() - 0.5 ) * 0.4, 0.3 + Math.random() * 0.3, ( Math.random() - 0.5 ) * 0.4 );
				e.v.set( ( Math.random() - 0.5 ) * 0.4, 1 + Math.random() * 1.2, ( Math.random() - 0.5 ) * 0.4 );

			}
			e.v.x += Math.sin( T * 3 + e.life * 7 ) * 0.6 * dt;
			e.m.position.addScaledVector( e.v, dt );
			e.m.rotation.x += dt * 5; e.m.rotation.y += dt * 4;
			e.m.scale.setScalar( Math.min( 1, e.life * 2 ) );

		}
		for ( const p of puffs ) {

			p.life += dt;
			if ( p.life < 0 ) continue;
			if ( p.life > p.max ) p.life = 0;
			const f = p.life / p.max;
			// (small, pale, drifting off sideways as they rise, and gone well before they'd stack into a column)
			p.m.position.set( f * 1.1 * p.side + Math.sin( f * 6 ) * 0.1, 1.25 + f * 1.9, f * 0.5 + Math.cos( f * 5 ) * 0.1 );
			p.m.scale.setScalar( p.s * 0.16 * Math.sin( Math.PI * f ) );

		}

	};

	// (no grass through the fire, the tent or the wall)
	world.clearGrass?.( 0, fx, fz, 1.9 );
	world.clearGrass?.( 1, spawn.x + TENT.dx, spawn.z + TENT.dz, 2.3 );
	world.clearGrass?.( 2, wx, wz, 3.7 );

	return { update, wall: { x: wx, z: wz }, fire: { x: fx, z: fz } };

}
