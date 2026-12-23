// The title screen's background: a small piece of the game, made by hand — a clearing at the end of the day, with the
// game's own looks: its toon shading, ink outlines and grade (celpost.js), its grass blades, flowers, trees, bushes and
// pines (world.js, pack.js), its campfire and tent (camp.js), fireflies (nightfx.js), a low sun with its shafts
// through the trees (godrays.js). The player's character (her look as kept in the browser) sits by the fire; opening
// the character editor (Character, on the title) she stands and turns to the camera, which comes in on her; done,
// she turns back and sits down again.
//
//   const stage = createTitleStage( { onReady, onEditClosed, onFail } )   (onFail: no scene — no device, or it broke)
//   stage.edit( true | false )                                     the character editor open / closed
//   await stage.handoff()                                          → the GPU device (or null): the game goes on with it
//
// Kept small, so a title screen doesn't heat a GPU up: a patch of ground ~50 m across (the grass on the near part of
// it), a few dozen trees, the scene drawn at most ~900 px tall, a 2048 shadow map over the clearing, no AO.

import * as THREE from 'three/webgpu';
import { Fn, mrt, output, vec2, vec3, vec4, float, uniform, texture, screenUV, normalView, normalGeometry, positionGeometry, positionLocal, positionWorld, mix, max, min, dot, pow, exp, smoothstep, normalize, color, select, distance, cameraViewMatrix, uv, length, dFdx, dFdy, log2, lights } from 'three/tsl';
import { createDevice } from '../engine/lib/device.js';
import { GodRays } from '../engine/lib/godrays.js';
import { toon, sunDirUniform, sunColorUniform, windPhase, windTime, cloudsOn, cloudShadows, cloudCover, fieldColor, bladePatch, grassSway, SWAY, cardMaterial, paintedMaterial, loadTextures, clearTerrainShadow, terrainShadowNode, cardShadow } from '../engine/world.js';
import { loadPack, needleMask, pineTree } from '../engine/pack.js';
import { mulberry32 } from '../engine/lib/noise.js';
import { obstacleIndex } from '../engine/scatter.js';
import { outlineEdge, ink, finalGrade, cloudLayer } from '../engine/celpost.js';
import { createCamp } from '../game/camp.js';
import { sunAt } from '../game/game.js';
import { createFireflies } from '../game/nightfx.js';
import { loadCharacter, SIT } from '../engine/character.js';
import { createHeroLight, HERO_LAYER, HERO_SHADOW_LAYER } from '../engine/herolight.js';
import { createAppearance } from '../engine/appearance.js';
import { createCreator, loadLook, BASES } from '../engine/creator.js';
import { BASE, DECODERS } from '../engine/paths.js';
void DECODERS;

const SIT_DOWN = ( SIT.to - SIT.from ) / SIT.down, STAND_UP = ( SIT.to - SIT.from ) / SIT.up;
// the fire at the origin; she sits this far from it, toward the camera's left; the tent behind on the left
const SEAT = { x: - 1.45, z: 1.25 };
// the camera: the view of the clearing (her and the fire to the right of the menu, the low sun beyond the trees), and
// the one on her (editing: she on the left, the editor's panel on the right)
const VIEW = { pos: new THREE.Vector3( 2.4, 1.2, 6.6 ), at: new THREE.Vector3( - 1.3, 1.75, - 3 ), fov: 46 };
const CLOSE = { pos: new THREE.Vector3( - 0.3, 1.3, 4.1 ), at: new THREE.Vector3( - 0.95, 0.95, 1.25 ), fov: 36 };
// the sun: as the game has it at 16:55 (its colour, strength, how golden — game.js sunAt), but placed beyond the
// clearing, right of the fire as seen, low over the trees
const LIGHT = sunAt( 16.9 );
const SUN_DIR = new THREE.Vector3( 0.2, 0, - 1 ).normalize().multiplyScalar( Math.sqrt( 1 - LIGHT.dir.y ** 2 ) ).setY( LIGHT.dir.y );
const MAX_H = 900; // px: the scene drawn at most this tall (then scaled to the screen)

// the ground: flat in the clearing, rising gently to wooded slopes behind and a ridge far off
const heightAt = ( x, z ) => {

	const r = Math.hypot( x, z - 1 );
	const roll = 0.35 * Math.sin( x * 0.21 + 1.3 ) * Math.sin( z * 0.17 ) + 0.25 * Math.sin( x * 0.07 - z * 0.05 );
	const rise = Math.max( 0, - z - 9 ) * 0.16 + Math.max( 0, Math.abs( x ) - 16 ) * 0.12;
	const ridge = Math.max( 0, - z - 60 ) * 0.45;
	return THREE.MathUtils.smoothstep( r, 7, 14 ) * ( roll + rise ) + ridge;

};
// what grass and flowers keep out of: the fire, the tent, her seat (x, z, radius)
const CLEAR = [ [ 0, 0, 1.9 ], [ - 4.2, 2.3, 2.4 ], [ SEAT.x, SEAT.z, 1.6 ] ];

export function createTitleStage( { onReady = () => {}, onEditClosed = () => {}, onFail = () => {} } = {} ) {

	let closed = false, renderer = null, device = null, hero = null, creator = null, frame = 0;
	const devicePromise = navigator.gpu ? createDevice().then( ( d ) => ( device = d.device ) ).catch( ( e ) => { console.warn( 'title: no GPU device', e ); return null; } ) : Promise.resolve( null );
	const scene = new THREE.Scene();
	const camera = new THREE.PerspectiveCamera( VIEW.fov, innerWidth / innerHeight, 0.1, 400 );
	camera.position.copy( VIEW.pos );
	camera.layers.enable( HERO_LAYER );
	const look = VIEW.at.clone();
	let camp = null, fireflies = null, heroLight = null, herLights = null, sun = null, hemi = null;
	const timing = {};
	const t0 = performance.now(), mark = ( k ) => { timing[ k ] = Math.round( performance.now() - t0 ); };

	// ---- her: seated (sit 2) by the fire, facing it; editing: up (3, then 0) and turned to the camera; done: turned
	// back, down (1, then 2)
	const fireYaw = Math.atan2( - SEAT.x, - SEAT.z );
	const me = { x: SEAT.x, y: 0, z: SEAT.z, vy: 0, onGround: true, swim: false, fly: false,
		act: { crouch: false, roll: 0, rollT: 0.62, punch: - 1, punchT: 0.36, side: 1, block: false, stun: 0, weapon: null, combo: 0, strike: - 1, hit: - 1, plunge: - 1, slam: 0, climb: 0, climbPitch: 0, climbT: 0, down: 0, downT: 0, sit: 2, sitT: 0 } };
	let editing = false, turnT = 0;
	const step = ( dt ) => {

		const a = me.act;
		a.sitT += dt;
		if ( editing ) {

			if ( a.sit === 2 || a.sit === 1 ) { a.sit = 3; a.sitT = 0; }
			else if ( a.sit === 3 && a.sitT >= STAND_UP ) { a.sit = 0; a.sitT = 0; }

		} else if ( a.sit === 0 ) {

			// (turned back to the fire first, then down)
			turnT += dt;
			const y = hero?.yaw ?? fireYaw, d = Math.abs( Math.atan2( Math.sin( fireYaw - y ), Math.cos( fireYaw - y ) ) );
			if ( d < 0.12 || turnT > 1.2 ) { a.sit = 1; a.sitT = 0; }

		} else if ( a.sit === 3 && a.sitT >= STAND_UP ) { a.sit = 1; a.sitT = 0; } // (done before she was up: down again)
		else if ( a.sit === 1 && a.sitT >= SIT_DOWN ) { a.sit = 2; a.sitT = 0; }

	};
	const face = () => ( editing && me.act.sit === 0 ? Math.atan2( camera.position.x - me.x, camera.position.z - me.z ) : fireYaw );

	const baseModel = ( name ) => {

		const b = BASES[ name ] ?? BASES.girl;
		return [ BASE + 'models/' + b.file + '.vrm', { hair: b.hair ? BASE + 'models/' + b.hair + '.vrm' : null, chest: b.chest ?? true, moves: BASE + 'anims/' + ( b.moves ?? 'female' ) + '.json' } ];

	};
	const setCharacter = async ( name ) => {

		const [ url, opts ] = baseModel( name );
		const next = await loadCharacter( url, renderer, { light: sun, toon: true, lightsNode: herLights, ...opts } ).catch( ( e ) => { console.warn( 'title: character', e ); return null; } );
		if ( ! next ) return;
		if ( closed ) { next.dispose?.(); return; }
		const yaw = hero ? hero.yaw : fireYaw;
		if ( hero ) { scene.remove( hero.object ); hero.dispose?.(); }
		hero = next;
		hero.setYaw( yaw );
		scene.add( hero.object );
		const appearance = createAppearance( hero );
		appearance.apply( loadLook() );
		if ( creator ) creator.setAppearance( appearance );
		else creator = createCreator( { appearance, onBase: ( b ) => setCharacter( b ), onClose: () => { stage.edit( false ); onEditClosed(); } } );

	};

	// ---- the place
	const build = async () => {

		// light: the low sun (its colour and strength as the game has them at golden hour), the sky's fill, warmed
		sun = new THREE.DirectionalLight( LIGHT.col, LIGHT.strength );
		sun.castShadow = true;
		sun.shadow.mapSize.set( 2048, 2048 );
		Object.assign( sun.shadow.camera, { left: - 22, right: 22, top: 22, bottom: - 22, near: 1, far: 160 } );
		sun.shadow.bias = - 0.0006;
		sun.shadow.normalBias = 0.06;
		sun.position.copy( SUN_DIR ).multiplyScalar( 80 ).add( new THREE.Vector3( - 2, 0, - 4 ) );
		sun.target.position.set( - 2, 0, - 4 );
		sun.shadow.camera.layers.enable( 1 ); // (layer 1: shadow casters only — the trees' stand-ins)
		sun.shadow.camera.layers.enable( HERO_LAYER ); sun.shadow.camera.layers.enable( HERO_SHADOW_LAYER );
		scene.add( sun, sun.target );
		// (the sky's fill as the game warms it at golden hour: game.js applySun)
		hemi = new THREE.HemisphereLight( new THREE.Color( 0xa8cff5 ).lerp( new THREE.Color( 0xffc89a ), LIGHT.golden * 0.6 ), new THREE.Color( 0x58704a ).lerp( new THREE.Color( 0x8a6a40 ), LIGHT.golden * 0.5 ), 1.35 );
		scene.add( hemi );
		sunDirUniform.value.copy( SUN_DIR );
		sunColorUniform.value.copy( LIGHT.col ).multiplyScalar( Math.min( 1, LIGHT.strength / 1.2 ) );
		// a few fair-weather clouds drifting over (the game's, celpost.js cloudLayer) — their shade kept off the clearing
		cloudsOn.value = 1; cloudShadows.value = 0; cloudCover.value = 0.56;

		// the ground: the meadow's mottled paint (the grass takes its colour from the same field)
		const MEADOW = color( 0x557f34 );
		const gGeo = new THREE.PlaneGeometry( 260, 260, 130, 130 ).rotateX( - Math.PI / 2 );
		const gp = gGeo.attributes.position;
		for ( let i = 0; i < gp.count; i ++ ) gp.setY( i, heightAt( gp.getX( i ), gp.getZ( i ) ) );
		gGeo.computeVertexNormals();
		const ground = new THREE.Mesh( gGeo, toon( { colorNode: fieldColor( MEADOW ), rimStrength: 0.1 } ) );
		ground.receiveShadow = true;
		scene.add( ground );

		// the game's textures and models (the pack: trees, bushes, flowers, the lantern)
		const [ tex, pack ] = await Promise.all( [ loadTextures( renderer ), loadPack( BASE ) ] );
		mark( 'assets' );
		if ( closed ) return;

		// grass: the game's blades (world.js), in 2 m patches over the near ground, coloured by the field under their
		// roots, swaying; none in the clearings
		const PATCH = 2, BLADES = 260;
		const fy = positionGeometry.y.clamp( 0, 1 ), bend = fy.mul( fy );
		const rootG = normalGeometry.xz, wp = positionLocal;
		const rootW = wp.xz.sub( positionGeometry.xz.sub( rootG ) );
		const root = positionWorld.xz.sub( SWAY.mul( grassSway( positionWorld.xz ) ).mul( bend ) );
		const field = fieldColor( MEADOW, root );
		const gm = toon( { colorNode: mix( field.mul( 0.62 ), field.mul( 1.18 ), pow( fy, 1.3 ) ), rimStrength: 0.15 } );
		gm.normalNode = cameraViewMatrix.mul( vec4( 0, 1, 0, 0 ) ).xyz;
		const k = CLEAR.reduce( ( a, [ x, z, r ] ) => a.mul( smoothstep( r * 0.6, r + 0.001, distance( rootW, vec2( x, z ) ) ) ), float( 1 ) );
		const d = SWAY.mul( grassSway( wp.xz ) ).mul( bend );
		const xz = rootW.add( positionGeometry.xz.sub( rootG ).mul( k ) ).add( d.mul( k ) );
		gm.positionNode = vec3( xz.x, wp.y.sub( positionGeometry.y.mul( float( 1 ).sub( k ) ) ).sub( dot( d, d ).mul( 0.4 ).mul( k ) ), xz.y );
		gm.mrtNode = mrt( { normal: vec4( normalView, 1 ) } ); // (no outlines)
		const patches = [];
		for ( let z = - 30; z < 12; z += PATCH ) for ( let x = - 26; x < 22; x += PATCH ) {

			const cx = x + PATCH / 2, cz = z + PATCH / 2;
			// (thinner off to the sides and far back, where the camera hardly sees it)
			if ( Math.abs( cx - 0.5 ) > 14 + ( - cz ) * 0.4 ) continue;
			if ( CLEAR.some( ( [ ax, az, r ] ) => Math.hypot( cx - ax, cz - az ) < r * 0.6 - 1.2 ) ) continue;
			patches.push( [ cx, cz ] );

		}
		const blades = new THREE.InstancedMesh( bladePatch( mulberry32( 5 ), PATCH, BLADES ), gm, patches.length );
		const m4 = new THREE.Matrix4();
		patches.forEach( ( [ x, z ], i ) => {

			const dx = heightAt( x + 0.5, z ) - heightAt( x - 0.5, z ), dz = heightAt( x, z + 0.5 ) - heightAt( x, z - 0.5 );
			m4.set( 1, 0, 0, x, dx, 0.85, dz, heightAt( x, z ) - 0.03, 0, 0, 1, z, 0, 0, 0, 1 );
			blades.setMatrixAt( i, m4 );

		} );
		blades.frustumCulled = false;
		blades.receiveShadow = true;
		scene.add( blades );

		// flowers: the pack's painted kinds, little clumps over the meadow, swaying with the grass
		const ft = texture( tex.sgFlowers, uv() );
		const flod = max( log2( max( length( dFdx( uv().mul( 512 ) ) ), length( dFdy( uv().mul( 512 ) ) ) ) ), 0 );
		const fm = toon( { colorNode: vec4( ft.rgb.mul( 1.1 ), ft.a.mul( flod.mul( 0.3 ).add( 1 ) ) ), rimStrength: 0.15 } );
		fm.alphaTest = 0.5;
		fm.mrtNode = mrt( { normal: vec4( normalView, 1 ) } );
		const fd = SWAY.mul( grassSway( positionLocal.xz ) ).mul( positionGeometry.y.mul( 0.9 ) );
		fm.positionNode = positionLocal.add( vec3( fd.x, 0, fd.y ) );
		const fr = mulberry32( 11 ), q = new THREE.Quaternion(), up = new THREE.Vector3( 0, 1, 0 ), v = new THREE.Vector3(), sv = new THREE.Vector3();
		const flowerSpots = pack.flowers.map( () => [] );
		for ( let i = 0; i < 260; i ++ ) {

			const x = - 20 + fr() * 38, z = - 22 + fr() * 32;
			if ( Math.hypot( x - VIEW.pos.x, z - VIEW.pos.z ) < 4 || Math.hypot( x - CLOSE.pos.x, z - CLOSE.pos.z ) < 2.5 ) continue;
			if ( Math.abs( x ) > 12 + ( - z ) * 0.4 || CLEAR.some( ( [ ax, az, r ] ) => Math.hypot( x - ax, z - az ) < r + 0.4 ) ) continue;
			flowerSpots[ Math.floor( fr() * pack.flowers.length ) ].push( [ x, z, 1.7 + fr() * 0.7, fr() * Math.PI * 2 ] );

		}
		pack.flowers.forEach( ( g, kind ) => {

			const list = flowerSpots[ kind ], m = new THREE.InstancedMesh( g, fm, Math.max( 1, list.length ) );
			list.forEach( ( [ x, z, s, r ], i ) => { q.setFromAxisAngle( up, r ); m4.compose( v.set( x, heightAt( x, z ) - 0.03, z ), q, sv.setScalar( s ) ); m.setMatrixAt( i, m4 ); } );
			m.count = list.length;
			m.receiveShadow = true;
			m.frustumCulled = false;
			scene.add( m );

		} );

		// trees, bushes and pines, as the game draws them: painted bark, leaf cards (cut out, lit through toward the
		// sun, swaying), shadow stand-ins drawn only into the shadow map
		const shadowM = new THREE.MeshBasicNodeMaterial();
		const woodM = { bark: paintedMaterial( tex.sgBark ), birch: paintedMaterial( tex.sgBirch ) };
		const maskOf = { leaf: tex.sgLeaf, birchleaf: tex.sgBirchleaf, bushleaf: tex.sgBushleaf };
		const leafColors = [ 0x5f9e38, 0x7fb53e, 0x4c8a3a, 0x93b847 ].map( ( c ) => new THREE.Color( c ) );
		const birchColors = [ 0x8fbf4a, 0x7cb045, 0xa3c552 ].map( ( c ) => new THREE.Color( c ) );
		const pineColors = [ 0x2c6a3c, 0x37763f, 0x285c3a ].map( ( c ) => new THREE.Color( c ) );
		const tr = mulberry32( 23 );
		const place = ( list, parts ) => {

			for ( const p of parts ) {

				if ( ! p.geo ) continue;
				const m = new THREE.InstancedMesh( p.geo, p.mat, list.length );
				list.forEach( ( t, i ) => { q.setFromAxisAngle( up, t.rot ); m4.compose( v.set( t.x, heightAt( t.x, t.z ) + ( t.dy ?? 0 ), t.z ), q, sv.setScalar( t.s ) ); m.setMatrixAt( i, m4 ); if ( p.colors ) m.setColorAt( i, p.colors[ i % p.colors.length ] ); } );
				m.castShadow = p.cast !== false;
				m.receiveShadow = ! p.shadowOnly;
				if ( p.shadowOnly ) m.layers.set( 1 );
				m.frustumCulled = false;
				scene.add( m );

			}

		};
		// where: a loose ring round the back and sides, thicker further off; none in front of the camera
		const spots = [];
		for ( let i = 0; spots.length < 64 && i < 2000; i ++ ) {

			const a = - Math.PI * 0.62 + tr() * Math.PI * 1.24, r = 11 + Math.pow( tr(), 0.7 ) * 34;
			const x = Math.sin( a ) * r * 1.15, z = - Math.cos( a ) * r - 2;
			if ( z > 4 || spots.some( ( s ) => Math.hypot( s.x - x, s.z - z ) < 5.2 ) ) continue;
			// (a gap toward the sun, seen from the camera: its shafts come through the crowns either side)
			const ax = x - VIEW.pos.x, az = z - VIEW.pos.z, al = Math.hypot( ax, az ), sl = Math.hypot( SUN_DIR.x, SUN_DIR.z );
			if ( ( ax * SUN_DIR.x + az * SUN_DIR.z ) / ( al * sl ) > Math.cos( 0.16 ) && al < 55 ) continue;
			spots.push( { x, z, rot: tr() * Math.PI * 2, s: 0.85 + tr() * 0.3 } );

		}
		const broad = [], pinesAt = [];
		spots.forEach( ( s, i ) => ( i % 3 === 2 ? pinesAt : broad ).push( s ) );
		pack.trees.forEach( ( kind, k ) => place( broad.filter( ( t, i ) => i % pack.trees.length === k ), [
			{ geo: kind.wood, mat: woodM[ kind.bark ] },
			{ geo: kind.leaves, mat: cardMaterial( maskOf[ kind.leaf ], kind.height ), colors: kind.leaf === 'birchleaf' ? birchColors : leafColors, cast: false },
			{ geo: kind.shadow, mat: shadowM, shadowOnly: true }
		] ) );
		const needles = needleMask( 7 );
		[ 0, 1 ].map( ( k ) => pineTree( mulberry32( 77 + k * 5 ), 12 + k * 1.2 ) ).forEach( ( kind, k ) => place( pinesAt.filter( ( t, i ) => i % 2 === k ), [
			{ geo: kind.wood, mat: woodM.bark },
			{ geo: kind.leaves, mat: cardMaterial( needles, kind.height, { light: 0.6, flutterAmp: 0.015, rimStrength: 0.08 } ), colors: pineColors, cast: false },
			{ geo: kind.shadow, mat: shadowM, shadowOnly: true }
		] ) );
		const bushAt = [ [ - 7, - 2.5 ], [ 4.5, - 5.5 ], [ 7.5, - 1 ], [ - 3.2, - 7.5 ], [ 9.5, - 8 ], [ - 9.5, - 6 ], [ 6, 3.5 ] ].map( ( [ x, z ] ) => ( { x, z, rot: tr() * 6.28, s: 0.8 + tr() * 0.5, dy: - 0.1 } ) );
		pack.bushes.forEach( ( kind, k ) => place( bushAt.filter( ( t, i ) => i % 2 === k ), [
			...( kind.wood ? [ { geo: kind.wood, mat: woodM.bark } ] : [] ),
			{ geo: kind.leaves, mat: cardMaterial( maskOf.bushleaf, kind.height, { light: 0.7, flutterAmp: 0.02 } ), colors: leafColors }
		] ) );
		place( [ { x: - 6.6, z: 0.6, rot: 0.5, s: 1, dy: - 0.05 } ], [ { geo: pack.lantern, mat: paintedMaterial( tex.sgLantern, 0.3 ) } ] );

		// the camp (camp.js): the fire at the origin, the tent behind on the left (the climbing wall it makes too:
		// taken away)
		const before = new Set( scene.children );
		const world = { scene, spawn: { x: 5, z: 1.5, yaw: 0 }, heightAt, obstacles: obstacleIndex(), bioAt: ( x, z, c ) => ( c === 2 ? 1 : 0 ) };
		camp = createCamp( world );
		const box = new THREE.Box3(), c = new THREE.Vector3();
		let fireLight = null;
		for ( const o of [ ...scene.children ] ) if ( ! before.has( o ) ) { box.setFromObject( o ).getCenter( c ); if ( Math.hypot( c.x - camp.wall.x, c.z - camp.wall.z ) < 4 ) scene.remove( o ); }
		scene.traverse( ( o ) => { if ( o.isPointLight ) fireLight = o; } );
		// (its smoke puffs, lit by the low sun, read as orange balls here: soft pale wisps instead)
		const wisp = new THREE.MeshBasicNodeMaterial( { color: 0xd8d2c8, transparent: true, opacity: 0.28, depthWrite: false } );
		wisp.mrtNode = mrt( { normal: vec4( normalView, 1 ) } );
		// (the puffs: the meshes sharing one material, pooled in the fire's group; the ring's stones are others)
		const byMat = new Map();
		fireLight?.parent.traverse( ( o ) => { if ( o.isMesh && o.geometry.type === 'IcosahedronGeometry' && o.scale.x < 0.01 ) byMat.set( o.material, ( byMat.get( o.material ) ?? [] ).concat( o ) ); } );
		for ( const list of byMat.values() ) if ( list.length >= 3 ) for ( const o of list ) { o.material = wisp; o.castShadow = false; }
		// fireflies over the meadow, as in the game's evenings
		fireflies = createFireflies( scene, world );

		// the hills' and clouds' shade (world.js): none here
		clearTerrainShadow( renderer, 1 );
		scene.traverse( ( o ) => { if ( o.isMesh && o.receiveShadow && ! o.material.receivedShadowNode ) o.material.receivedShadowNode = cardShadow.has( o.material ) ? ( ( sh ) => ( s ) => s.mul( sh ) )( cardShadow.get( o.material ) ) : terrainShadowNode; } );

		// her light (herolight.js: the sun copied, with a small sharp shadow map), the sky's fill and the fire's
		heroLight = createHeroLight( { sun, fill: hemi } );
		herLights = fireLight ? lights( [ heroLight.light, hemi, fireLight ] ) : heroLight.node;

	};

	// ---- the passes: the scene (colour + view normals), the grade (sky, ink, haze) into a target whose alpha is how
	// open the sky is, the sun's shafts from it, then tone mapping to the screen
	let post = null;
	const uSunDir = uniform( SUN_DIR.clone() ), uSunCol = uniform( LIGHT.col.clone() );
	const uCamPos = uniform( new THREE.Vector3() ), uProjInv = uniform( new THREE.Matrix4() ), uCamWorld = uniform( new THREE.Matrix4() ), uNear = uniform( 0.1 ), uFar = uniform( 400 );
	const exposure = uniform( 1 ), golden = uniform( LIGHT.golden );
	const skyColor = Fn( ( [ dir ] ) => {

		const upv = max( dir.y, 0 );
		let c = mix( color( 0xcfe6f2 ), color( 0x3f86d6 ), pow( upv, 0.55 ) );
		const s = max( dot( dir, uSunDir ), 0 );
		c = c.add( uSunCol.mul( pow( s, 8 ).mul( 0.22 ).add( pow( s, 64 ).mul( 0.35 ) ) ) );
		const side = max( dot( normalize( vec3( dir.x, 0, dir.z ).add( vec3( 0, 1e-4, 0 ) ) ), normalize( vec3( uSunDir.x, 0, uSunDir.z ).add( vec3( 0, 1e-4, 0 ) ) ) ), 0 );
		return mix( c, c.mul( vec3( 1.3, 0.92, 0.66 ) ).add( vec3( 0.14, 0.05, 0 ) ), golden.mul( pow( float( 1 ).sub( upv ), 2.5 ) ).mul( side.mul( 0.6 ).add( 0.4 ) ).mul( 0.85 ) );

	} );
	const makePost = ( W, H ) => {

		const sceneRT = new THREE.RenderTarget( W, H, { count: 2, type: THREE.HalfFloatType, depthBuffer: true, samples: 4 } );
		sceneRT.textures[ 0 ].name = 'output';
		sceneRT.textures[ 1 ].name = 'normal';
		sceneRT.depthTexture = new THREE.DepthTexture( W, H, THREE.FloatType );
		const gradedRT = new THREE.RenderTarget( W, H, { type: THREE.HalfFloatType, depthBuffer: false } );
		const depthTex = sceneRT.depthTexture, normalTex = sceneRT.textures[ 1 ], colorTex = sceneRT.textures[ 0 ];
		const grade = Fn( () => {

			const uvp = screenUV;
			const v = uProjInv.mul( vec4( uvp.x.mul( 2 ).sub( 1 ), float( 1 ).sub( uvp.y.mul( 2 ) ), 0.5, 1 ) );
			const dir = normalize( uCamWorld.mul( vec4( v.xyz.div( v.w ), 0 ) ).xyz );
			const { edge, z, nc, d } = outlineEdge( { depthTex, normalTex, uv: uvp, px: vec2( 1 / W, 1 / H ), near: uNear, far: uFar } );
			const isSky = d.greaterThanEqual( 1 );
			let sky = skyColor( dir ).add( uSunCol.mul( 9 ).mul( smoothstep( 0.99955, 0.9997, dot( dir, uSunDir ) ) ) );
			// the clouds, the far ones into the haze (as the game paints them by day)
			const cl = cloudLayer( { dir, camPos: uCamPos, sunDir: uSunDir, sunCol: uSunCol } );
			const cc = mix( cl.cc, skyColor( normalize( vec3( dir.x, max( dir.y, 0.02 ).mul( 0.3 ), dir.z ) ) ), smoothstep( 3000, 26000, cl.ct ).mul( 0.85 ) );
			sky = mix( sky, cc, cl.alpha );
			const line = edge.mul( float( 1 ).sub( nc.w ) ).mul( float( 1 ).sub( smoothstep( 25, 110, z ) ) );
			let c = ink( texture( colorTex, uvp ).level( 0 ).rgb, line );
			// aerial haze: the far trees and the ridge into the horizon's colour
			const haze = float( 1 ).sub( exp( max( z.sub( 25 ), 0 ).div( 220 ).negate() ) );
			c = mix( c, skyColor( normalize( vec3( dir.x, max( dir.y, 0.02 ).mul( 0.3 ), dir.z ) ) ).mul( 0.95 ), min( haze, 0.9 ) );
			// (alpha: how open the sky is — the god rays don't come through a cloud)
			return vec4( select( isSky, sky, c ), float( 1 ).sub( cl.alpha ) );

		} );
		const gradeQuad = new THREE.QuadMesh( new THREE.MeshBasicNodeMaterial( { colorNode: grade(), blending: THREE.NoBlending } ) );
		const godrays = new GodRays( { depthTexture: depthTex, source: gradedRT.texture, width: W, height: H, skyAlpha: true } );
		godrays.distance.value = 70;
		godrays.intensity.value = 2.5;
		godrays.halo.value = 0.55;
		const e = LIGHT.strength;
		godrays.setSun( SUN_DIR, [ uSunCol.value.r * e, uSunCol.value.g * e, uSunCol.value.b * e ] );
		const show = ( src ) => new THREE.QuadMesh( new THREE.MeshBasicNodeMaterial( { colorNode: vec4( finalGrade( texture( src, screenUV ).rgb, exposure, golden ), 1 ) } ) );
		const plain = show( gradedRT.texture ), shafts = show( godrays.output );
		const mrtNode = mrt( { output, normal: vec4( normalView, 0 ) } );
		return {
			W, H,
			render() {

				uProjInv.value.copy( camera.projectionMatrixInverse );
				uCamWorld.value.copy( camera.matrixWorld );
				uCamPos.value.copy( camera.position );
				uNear.value = camera.near; uFar.value = camera.far;
				renderer.setRenderTarget( sceneRT );
				renderer.setMRT( mrtNode );
				renderer.render( scene, camera );
				renderer.setMRT( null );
				renderer.setRenderTarget( gradedRT );
				gradeQuad.render( renderer );
				renderer.setRenderTarget( null );
				godrays.render( renderer, camera );
				( godrays.active ? shafts : plain ).render( renderer );

			},
			/** the scene's pipelines made ahead, for the pass they're drawn in (no stall on the first frames) */
			async compile() { renderer.setRenderTarget( sceneRT ); renderer.setMRT( mrtNode ); await renderer.compileAsync( scene, camera ); renderer.setMRT( null ); renderer.setRenderTarget( null ); },
			dispose() { sceneRT.dispose(); gradedRT.dispose(); godrays.dispose(); for ( const qd of [ gradeQuad, plain, shafts ] ) qd.material.dispose(); }
		};

	};
	const sizeOf = () => {

		const s = Math.min( 1, MAX_H / innerHeight );
		return [ Math.max( 2, Math.round( innerWidth * s ) ), Math.max( 2, Math.round( innerHeight * s ) ) ];

	};
	let resizeT = 0;
	const resize = () => {

		if ( ! renderer ) return;
		camera.aspect = innerWidth / innerHeight;
		camera.updateProjectionMatrix();
		clearTimeout( resizeT );
		resizeT = setTimeout( () => {

			if ( closed || ! renderer ) return;
			const [ W, H ] = sizeOf();
			renderer.setSize( W, H, false );
			if ( post && ( post.W !== W || post.H !== H ) ) { post.dispose(); post = makePost( W, H ); }

		}, 150 );

	};
	addEventListener( 'resize', resize );

	let last = performance.now();
	const tmp = new THREE.Vector3();
	const loop = () => {

		if ( closed ) return;
		frame = requestAnimationFrame( loop );
		const now = performance.now(), dt = Math.min( ( now - last ) / 1000, 0.05 );
		last = now;
		windTime.value += dt;
		windPhase.value += dt * 1.6;
		// the camera eases between the clearing and her (narrow screens: back a little, so she stays in)
		const W = editing ? CLOSE : VIEW, back = Math.max( 1, 1.4 / camera.aspect );
		const want = W.at.clone().add( W.pos.clone().sub( W.at ).multiplyScalar( back ) );
		const k = 1 - Math.exp( - 3 * dt );
		camera.position.lerp( want, k );
		look.lerp( W.at, k );
		camera.fov += ( W.fov - camera.fov ) * k;
		camera.updateProjectionMatrix();
		camera.lookAt( look );
		camera.updateMatrixWorld();
		step( dt );
		hero?.update( dt, me, { face: face() } );
		if ( hero ) heroLight.update( hero.object.getWorldPosition( tmp ).setY( hero.object.position.y + hero.eyeHeight * 0.55 ) );
		camp?.update( dt, false, camera );
		fireflies?.update( dt, 0.8, camera );
		post.render();

	};

	const stage = {
		get ready() { return !! hero && ! closed; },
		timing,
		/** the editor (the creator's panel) open: she stands and turns to me; closed: back down by the fire */
		edit( on ) {

			if ( ! creator ) return false;
			editing = on;
			turnT = 0;
			if ( on && ! creator.open ) creator.toggle( true );
			if ( ! on && creator.open ) creator.toggle( false );
			return true;

		},
		/** stops, frees what it drew, and gives the GPU device to the game (null: none was made) */
		async handoff() {

			if ( closed ) return device;
			closed = true;
			cancelAnimationFrame( frame );
			removeEventListener( 'resize', resize );
			await devicePromise;
			creator?.dispose();
			if ( hero ) { hero.dispose?.(); hero = null; }
			post?.dispose();
			scene.traverse( ( o ) => { o.geometry?.dispose(); for ( const m of [].concat( o.material ?? [] ) ) m.dispose(); } );
			if ( renderer ) { renderer.domElement.remove(); await renderer.dispose(); renderer = null; }
			cloudsOn.value = 1; cloudShadows.value = 1; cloudCover.value = 0.5;
			document.body.classList.remove( 'title-3d' );
			return device;

		}
	};

	( async () => {

		await devicePromise;
		mark( 'device' );
		if ( closed ) return;
		if ( ! device ) { onFail(); return; }
		try {

			renderer = new THREE.WebGPURenderer( { device, antialias: false } );
			renderer.setPixelRatio( 1 );
			renderer.toneMapping = THREE.NoToneMapping;
			renderer.shadowMap.enabled = true;
			renderer.shadowMap.type = THREE.PCFShadowMap;
			renderer.domElement.id = 'title-stage';
			await renderer.init();
			if ( closed ) return;
			const [ W, H ] = sizeOf();
			renderer.setSize( W, H, false );
			camera.aspect = innerWidth / innerHeight;
			camera.updateProjectionMatrix();
			await build();
			mark( 'built' );
			if ( closed ) return;
			await setCharacter( loadLook().base );
			mark( 'character' );
			if ( closed ) return;
			hero?.setYaw( fireYaw );
			post = makePost( W, H );
			await post.compile();
			mark( 'compiled' );
			if ( closed ) return;
			document.body.prepend( renderer.domElement );
			loop();
			// (faded in once its first frame is up)
			requestAnimationFrame( () => requestAnimationFrame( () => renderer?.domElement.classList.add( 'shown' ) ) );
			onReady( stage );

		} catch ( e ) {

			console.warn( 'title: the background', e );
			if ( ! closed ) { renderer?.domElement.remove(); onFail(); }

		}

	} )();
	return stage;

}
