// The game: the cel-shaded world (cel-forest's renderer: meshlets, toon shading, painted sky, sun shafts…) with up to 4
// players. The world comes from the session's seed (the same on every machine); the shared simulation (sim.js: the
// world clock, crates and balls) is run by one player at a time (session.js) and drawn by all; each player moves their
// own character and sends its pose (coop.js), the others' are drawn from theirs (avatars.js).
//
// startGame( { seed, session, welcomeSnap, name, cheats } ): session null — solo (can be opened to friends from the
// menu's Players page)
//
// URL: pipeline=meshlet|standard (default meshlet)  time=15.5 (hour)  speed=0|1|2 (time stopped / normal: a 24-minute
//      day / fast: 4 minutes; default 1)  godrays=0  outlines=0  seed= (solo: the world's seed)
//      moon=0..1 (the moon's age at the start: 0 new, 0.5 full) lunar= (days in a lunar month, default 8)
//      cover=0..1 (cloud cover, fixed; default: the weather) weather= (seconds into the weather)
//      width= height= (render size; default: the window)  grInt= grHalo= grHaloPow= grDist= (shafts, see godrays.js)
//      pos=x,z yaw= pitch= (start pose; y= height above the ground, flying)  overlay=0 (no click overlay: screenshots)
//      far= (view distance, m; default 24000)  lod= (meshlet LOD threshold, px)  cell= (terrain grid, m: 4 or 8; default 4)
//      grass=full|low|off (default: full; low on touch screens)  wind=0 (no grass sway)  godrays=0 (no sun shafts)  outlines=0|1 (default off on touch screens)  touch=1 (touch controls)  hud=1 (the menu open on Settings)  res=0.25..1 (resolution scale; touch screens 0.75)  gputime=0 (no GPU timing)  shadow=4096|2048|1024 (sun shadow map; touch: 2048)  shadowEvery=1|2 (shadow map redrawn every nth frame; touch: 2)  thin= (grass thins past this many m; default 10, low 7)  impostors=0|1 (far trees as impostors; touch: 1)  shadowRange= (m; touch 45, else 70; with csm=0)  csm=0|2|3|4 (cascaded shadows out to csmFar= m; touch 0, else 3)  shadowTaps=1|5 (touch: 1)  bushShadows=0|1 (touch: 0)  canopyGrass= (0–1, less grass under trees; touch 0.65, else 0.45)  treeRing= (with impostors: real trees this many 48 m chunks out; default 3)
//      haze= (aerial haze distance, m; default 2600)  fog=0..3 (off, morning haze, valley mist, thick fog)  ao=0|1|2 (off, on, AO only)
//      fps=0|1|2 (the readout: none, fps, everything)  sens= (look sensitivity, default 1)  cam=1 (first person)
//      view=1 (the sun-shaft mask)  cheats=1 (solo: cheats allowed)
// Settings chosen in the game menu are kept in the browser under these same names (settings.js); the URL wins.
// Keys: WASD move, Shift run, Space jump, C crouch, Z dodge roll, left click punch (or a weapon's attack), right click
// (held) block, Q lock on, E (held) the weapon wheel, 1–3 a weapon
// (lockon.js; the training dummy ahead of the spawn: dummy.js), V third /
// first person, M minimap, Enter chat, Tab players, Esc the menu (Map: the full map). Cheats (allowed by the host): chat commands, !help — flying
// (Space / C up / down, Shift fast), the time of day and its speed, the day (the moon's phase), fog, the weather.

import * as THREE from 'three/webgpu';
import { Fn, abs, atan, cos, texture, screenUV, uniform, vec2, vec3, vec4, float, mix, max, min, pow, exp, sin, floor, fract, length, hash, smoothstep, dot, normalize, normalView, mrt, output, neutralToneMapping, saturation, perspectiveDepthToViewZ, color, select, positionView } from 'three/tsl';
import { MeshletDrawingPipeline } from 'three/addons/pipelines/MeshletDrawingPipeline.js';
import { createDevice } from '../engine/lib/device.js';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { GodRays } from '../engine/lib/godrays.js';
import { outlineEdge, ink, finalGrade, cloudLayer } from '../engine/celpost.js';
import { loadCharacter, HARD_FALL, SIT } from '../engine/character.js';
import { BASE } from '../engine/paths.js';
import { isTouch, setupTouch } from '../engine/touch.js';
import { runBenchmark } from '../engine/bench.js';
import { createAppearance } from '../engine/appearance.js';
import { createCreator, loadLook, BASES } from '../engine/creator.js';
import { createHeroLight, HERO_LAYER, HERO_SHADOW_LAYER } from '../engine/herolight.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { denoise } from 'three/addons/tsl/display/DenoiseNode.js';
import { createWorld, sunDirUniform, sunColorUniform, skyZenithUniform, skyHorizonUniform, SEA, cloudsOn, cloudCover, leafLight, cloudField, CLOUD_ALT, CLOUD_EDGE, windStrength, windPhase } from '../engine/world.js';
import { createSim, startingBodies } from '../sim/sim.js';
import { connect } from '../net/coop.js';
import { createVoice } from '../net/voice.js';
import { Session } from '../net/session.js';
import { NetlibTransport } from '../net/transport.js';
import { createAvatars, poseOf } from './avatars.js';
import { createWheel } from './wheel.js';
import { WEAPONS, REACH } from '../engine/weapons.js';
import { createBodiesView } from './bodies.js';
import { createDebris } from './barrels.js';
import { createSlamFx } from './slamfx.js';
import { createFireflies, firefliesAt, createMeteors } from './nightfx.js';
import { createRain } from './rain.js';
import { createSkybar } from '../ui/skybar.js';
import { env, attachEnvironment, updateEnvironment, weatherAt, weatherName, FIXED, lightningAt, flashOf, fogAt, worldWeather } from './environment.js';
import { createDummies } from './dummy.js';
import { createLockOn } from './lockon.js';
import { createMover } from './mover.js';
import { createNpcs, ST } from '../sim/npcs.js';
import { createPathfinder } from '../sim/pathfind.js';
import { createSlimes } from './slimes.js';
import { createCamp } from './camp.js';
import { createVitals, COST, DOWN_TIME } from './vitals.js';
import { SNOW } from '../engine/terrain-gen.js';
import { createShoves } from './shove.js';
import { createSessionUI } from '../ui/session-ui.js';
import { createChat } from '../ui/chat.js';
import { createGameMenu } from '../ui/game-menu.js';
import { loadParams, saveSetting, clearSettings } from './settings.js';
import { saved } from './name.js';
import { paintMap, createMinimap, createFullMap } from './map.js';
import { createLayout, PIECES, PIECE_TYPES, boxesOf, quatOf, ROOF_RISE, FLAT_T, costOf } from './building.js';
import { createWorldState } from '../sim/worldstate.js';
import { createInventory, ITEMS } from './inventory.js';
import { shortId } from '../net/shortid.js';
import { createHarvest } from './harvest.js';
import { createBuildView } from './build-view.js';
import { createSaves, SLOT_RE } from './save.js';

const q = loadParams(); // (the saved settings, then the URL's: settings.js)
const num = ( k, d ) => ( q.has( k ) ? Number( q.get( k ) ) : d );
const hud = document.getElementById( 'hud' ), start = document.getElementById( 'start' );
// the render size: the window's, in device pixels, scaled down to fit 1920 × 1080 keeping the window's shape
const touch = isTouch();
// (touch: always landscape — the game asks for it, and covers a portrait screen with "turn your phone")
const vw = touch ? Math.max( innerWidth, innerHeight ) : innerWidth, vh = touch ? Math.min( innerWidth, innerHeight ) : innerHeight;
// (res=: a fraction of that, e.g. 0.5; the menu's Resolution)
const dpr = devicePixelRatio, fit = Math.min( 1, 1920 / ( vw * dpr ), 1080 / ( vh * dpr ) ) * THREE.MathUtils.clamp( num( 'res', touch ? 0.75 : 1 ), 0.25, 1 ); // (touch screens: 75 %)
const cfg = {
	width: num( 'width', Math.round( vw * dpr * fit / 2 ) * 2 ),
	height: num( 'height', Math.round( vh * dpr * fit / 2 ) * 2 ),
	pipeline: q.get( 'pipeline' ) ?? 'meshlet',
	time: num( 'time', 15.5 ), // (the afternoon: ~2 minutes of sun before it sets behind the hills at the spawn, ~17:15)
	far: num( 'far', 24000 ),
	cell: num( 'cell', 4 ),
	grass: q.get( 'grass' ) ?? ( touch ? 'low' : 'full' ), // full, low (phones) or off: world.js
	wind: q.get( 'wind' ) !== '0', // grass and flowers swaying
	impostors: ( q.get( 'impostors' ) ?? ( touch ? '1' : '0' ) ) === '1' // far trees as impostors (forest.js): touch screens
};

// light from a body near the horizon: fades smoothly as it sinks, from ~13° up to none at all just above the
// horizon (elevation sine 0.02), and returns the same way as it rises. Nothing lights the world from at or below the
// ground plane (grazing light slipped past the hills and lit faces from beneath); between sunset and moonrise only
// the sky light (hemisphere) remains
const horizonFade = ( y ) => THREE.MathUtils.smoothstep( y, 0.02, 0.22 );

// 0 … 1 … 0: the sun low but up (from ~30°, full under ~12°, gone at the horizon) — early enough that the golden
// light still reaches the land before the sun drops behind the ranges
export const goldenOf = ( y ) => ( 1 - THREE.MathUtils.smoothstep( y, 0.2, 0.5 ) ) * THREE.MathUtils.smoothstep( y, - 0.02, 0.08 );

// sun path: rises in the east at 6, sets in the west at 19, never overhead
export function sunAt( h ) {

	const t = ( h - 6 ) / 13; // 0 … 1 over the day
	const el = Math.sin( Math.PI * THREE.MathUtils.clamp( t, 0, 1 ) ) * 0.95 - 0.06;
	const az = Math.PI * t;
	const dir = new THREE.Vector3( Math.cos( az ) * Math.cos( el ), Math.sin( el ), - 0.45 * Math.cos( el ) ).normalize();
	const low = THREE.MathUtils.smoothstep( dir.y, - 0.05, 0.35 ); // low sun: warmer, dimmer
	const col = new THREE.Color( 1, 0.62 + 0.33 * low, 0.38 + 0.5 * low );
	// golden hour: while the sun is up but low (under ~30°, ~16:30 on), its light deepens to gold
	const golden = goldenOf( dir.y );
	col.lerp( new THREE.Color( 1, 0.7, 0.36 ), golden * 0.75 );
	return { dir, col, strength: 3.4 * horizonFade( dir.y ) * ( 1 + 0.12 * golden ), golden };

}

// the moon's phases: its age goes 0 (new) → 0.25 (first quarter) → 0.5 (full) → 0.75 (last quarter) → 1 over a
// lunar month of LUNAR game days (lunar= in the URL; 29.5 is the real one). How much of the disc is lit is
// (1 − cos 2π age) / 2; its light (key light, shafts, glow, cloud rims) is that to the power 1.5 — a half moon gives
// a third of the full moon's light (the real one, nearer a tenth, leaves the night black), a new moon none
const LUNAR = num( 'lunar', 8 );
const moonLitFraction = ( age ) => ( 1 - Math.cos( 2 * Math.PI * age ) ) / 2;
const moonLight = ( age ) => Math.pow( moonLitFraction( age ), 1.5 );
const PHASES = [ 'new moon', 'waxing crescent', 'first quarter', 'waxing gibbous', 'full moon', 'waning gibbous', 'last quarter', 'waning crescent' ];
const phaseName = ( age ) => PHASES[ Math.round( age * 8 ) % 8 ];

// moon path: on a lower arc than the sun's, tilted the other way. It rises ~50 min later each day, as the real one
// does: the full moon rises at sunset (~18:20) and sets at dawn, the new moon rises and sets with the sun (unseen in
// its glare), a waxing crescent hangs in the west after sunset, the last quarter rises around midnight
function moonAt( h, age = 0.5 ) {

	const rise = 18.3 + ( age - 0.5 ) * 24;
	const t = ( ( ( h - rise ) % 24 + 48 ) % 24 ) / 12.75;
	const el = Math.sin( Math.PI * THREE.MathUtils.clamp( t, 0, 1 ) ) * 0.8 - 0.06;
	const az = Math.PI * THREE.MathUtils.clamp( t, 0, 1 );
	const dir = new THREE.Vector3( Math.cos( az ) * Math.cos( el ), Math.sin( el ), 0.35 * Math.cos( el ) ).normalize();
	return { dir, col: new THREE.Color( 0.6, 0.7, 1.0 ), strength: 0.6 * horizonFade( dir.y ) * moonLight( age ) };

}

const START_HOUR = 15.5; // (the moon's phase counts days from here: the same on every machine)

/**
 * @param {Object} o
 * @param {number} o.seed — the world
 * @param {?Session} [o.session] — null: solo
 * @param {?Object} [o.welcomeSnap] — a joiner: the world's state when the host let them in
 * @param {string} [o.name] — my name (to open a solo world to friends)
 * @param {boolean} [o.cheats] — solo: cheats allowed from the start (a session: its config.cheats)
 */
export async function startGame( { seed, session = null, welcomeSnap = null, name = 'player', cheats = false, slot = null, worldName = null, device: given = null } ) {

	start.classList.remove( 'hidden' );
	start.classList.add( 'sky' ); // (the loading screen: the title's waiting sky behind it, index.html; off once it draws)
	hud.textContent = ''; // (the loading screen says what's happening)


	if ( ! navigator.gpu ) {

		start.textContent = 'This needs WebGPU: Chrome or Edge on a computer, Chrome on Android, or Safari on iOS 26 or newer.';
		hud.textContent = '';
		return;

	}
	// (the title's background made one already: the game goes on with it)
	const device = given ?? ( await createDevice() ).device;
	// (trackTimestamp: the GPU's own time per frame for the readout, where the device has timestamp queries)
	const renderer = new THREE.WebGPURenderer( { device, antialias: false, trackTimestamp: q.get( 'gputime' ) !== '0' } );
	renderer.setPixelRatio( 1 );
	renderer.setSize( cfg.width, cfg.height, false );
	renderer.toneMapping = THREE.NoToneMapping;
	renderer.shadowMap.enabled = true;
	renderer.shadowMap.type = THREE.PCFShadowMap; // (PCFSoft: removed from WebGPU, PCF used anyway)
	const pipeline = cfg.pipeline === 'meshlet' ? new MeshletDrawingPipeline( { lodThreshold: num( 'lod', 1 ), minScreenRadius: 1.2 } ) : new THREE.StandardDrawingPipeline();
	renderer.drawingPipeline = pipeline;
	document.body.prepend( renderer.domElement );
	await renderer.init();

	// the loading screen: what's happening and a bar (f: 0 … 1 of the whole load; null keeps the bar where it is)
	let loadBar = null, loadText = null;
	const loading = ( text, f = null ) => {

		if ( ! loadBar || ! start.contains( loadBar ) ) {

			start.innerHTML = '<div class="loading"><div class="what"></div><div class="bar"><i></i></div><div class="seed"></div></div>';
			loadBar = start.querySelector( '.bar i' ); loadText = start.querySelector( '.what' );
			start.querySelector( '.seed' ).textContent = 'world seed ' + seed;

		}

		loadText.textContent = text;
		if ( f != null ) loadBar.style.width = ( Math.max( 0, Math.min( 1, f ) ) * 100 ).toFixed( 1 ) + '%';

	};
	loading( 'generating the world', 0 );
	await new Promise( ( r ) => setTimeout( r, 0 ) );
	const t0 = performance.now();
	const world = await createWorld( { seed, cell: cfg.cell, grassLevel: cfg.grass, grassWind: cfg.wind, grassThin: q.has( 'thin' ) ? num( 'thin', 10 ) : null, treeRing: num( 'treeRing', 3 ), treeTile: num( 'treeTile', 0 ), impostors: cfg.impostors, bushShadows: ( q.get( 'bushShadows' ) ?? ( touch ? '0' : '1' ) ) === '1', canopyGrass: num( 'canopyGrass', touch ? 0.65 : 0.45 ), viewHeight: cfg.height, pipeline, renderer, onProgress: ( t, f ) => loading( t, f == null ? null : f * 0.8 ) } );
	const buildMs = performance.now() - t0;
	const { scene, sun } = world;
	// the camp at the spawn: a tent, a campfire, a climbing wall (camp.js: the wall is ground — world.heightAt wraps it —
	// so it comes before anything reads the ground)
	const camp = createCamp( world );
	// the sun's shadow map: 4096² over 140 m (3.4 cm texels); touch screens 2048² (6.8 cm), shadow= to choose
	const shadowSize = THREE.MathUtils.clamp( num( 'shadow', touch ? 2048 : 4096 ), 512, 8192 );
	sun.shadow.mapSize.set( shadowSize, shadowSize );
	// touch screens: the shadow map over 90 m, not 140 (fewer trees drawn into it, sharper), and one look-up of it
	// per pixel (the hardware's 2 × 2 filter), not five — every leaf layer, blade and ground pixel looks it up;
	// the shadows fade out towards the map's edge. shadowRange= (m, half-width), shadowTaps=1|5
	const shadowRange = THREE.MathUtils.clamp( num( 'shadowRange', touch ? 45 : 70 ), 20, 150 );
	Object.assign( sun.shadow.camera, { left: - shadowRange, right: shadowRange, top: shadowRange, bottom: - shadowRange } );
	sun.shadow.camera.updateProjectionMatrix();
	if ( num( 'shadowTaps', touch ? 1 : 5 ) === 1 ) sun.shadow.filterNode = Fn( ( { depthTexture, shadowCoord } ) => {

		const lit = texture( depthTexture, shadowCoord.xy ).compare( shadowCoord.z );
		const edge = min( min( shadowCoord.x, float( 1 ).sub( shadowCoord.x ) ), min( shadowCoord.y, float( 1 ).sub( shadowCoord.y ) ) );
		return mix( float( 1 ), lit, smoothstep( 0, 0.1, edge ) );

	} );
	// the shadow map redrawn every frame, or (touch screens) every 2nd: the biggest fixed cost of a frame on a phone
	// (the light moves only on the frames it's redrawn, so the shadows never slide over a stale map); shadowEvery=
	let shadowEvery = THREE.MathUtils.clamp( Math.round( num( 'shadowEvery', touch ? 2 : 1 ) ), 1, 4 );
	sun.shadow.autoUpdate = false;
	// cascaded shadows (csm=2|3|4; 0: the one map above): a sharp map near the eye and coarser ones further out, each
	// fitted to its slice of the view, out to csmFar m (default 300; the one map: 70). csmSplits= the slices' ends (m),
	// csmSize= each map's size (default: shadow= for the nearest, half that for the rest). On by default (3) on
	// computers: +0.7–1.0 ms GPU at 1080p on an RTX 2080 Ti (meadow / dense forest), for tree shadows out to 300 m and
	// sharper ones nearby. Touch screens: the one map (not measured on a phone yet)
	const csmN = THREE.MathUtils.clamp( Math.round( num( 'csm', touch ? 0 : 3 ) ), 0, 4 );
	let csm = null;
	if ( csmN > 0 ) {

		const far = num( 'csmFar', 300 );
		const ends = ( q.get( 'csmSplits' ) ?? ( csmN === 2 ? '40' : csmN === 3 ? '25,90' : '15,45,120' ) ).split( ',' ).map( Number );
		const sizes = ( q.get( 'csmSize' ) ?? [ shadowSize, ...Array( csmN - 1 ).fill( shadowSize / 2 ) ].join( ',' ) ).split( ',' ).map( Number );
		csm = new CSMShadowNode( sun, { cascades: csmN, maxFar: far, mode: 'custom', lightMargin: 250,
			customSplitsCallback: ( n, near, f, out ) => { for ( let i = 0; i < n - 1; i ++ ) out.push( ends[ i ] / f ); out.push( 1 ); } } );
		csm.fade = true; // (cascades blend into each other)
		// each cascade's map: its own size, and deep enough for the margin behind it plus its slice
		const init = csm._init.bind( csm );
		csm._init = ( builder ) => {

			init( builder );
			csm.lights.forEach( ( l, i ) => { l.shadow.mapSize.set( sizes[ i ] ?? sizes.at( - 1 ), sizes[ i ] ?? sizes.at( - 1 ) ); l.shadow.camera.near = 1; l.shadow.camera.far = 250 + 2 * far; l.shadow.camera.updateProjectionMatrix(); } );

		};
		// past the last cascade: fade to unshadowed over its last 15 % (as the one map fades at its edge), not a line
		const setup = csm.setup.bind( csm );
		csm.setup = ( builder ) => mix( setup( builder ), vec4( 1 ), smoothstep( far * 0.85, far, positionView.z.negate() ) );
		sun.shadow.shadowNode = csm;

	}
	let shadowN = 0;
	// the player's character (character.js); without it (failed to load), first person only
	loading( 'loading the character', 0.84 );
	const here = BASE;
	// her own key light (herolight.js): the sun copied, with a small sharp shadow map of the world only; she casts
	// into the sun's map from her own layers. heroLight=0: the scene's sun on her as on the rest (and its coarse
	// shadow map, looked up half a metre toward the light: character.js)
	let fill = null;
	scene.traverse( ( o ) => { if ( o.isHemisphereLight ) fill = o; } );
	const heroLight = q.get( 'heroLight' ) === '0' ? null : createHeroLight( { sun, fill } );
	if ( heroLight ) { sun.shadow.camera.layers.enable( HERO_LAYER ); sun.shadow.camera.layers.enable( HERO_SHADOW_LAYER ); }
	const heroLights = heroLight ? { lightsNode: heroLight.node } : {};
	// any VRM (0.x or 1.0) can be the character: URL avatar=<name> loads models/<name>.vrm; dropping a .vrm file on
	// the page swaps it in live. Without it, the creator's body (BASES: the girl or the boy, with its hair part)
	const avatar = /^[\w.-]+$/.test( q.get( 'avatar' ) ?? '' ) ? q.get( 'avatar' ) : null;
	const toon = q.get( 'toon' ) !== '0'; // (toon=0: the character's shading as made — toonshade.js off)
	const baseModel = ( name ) => {

		const b = BASES[ name ] ?? BASES.girl;
		return [ here + 'models/' + b.file + '.vrm', { hair: b.hair ? here + 'models/' + b.hair + '.vrm' : null, chest: b.chest ?? true, moves: here + 'anims/' + ( b.moves ?? 'female' ) + '.json' } ];

	};
	const [ heroUrl, heroOpts ] = avatar ? [ here + 'models/' + avatar + '.vrm', { moves: here + 'anims/female.json' } ] : baseModel( loadLook().base );
	let hero = await loadCharacter( heroUrl, renderer, { light: sun, toon, ...heroLights, ...heroOpts } ).catch( ( e ) => { console.warn( 'character:', e ); return null; } );
	if ( hero ) scene.add( hero.object );
	// her look (appearance.js), changed in the character creator (creator.js, B), kept in the browser
	// my look, to the other players: live while I edit it (at most ~8 times a second: the latest always goes out), and
	// at once when I click done
	const LOOK_EVERY = 120;
	let lookOut = null, lookTimer = 0, lookSentAt = 0;
	const sendLook = () => {

		clearTimeout( lookTimer ); lookTimer = 0;
		if ( ! lookOut ) return;
		session?.setLook( structuredClone( lookOut ) ); // (a copy: the creator edits its own in place)
		lookOut = null; lookSentAt = performance.now();

	};
	const creatorOpts = {
		onChange: ( look ) => {

			lookOut = look;
			const wait = lookSentAt + LOOK_EVERY - performance.now();
			if ( wait <= 0 ) sendLook(); else if ( ! lookTimer ) lookTimer = setTimeout( sendLook, wait );

		},
		onClose: () => { sendLook(); document.body.classList.remove( 'creating' ); },
		onBase: avatar ? null : ( name ) => setCharacter( ...baseModel( name ) )
	};
	let creator = hero ? createCreator( { appearance: createAppearance( hero ), ...creatorOpts } ) : null;

	const camera = new THREE.PerspectiveCamera( 68, cfg.width / cfg.height, 0.5, cfg.far );
	// the other players, and the shared crates and balls (once the simulation is made, below)
	// (their punches reach the training dummies on my screen too)
	const avatars = createAvatars( { scene, renderer, sun, baseModel, toon, onPunch: ( x, z, yaw, A, h, id ) => theirBlow( x, z, yaw, A, h, id ), onSlam: ( x, z, yaw, P ) => theirSlam( x, z, yaw, P ) } );
	let dummies = null; // (dummy.js: made with the world's bodies, below)
	let slimes = null; // (slimes.js: the creatures as drawn)
	let bodiesView = null;
	camera.rotation.order = 'YXZ';
	if ( heroLight ) camera.layers.enable( HERO_LAYER ); // (her layer: herolight.js)

	// ---------------------------------------------------------------- render targets and post
	const W = cfg.width, H = cfg.height;
	const sceneRT = new THREE.RenderTarget( W, H, { count: 2, type: THREE.HalfFloatType, depthBuffer: true, samples: num( 'msaa', 4 ) } );
	sceneRT.textures[ 0 ].name = 'output';
	sceneRT.textures[ 1 ].name = 'normal';
	sceneRT.depthTexture = new THREE.DepthTexture( W, H, THREE.FloatType );
	// normal.w = 1: no outline (grass tufts set it through their mrtNode)
	const sceneMRT = mrt( { output, normal: vec4( normalView, 0 ), } );
	scene.traverse( ( o ) => { if ( o.isInstancedMesh && o.castShadow === false && o.material.positionNode ) o.material.mrtNode = mrt( { normal: vec4( normalView, 1 ) } ); } );

	const gradedRT = new THREE.RenderTarget( W, H, { type: THREE.HalfFloatType, depthBuffer: false } );

	const uProjInv = uniform( new THREE.Matrix4() ), uCamWorld = uniform( new THREE.Matrix4() ), uCamFwd = uniform( new THREE.Vector3() );
	const uNear = uniform( camera.near ), uFar = uniform( camera.far );
	// the sky's sun and moon; sunDirUniform / sunColorUniform (world.js) are the key light, sun or moon, past the hills
	const uSunDir = uniform( new THREE.Vector3( 0, 1, 0 ) ), uSunCol = uniform( new THREE.Color() );
	const uMoonDir = uniform( new THREE.Vector3( 0, - 1, 0 ) ), uNight = uniform( 0 );
	const meteors = createMeteors(); // (shooting stars: nightfx.js)
	// bad weather (environment.js): uDark how grey and dim (0 … ~0.8: overcast, rain), uFlash lightning's light, uBolt
	// the bolt (compass angle, top elevation, shape seed, brightness)
	const uDark = uniform( 0 ), uFlash = uniform( 0 ), uBolt = uniform( new THREE.Vector4( 0, 0.3, 0, 0 ) );
	const uMoonAge = uniform( 0.5 ), uMoonLit = uniform( 1 ); // (age 0 new … 0.5 full; its light 0 … 1)
	const uHaze = uniform( num( 'haze', 2600 ) );
	// height fog: density ρ(y) = density · exp( −( y − base ) / falloff ), integrated exactly along each view ray
	const FOGS = [
		{ name: 'off', density: 0, base: 0, falloff: 1 },
		{ name: 'morning haze', density: 0.0012, base: 40, falloff: 90 },
		{ name: 'valley mist', density: 0.0035, base: 12, falloff: 12 },
		{ name: 'thick fog', density: 0.014, base: 60, falloff: 400 }
	];
	let fogIndex = THREE.MathUtils.clamp( num( 'fog', 0 ), 0, FOGS.length - 1 );
	const uFogDensity = uniform( 0 ), uFogBase = uniform( 0 ), uFogFalloff = uniform( 1 ), uCamPos = uniform( new THREE.Vector3() );
	const applyFog = () => { const f = FOGS[ fogIndex ]; uFogDensity.value = f.density; uFogBase.value = f.base; uFogFalloff.value = f.falloff; };
	applyFog();
	const fogTau = ( o, dir, L ) => { // optical depth from o along dir (unit) over L metres

		const a = uFogDensity.mul( exp( o.y.sub( uFogBase ).div( uFogFalloff ).negate().clamp( - 40, 40 ) ) );
		const k = dir.y.div( uFogFalloff );
		const slant = float( 1 ).sub( exp( k.mul( L ).negate().clamp( - 40, 40 ) ) ).div( k );
		return a.mul( select( abs( k ).lessThan( 1e-5 ), L, slant ) );

	};
	const uOutlines = uniform( ( q.get( 'outlines' ) ?? ( touch ? '0' : '1' ) ) === '0' ? 0 : 1 ); // (off by default on touch screens: at their lower resolution the lines turn jagged first)
	const uSkyDay = uniform( 1 ); // 0 at night
	const uGolden = uniform( 0 ); // golden hour (sunAt)

	const colorTex = sceneRT.textures[ 0 ], normalTex = sceneRT.textures[ 1 ], depthTex = sceneRT.depthTexture;
	const viewDir = ( uv ) => {

		const v = uProjInv.mul( vec4( uv.x.mul( 2 ).sub( 1 ), float( 1 ).sub( uv.y.mul( 2 ) ), 0.5, 1 ) );
		return normalize( uCamWorld.mul( vec4( v.xyz.div( v.w ), 0 ) ).xyz );

	};

	// painted sky: zenith blue to a pale horizon, a warm glow around the sun
	const skyColor = Fn( ( [ dir ] ) => {

		const up = max( dir.y, 0 );
		const zen = mix( color( 0x0b1730 ), color( 0x3f86d6 ), uSkyDay ), hor = mix( color( 0x1c2a44 ), color( 0xcfe6f2 ), uSkyDay );
		let c = mix( hor, zen, pow( up, 0.55 ) );
		const s = max( dot( dir, uSunDir ), 0 );
		c = c.add( uSunCol.mul( pow( s, 8 ).mul( 0.22 ).add( pow( s, 64 ).mul( 0.35 ) ) ).mul( uSkyDay ) );
		// golden hour: the low sky warms to orange-gold, most on the sun's side
		const side = max( dot( normalize( vec3( dir.x, 0, dir.z ).add( vec3( 0, 1e-4, 0 ) ) ), normalize( vec3( uSunDir.x, 0, uSunDir.z ).add( vec3( 0, 1e-4, 0 ) ) ) ), 0 );
		c = mix( c, c.mul( vec3( 1.3, 0.92, 0.66 ) ).add( vec3( 0.14, 0.05, 0 ) ), uGolden.mul( pow( float( 1 ).sub( up ), 2.5 ) ).mul( side.mul( 0.6 ).add( 0.4 ) ).mul( 0.85 ) );
		const m = max( dot( dir, uMoonDir ), 0 );
		c = c.add( color( 0x8ea4d6 ).mul( pow( m, 24 ).mul( 0.22 ).add( pow( m, 400 ).mul( 0.5 ) ) ).mul( uNight ).mul( uMoonLit ) );
		// bad weather: the sky (and with it the haze over the land) greyed and dimmed; lightning lights it all
		c = mix( c, vec3( dot( c, vec3( 0.3, 0.55, 0.15 ) ) ).mul( vec3( 0.86, 0.9, 0.98 ) ).mul( 0.55 ), uDark );
		return c.add( vec3( 0.55, 0.6, 0.78 ).mul( uFlash ) );

	} );

	// ambient occlusion: GTAO (three addon) on the scene's depth and view normals, half resolution, then the edge-aware
	// denoiser. Screen space and after lighting: it darkens the colour, not only the sky light (that would need the
	// occlusion before the scene pass, i.e. a second geometry pass)
	const aoPass = ao( texture( sceneRT.depthTexture ), texture( sceneRT.textures[ 1 ] ), camera );
	aoPass.resolutionScale = 0.5;
	aoPass.radius.value = num( 'aoRadius', 3 ); // m: trunk bases, under crowns, rocks in grass
	aoPass.thickness.value = 2;
	aoPass.scale.value = num( 'aoScale', 1.4 );
	const aoDenoised = denoise( aoPass.getTextureNode(), texture( sceneRT.depthTexture ), texture( sceneRT.textures[ 1 ] ), camera );
	let aoMode = THREE.MathUtils.clamp( num( 'ao', touch ? 0 : 1 ), 0, 2 ); // (off by default on touch screens)
	const uAOStrength = uniform( 0.85 );

	const gradeNode = ( aoMode_ ) => Fn( () => {

		const uv = screenUV;
		const px = vec2( 1 / W, 1 / H );
		const d = texture( depthTex, uv ).level( 0 ).x;
		const dir = viewDir( uv );
		const isSky = d.greaterThanEqual( 1 );
		// the moon: a disc with soft grey maria; stars: one per lucky cell of a 3D grid on the view direction, twinkling
		const md = dot( dir, uMoonDir );
		const mo = dir.sub( uMoonDir ).mul( 30 ); // ~ ±1 across the disc
		const maria = sin( mo.x.mul( 4.1 ).add( 1 ) ).mul( sin( mo.y.mul( 3.3 ).add( mo.z.mul( 2.7 ) ) ) ).mul( sin( mo.z.mul( 5.3 ).sub( mo.y ) ) );
		// the phase: the disc as a sphere facing us, lit from L — behind it at new moon, beside it at the quarters,
		// from our side at full; waxing lit on the right. A crisp (toon) terminator; the dark side keeps a faint
		// earthshine and hides the stars behind it
		const disc = smoothstep( 0.99935, 0.9995, md );
		const mRight = normalize( vec3( uMoonDir.z.negate(), 0, uMoonDir.x ).add( vec3( 1e-5, 0, 0 ) ) ), mUp = mRight.cross( uMoonDir ).negate();
		const muv = vec2( dot( dir.sub( uMoonDir ), mRight ), dot( dir.sub( uMoonDir ), mUp ) ).div( 0.034 );
		const mn = vec3( muv, float( 1 ).sub( dot( muv, muv ) ).max( 0 ).sqrt() );
		const ph = uMoonAge.mul( Math.PI * 2 );
		const litSide = smoothstep( - 0.04, 0.04, dot( mn, vec3( ph.sin(), 0, ph.cos().negate() ) ) );
		const moonFace = vec3( 1.0, 0.97, 0.9 ).mul( smoothstep( - 0.25, 0.4, maria ).mul( - 0.3 ).add( 1 ) );
		const moon = moonFace.mul( litSide.mul( 1.3 ).add( 0.025 ) ).mul( disc );
		const sc = dir.mul( 150 ), cell = floor( sc ).add( 512 );
		const hs = hash( cell.x.add( cell.y.mul( 1031 ) ).add( cell.z.mul( 1031 * 1031 ) ) );
		const h2 = hash( cell.x.mul( 7 ).add( cell.y.mul( 3001 ) ).add( cell.z.mul( 977 ) ) );
		const star = smoothstep( 0.3, 0.08, length( fract( sc ).sub( 0.5 ) ) ).mul( smoothstep( 0.988, 0.996, hs ) )
			.mul( sin( world.time.mul( 2.3 ).add( h2.mul( 60 ) ) ).mul( 0.3 ).add( 0.7 ) ).mul( h2.mul( 1.6 ).add( 0.4 ) );
		// (stars a little brighter on dark-moon nights)
		const night = vec3( 0.9, 0.95, 1.1 ).mul( star ).mul( smoothstep( 0.03, 0.25, dir.y ) ).mul( float( 1 ).sub( disc ) ).mul( mix( 1.35, 0.85, uMoonLit ) ).add( moon )
			.add( meteors.node( dir ).mul( smoothstep( 0.02, 0.1, dir.y ) ).mul( float( 1 ).sub( disc ) ) ).mul( uNight );
		let sky = skyColor( dir ).add( uSunCol.mul( 9 ).mul( smoothstep( 0.99955, 0.9997, dot( dir, uSunDir ) ) ).mul( uSkyDay ) ).add( night );
		// by day, a pale moon: its lit side only, washed into the blue
		sky = mix( sky, vec3( 0.93, 0.95, 1.0 ), disc.mul( litSide ).mul( float( 1 ).sub( uNight ) ).mul( 0.4 ).mul( smoothstep( 0.0, 0.08, uMoonDir.y ) ) );

		// clouds (celpost.js cloudLayer: world.js cloudField, painted in two toon tones with a rim against the sun);
		// dark blue at night with a moonlit edge; far ones fade into the haze
		const { cc: dayC, rim, alpha: calpha, ct } = cloudLayer( { dir, camPos: uCamPos, sunDir: uSunDir, sunCol: uSunCol } );
		let cc = dayC;
		const nightC = vec3( 0.05, 0.065, 0.1 ).add( vec3( 0.25, 0.3, 0.42 ).mul( rim.mul( 0.5 ).add( 0.15 ) ).mul( pow( max( dot( dir, uMoonDir ), 0 ), 3 ) ).mul( uMoonLit ) );
		cc = mix( nightC, cc, smoothstep( - 0.03, 0.1, uSunDir.y ) ); // (not uSkyDay: it never quite reaches 0 at night)
		const cloudHaze = smoothstep( 3000, 26000, ct ).mul( 0.85 );
		cc = mix( cc, skyColor( normalize( vec3( dir.x, max( dir.y, 0.02 ).mul( 0.3 ), dir.z ) ) ), cloudHaze );
		// storm clouds: dark and grey, lit from inside by lightning
		cc = mix( cc, vec3( dot( cc, vec3( 0.33 ) ) ).mul( 0.42 ), uDark.mul( 0.9 ) ).add( vec3( 0.6, 0.62, 0.8 ).mul( uFlash ).mul( 0.8 ) );
		sky = mix( sky, cc, calpha );
		// the bolt: a jagged line from under the clouds down to the horizon at its compass angle, in front of them
		const bEl = atan( dir.y, length( dir.xz ) ), bAz = atan( dir.z, dir.x );
		const bu = float( 1 ).sub( bEl.div( uBolt.y ) ); // 0 at its top … 1 at the ground
		const zig = sin( bu.mul( 23 ).add( uBolt.z ) ).add( sin( bu.mul( 57 ).add( uBolt.z.mul( 2 ) ) ).mul( 0.6 ) ).add( sin( bu.mul( 131 ).add( uBolt.z.mul( 3 ) ) ).mul( 0.3 ) ).mul( 0.022 ).mul( bu.add( 0.3 ) );
		const dA = bAz.sub( uBolt.x ).sub( zig ), bd = abs( atan( sin( dA ), cos( dA ) ) ).mul( cos( bEl ) );
		const inBolt = smoothstep( - 0.01, 0.02, bu ).mul( smoothstep( 1.02, 0.98, bu ) );
		const boltLight = vec3( 3.5, 3.5, 4.5 ).mul( smoothstep( 0.003, 0.0008, bd ).add( smoothstep( 0.014, 0.0, bd ).mul( 0.25 ) ) ).mul( inBolt ).mul( uBolt.w );

		// outlines (celpost.js: silhouettes and creases, from the depth and the view normals)
		const { edge, z, nc } = outlineEdge( { depthTex, normalTex, uv, px, near: uNear, far: uFar } );

		const noLine = nc.w; // grass
		const fade = float( 1 ).sub( smoothstep( 25, 110, z ) );
		const line = edge.mul( float( 1 ).sub( noLine ) ).mul( fade ).mul( uOutlines );
		let c = texture( colorTex, uv ).level( 0 ).rgb;
		c = ink( c, line );
		if ( aoMode_ > 0 ) {

			const occ = mix( float( 1 ), aoDenoised.r, uAOStrength.mul( float( 1 ).sub( smoothstep( 60, 180, z ) ) ) );
			if ( aoMode_ === 2 ) return vec4( vec3( select( isSky, float( 1 ), occ ) ), 1 );
			c = c.mul( occ );

		}

		c = c.mul( float( 1 ).sub( uDark.mul( 0.3 ) ) ); // (bad weather: the land dimmer under it)
		// aerial haze: distant land fades to the horizon blue (the layered look of far ranges); thinner with altitude
		const hz = max( z.sub( 40 ), 0 ).div( uHaze ).mul( exp( max( dir.y.mul( z ), 0 ).div( - 900 ) ).mul( 0.6 ).add( 0.4 ) );
		const haze = float( 1 ).sub( exp( hz.negate() ) );
		const hazeCol = skyColor( normalize( vec3( dir.x, max( dir.y, 0.02 ).mul( 0.3 ), dir.z ) ) ).mul( 0.95 );
		c = mix( c, hazeCol, min( haze, 0.97 ) );
		let out = select( isSky, sky, c );

		// height fog over everything (the sky too: 30 km of it toward the horizon); lit toward the sun / moon
		const L = select( isSky, float( 30000 ), z.div( max( dot( dir, uCamFwd ), 0.05 ) ) );
		const fog = float( 1 ).sub( exp( fogTau( uCamPos, dir, L ).negate() ) );
		const toward = pow( max( dot( dir, uSunDir ), 0 ), 6 ).mul( uSkyDay ).mul( 0.8 );
		const fogCol = hazeCol.mul( 1.02 ).add( uSunCol.mul( toward ) ).add( color( 0x8ea4d6 ).mul( pow( max( dot( dir, uMoonDir ), 0 ), 8 ).mul( 0.15 ).mul( uNight ).mul( uMoonLit ) ) );
		out = mix( out, fogCol, fog );
		out = out.add( boltLight.mul( float( 1 ).sub( fog.mul( 0.6 ) ) ).mul( select( isSky, float( 1 ), float( 0 ) ) ) ); // (through the rain's mist)
		// alpha: how open the sky is here (the sun shafts' mask and the flare use it)
		return vec4( out, select( isSky, float( 1 ).sub( calpha ), float( 1 ) ) );

	} )();
	// (NoBlending: an opaque material's alpha is forced to 1 — this one carries how open the sky is)
	const gradeQuads = [ 0, 1, 2 ].map( ( m ) => new THREE.QuadMesh( new THREE.MeshBasicNodeMaterial( { colorNode: gradeNode( m ), blending: THREE.NoBlending } ) ) );

	const godrays = new GodRays( { depthTexture: depthTex, source: gradedRT.texture, width: W, height: H, skyAlpha: true } );
	godrays.enabled = q.get( 'godrays' ) !== '0';
	godrays.distance.value = 70;
	godrays.intensity.value = 2.5;
	godrays.halo.value = 0.55; // (the halo's blur is what whitened the view toward the sun)
	godrays.setSun( new THREE.Vector3( 0, 1, 0 ), [ 0, 0, 0 ] );
	for ( const [ k, u ] of [ [ 'grInt', 'intensity' ], [ 'grHalo', 'halo' ], [ 'grHaloPow', 'haloPower' ], [ 'grDecay', 'decay' ], [ 'grRadius', 'sunRadius' ], [ 'grDist', 'distance' ] ] ) if ( q.has( k ) ) godrays[ u ].value = Number( q.get( k ) );
	let view = num( 'view', 0 ); // 1: the sun-shaft mask

	const exposure = uniform( 1 );
	// looking into the sun: glare — the exposure dips (an eye squinting) as the visible sun nears the middle of the view
	// (uGlare, eased on the CPU from the terrain test: no flicker as leaves cross the disc) — and a lens flare: ghosts
	// along the line from the sun through the middle of the frame, a thin halo ring and a horizontal streak, added
	// after tone mapping, scaled by how much of the sun's disc the depth buffer shows as sky (12 taps)
	const uSunUV = uniform( new THREE.Vector2( - 9, - 9 ) ), uFlare = uniform( 0 ), uGlare = uniform( 0 );
	let flareOn = num( 'flare', 1 ) > 0;
	const ASPECT = vec2( W / H, 1 );
	const flare = Fn( () => {

		let seen = float( 0 ), open = float( 0 );
		for ( let i = 0; i < 12; i ++ ) {

			const a = i / 12 * Math.PI * 2, r = i % 2 ? 0.006 : 0.012;
			const t = uSunUV.add( vec2( Math.cos( a ) * r, Math.sin( a ) * r ).div( ASPECT ) );
			const inside = t.x.greaterThan( 0 ).and( t.x.lessThan( 1 ) ).and( t.y.greaterThan( 0 ) ).and( t.y.lessThan( 1 ) );
			const sa = texture( gradedRT.texture, t ).level( 0 ).a;
			seen = seen.add( select( inside.and( texture( depthTex, t ).level( 0 ).x.greaterThanEqual( 1 ) ), sa.div( 12 ), float( 0 ) ) );
			open = open.add( select( inside, sa, float( 1 ) ).div( 12 ) );

		}

		const p = screenUV.sub( 0.5 ).mul( ASPECT ), sp = uSunUV.sub( 0.5 ).mul( ASPECT );
		let f = vec3( 0 );
		for ( const [ k, r, col, a ] of [ [ 0.32, 0.03, [ 1, 0.8, 0.5 ], 0.13 ], [ - 0.22, 0.045, [ 1, 0.7, 0.35 ], 0.18 ], [ - 0.48, 0.075, [ 0.45, 0.85, 0.5 ], 0.09 ],
			[ - 0.8, 0.13, [ 0.4, 0.6, 1 ], 0.06 ], [ - 1.15, 0.04, [ 1, 0.5, 0.45 ], 0.22 ], [ - 1.55, 0.2, [ 0.55, 0.7, 1 ], 0.045 ] ] ) {

			const d = length( p.sub( sp.mul( k ) ) );
			// a soft disc with a brighter rim
			const disc = smoothstep( r, r * 0.75, d ).mul( 0.6 ).add( smoothstep( r * 0.7, r * 0.95, d ).mul( smoothstep( r * 1.05, r * 0.95, d ) ).mul( 0.5 ) );
			f = f.add( vec3( ...col ).mul( disc.mul( a ) ) );

		}

		const ds = p.sub( sp ), dl = length( ds );
		for ( const [ ch, off ] of [ [ vec3( 1, 0.3, 0.2 ), 0.0 ], [ vec3( 0.3, 1, 0.3 ), 0.008 ], [ vec3( 0.25, 0.35, 1 ), 0.016 ] ] ) f = f.add( ch.mul( exp( pow( dl.sub( 0.3 + off ).div( 0.01 ), 2 ).negate() ).mul( 0.035 ) ) );
		f = f.add( vec3( 0.75, 0.85, 1 ).mul( exp( abs( ds.y ).mul( - 180 ) ).mul( exp( abs( ds.x ).mul( - 3 ) ) ).mul( 0.22 ) ) );
		f = f.add( vec3( 1, 0.9, 0.75 ).mul( exp( dl.mul( - 14 ) ).mul( 0.18 ) ) ); // the glow on the lens around the sun
		return vec4( f.mul( seen ).mul( uFlare ), open );

	} );
	const display = ( src ) => new THREE.QuadMesh( new THREE.MeshBasicNodeMaterial( { colorNode: Fn( () =>
	{

		const fl = flare(); // (rgb: the flare; a: how open the sky is over the sun — a cloud over it, no glare)
		// (celpost.js: tone mapping, saturation, golden hour's warm grade)
		return finalGrade( texture( src, screenUV ).rgb, exposure.mul( float( 1 ).sub( uGlare.mul( fl.a ).mul( 0.35 ) ) ), uGolden ).add( fl.rgb );

	} )() } ) );
	const quads = { plain: display( gradedRT.texture ), shafts: display( godrays.output ),
		mask: new THREE.QuadMesh( new THREE.MeshBasicNodeMaterial( { colorNode: vec3( texture( godrays.maskTarget.texture, screenUV ).r ) } ) ) };

	// ---------------------------------------------------------------- lighting by time of day
	// the clock runs: stopped, normal (a day in 24 minutes: a game hour a minute) or fast (a day in 4 minutes); T steps
	const SPEEDS = [ { rate: 0, glyph: '❚❚', name: 'stopped' }, { rate: 1 / 60, glyph: '▶', name: 'normal' }, { rate: 0.1, glyph: '▶▶', name: 'fast' } ];
	let hour = cfg.time, speed = THREE.MathUtils.clamp( Math.round( num( 'speed', 1 ) ), 0, 2 );
	// days pass when the clock goes past midnight (time running, or [ ]); M / N: a day on / back
	let day = 0;
	const moon0 = num( 'moon', 0.45 ); // the moon's age at the start (0.45: waxing, nearly full)
	const moonAge = ( d = day, h = hour ) => ( ( ( moon0 + ( d + ( h - START_HOUR ) / 24 ) / LUNAR ) % 1 ) + 1 ) % 1;

	// ---------------------------------------------------------------- the shared simulation
	// the clock (time of day, days) and the crates and balls: one player's machine runs it (session.js chooses), the
	// others apply its snapshots. Solo: mine, always. Its ground: the world's terrain, trunks and rocks
	loading( 'loading physics', 0.9 );
	// (grassAt: the meadows' grass, from the seed — the same on every machine: it slows a rolling ball)
	const ground = { heightAt: world.heightAt, trunks: world.colliders, sea: SEA, grassAt: ( x, z ) => world.bioAt( x, z, 2 ) };
	// (the clock carries the fog and the cloud cover too: cheats change them for everyone; cover null: the weather's)
	const sim = await createSim( { physics: true, ground, clock: { hour: cfg.time, day: 0, rate: SPEEDS[ speed ].rate, scrub: 0, fog: q.has( 'fog' ) ? fogIndex : null, cover: q.has( 'cover' ) ? num( 'cover', 0.5 ) : null } } );
	sim.prediction = q.get( 'predict' ) !== '0'; // (predict=0: my pushes wait for whoever runs the world — to compare)
	// the creatures (sim/npcs.js: whoever runs the world runs them, on paths found over the ground: pathfind.js) — slimes,
	// coloured by where they came from: snowy heights, desert, rock, forest, meadow. URL mobs=0: none
	const kindAt = ( x, z ) => {

		if ( world.heightAt( x, z ) > SNOW - 40 ) return 4;
		const dry = world.bioAt( x, z, 0 ), tree = world.bioAt( x, z, 1 ), grass = world.bioAt( x, z, 2 ), rock = world.bioAt( x, z, 3 );
		return dry > 0.5 ? 2 : rock > Math.max( tree, grass ) ? 3 : tree > grass ? 1 : 0;

	};
	// what players change in the world (worldstate.js): buildings (building.js: the rules), trees and rocks cut down
	// (world.nodes). Trees, rocks, bushes and lanterns stand in a building's way unless cut (their collider off)
	const obstacleGrid = new Map(), OB = 8;
	for ( const c of world.colliders ) { const k = ( Math.floor( c[ 0 ] / OB ) + 4096 ) * 8192 + Math.floor( c[ 1 ] / OB ) + 4096; if ( ! obstacleGrid.has( k ) ) obstacleGrid.set( k, [] ); obstacleGrid.get( k ).push( c ); }
	const obstaclesNear = ( x, z, r ) => {

		const out = [], R = r + 8;
		for ( let i = Math.floor( ( x - R ) / OB ); i <= Math.floor( ( x + R ) / OB ); i ++ ) for ( let j = Math.floor( ( z - R ) / OB ); j <= Math.floor( ( z + R ) / OB ); j ++ ) {

			for ( const c of obstacleGrid.get( ( i + 4096 ) * 8192 + j + 4096 ) ?? [] ) if ( ! c.off && Math.hypot( c[ 0 ] - x, c[ 1 ] - z ) < r + c[ 2 ] ) out.push( c );

		}
		return out;

	};
	const layout = createLayout( { heightAt: world.heightAt, sea: SEA, spawn: world.spawn, obstaclesNear } );
	const ws = sim.world = createWorldState( { layout, node: ( key ) => world.nodes.get( key ) ?? null } );
	const pf = createPathfinder( { heightAt: world.heightAt, colliders: world.colliders, sea: SEA, nav: ( x, z, h ) => layout.navAt( x, z, h ), cross: ( x0, z0, x1, z1, y ) => layout.crosses( x0, z0, x1, z1, y ) } );
	// (the creatures and buildings: the nearest wall, doorway or foundation to attack when walled out; damage to it; no
	// spawning within 30 m of a foundation)
	const raidable = new Set( [ 'wall', 'doorway', 'window', 'door', 'foundation', 'stairs' ] );
	const pieces = {
		near: ( x, z, r ) => {

			let best = null, bd = Infinity;
			for ( const p of layout.near( x, z, r + 2 ) ) {

				if ( ! raidable.has( p.type ) ) continue;
				const d = layout.distTo( p, x, z );
				if ( d < r && d < bd ) { bd = d; best = p; }

			}
			return best && { id: best.id, x: best.x, z: best.z };

		},
		hurt: ( id, dmg ) => { if ( ws.hurtPiece( id, dmg, sim.tick ) ) sim.structureChanged = true; },
		base: ( x, z ) => layout.near( x, z, 30 ).some( ( p ) => p.type === 'foundation' )
	};
	sim.npcs = createNpcs( { heightAt: world.heightAt, pathfinder: pf, kindAt,
		isNight: () => sim.clock.hour < 5.5 || sim.clock.hour > 19.5, spawn: world.spawn, pieces } );
	sim.npcs.enabled = q.get( 'mobs' ) !== '0';
	let npcView = [];
	let coop = null;
	// voice chat (voice.js): over the players' connections, when the host turned it on (session.config.voice); my
	// microphone push-to-talk (T, or the 🎤 button), open, or off — Settings → Game
	let voice = null;
	const VOICE_VOLS = [ 0, 0.5, 1, 1.5 ];
	let micInput = [ 'ptt', 'open', 'off' ].includes( q.get( 'mic' ) ) ? q.get( 'mic' ) : 'ptt', voiceVol = VOICE_VOLS[ THREE.MathUtils.clamp( num( 'voiceVol', 2 ), 0, 3 ) ];
	const ui = createSessionUI( { voice: () => voice, onNotice: ( t ) => chat.system( t ), onOpen: () => openToFriends(), onPanel: () => ( menu.isOpen && menu.page === 'players' ? menu.close() : openMenu( 'players' ) ) } );
	// chat: while its line is open, the keys are for typing (she stops where she is); after, back to walking. A line
	// starting with ! is a command (below: !help)
	let onCommand = null, onConfig = null;
	const chat = createChat( { name, onCommand: ( t ) => onCommand?.( t ), onOpenChange: ( typing ) => {

		player.keys.clear();
		if ( ! typing && ! touch && ! document.pointerLockElement ) canvas.requestPointerLock()?.catch?.( () => {} );

	} } );
	const attach = ( s ) => {

		session = s;
		coop = connect( s, sim );
		voice?.close();
		voice = createVoice( { transport: s.t, session: s, players: coop.players } );
		voice.input = micInput; voice.volume = voiceVol;
		ui.attach( s );
		chat.attach( s );
		s.on( 'config', () => onConfig?.() ); // (cheats allowed or not)
		if ( q.has( 'netlog' ) ) s.on( 'authority', ( a ) => console.log( '[net] world run by', a.id === s.me ? 'me' : s.member( a.id )?.name ?? 'nobody', 'term', a.term ) );

	};

	if ( ! session || session.isOwner ) startingBodies( sim, ground, world.spawn );
	// the save (save.js, in the browser's own files): the world as its owner left it — the clock, the buildings, the
	// trees and rocks still cut. Only the owner's counts (a guest gets the world from them)
	const saves = createSaves();
	const owner = () => ! session || session.isOwner;
	// (its files: the slot chosen on the title screen — a guest's, and the saves from before slots: the seed)
	slot = ( owner() && ( slot ?? q.get( 'slot' ) ) ) || String( seed );
	if ( ! SLOT_RE.test( slot ) ) slot = String( seed );
	if ( owner() && q.get( 'load' ) !== '0' ) {

		const w = await saves.read( 'world-' + slot );
		if ( w?.name && ! worldName ) worldName = w.name;
		if ( w?.ws ) {

			if ( Number.isFinite( w.clock?.hour ) ) sim.clock.hour = w.clock.hour;
			if ( Number.isFinite( w.clock?.day ) ) sim.clock.day = w.clock.day;
			ws.load( w.ws, sim.tick );
			console.log( `[save] world ${ seed } loaded: ${ ws.pieces.size } pieces, ${ ws.cut.size } trees and rocks cut, day ${ sim.clock.day + 1 }` );

		}

	}
	if ( welcomeSnap ) sim.apply( welcomeSnap, performance.now(), true );
	if ( session ) attach( session ); else sim.start( null );
	// a solo world opened to friends (Baldur's Gate style): a session hosted now, with this world as it is; voice chat
	// as last chosen on the title screen
	const hostVoice = () => { try { return JSON.parse( saved( 'world' ) )?.voice ?? 'proximity'; } catch { return 'proximity'; } };
	const openToFriends = async () => {

		const s = await Session.host( { transport: new NetlibTransport(), name, look: loadLook(), seed, config: { physics: true, cheats: soloCheats, voice: hostVoice() } } );
		sim.stop(); // (the session decides who runs it: me, as soon as I'm ready — at once)
		attach( s );
		s.setReady();
		ui.toast( `Open to friends: code ${ s.code }` );
		menu.setRestart( { text: 'Applies the next time you start or join a game.' } );
		return s;

	};
	// something done to the shared world (whoever runs it does it); the clock: cheats (!commands), the sim checks too
	const act = ( a ) => ( coop ? coop.act( a ) : sim.act( 'me', a, { ownerId: 'me' } ) );
	const timeAct = ( a ) => act( { type: 'time', ...a } );
	const speedOf = ( rate ) => SPEEDS.reduce( ( b, s, i ) => ( Math.abs( s.rate - rate ) < Math.abs( SPEEDS[ b ].rate - rate ) ? i : b ), 0 );
	bodiesView = createBodiesView( scene, sim );
	// a barrel broken (by anyone: sim.js 'break'): its pieces, here
	const debris = createDebris( scene, world.heightAt );
	sim.onBreak = ( e ) => debris.breakBarrel( e, e.dir );
	// the inventory (what I carry: inventory.js), the trees and rocks as cut (harvest.js), building (build-view.js)
	const inv = createInventory();
	// (something that stood in the way gone or back — a tree, a rock: the movers, the shared physics and the creatures'
	// paths take it in)
	const obstacleChanged = ( x, z, r = 1 ) => {

		for ( const [ dx, dz ] of [ [ - r, - r ], [ r, - r ], [ - r, r ], [ r, r ] ] ) { mover?.refresh( x + dx, z + dz ); sim.physics?.refresh( x + dx, z + dz ); }
		pf.invalidate( x, z, r + 1 );

	};
	const harvest = createHarvest( { scene, world, ws, onObstacle: obstacleChanged } );
	const bv = createBuildView( { scene, layout, ws, inv } );
	// a piece's solid boxes for my movement: walls and the like whole; a foundation only below its top (walked onto
	// from low ground; its top and a floor's are surfaces: groundAt), stairs not at all (a ramp: groundAt)
	const moverBoxes = ( p ) => {

		if ( p.type === 'stairs' ) return [];
		if ( p.type === 'foundation' ) { const b = p.b ?? p.y - 1, h = ( p.y - 0.4 - b ) / 2; return h > 0.03 ? [ { c: [ p.x, b + h, p.z ], h: [ 2, h, 2 ], q: quatOf( { rot: p.rot } ) } ] : []; }
		return boxesOf( p ).map( ( b ) => ( { c: b.c, h: b.h, q: quatOf( b ) } ) );

	};
	const piecesChanged = ( { added, removed } ) => {

		// (no grass through a foundation: the world's grass mask)
		// (no rain under a roof or a floor, nor through a foundation: rain.js)
		if ( added.length || removed.length ) rain.setCover( [ ...ws.pieces.values() ].filter( ( p ) => p.type === 'foundation' || p.type === 'floor' || p.type === 'flatroof' || p.type === 'roof' )
			.map( ( p ) => p.type === 'roof' ? { x: p.x, z: p.z, rot: p.rot, hx: 2.1, hz: 2.1, y: p.y + 0.1 - 0.05 * ROOF_RISE, rise: ROOF_RISE / 4 } : { x: p.x, z: p.z, rot: p.rot, hx: 2, hz: 2, y: p.y + ( p.type === 'flatroof' ? FLAT_T : 0 ) } ) );
		if ( [ ...added, ...removed ].some( ( p ) => p.type === 'foundation' ) ) world.coverGrass( [ ...ws.pieces.values() ].filter( ( p ) => p.type === 'foundation' ).map( ( p ) => ( { x: p.x, z: p.z, rot: p.rot, hx: 2, hz: 2 } ) ) );

		for ( const p of removed ) { mover?.removeStatic( 'piece-' + p.id ); sim.physics?.removeStatic( 'piece-' + p.id ); pf.invalidate( p.x, p.z, 4 ); }
		for ( const p of added ) {

			mover?.addStatic( 'piece-' + p.id, moverBoxes( p ) );
			sim.physics?.addStatic( 'piece-' + p.id, boxesOf( p ).map( ( b ) => ( { c: b.c, h: b.h, q: quatOf( b ) } ) ) );
			pf.invalidate( p.x, p.z, 4 );

		}

	};
	// what I cut off a tree or rock: my share of its logs or stone, as my blows land (the last blow fells it: the
	// world's runner decides)
	const HARVEST_DMG = { tree: { fists: 5, sword: 12, greatsword: 18 }, rock: { fists: 3, sword: 6, greatsword: 16 } };
	const ITEM_OF = { tree: 'log', rock: 'stone' };
	const mine = new Map(); // key → { d: damage I did, g: items I got }
	harvest.onGrow = ( key ) => mine.delete( key );
	const hitNode = ( x, y, z, yaw, w, combo = 0 ) => {

		const n = harvest.target( x, y, z, yaw, REACH[ w ] + 0.4 );
		if ( ! n || ws.cut.has( n.key ) ) return false;
		const dmg = Math.round( HARVEST_DMG[ n.kind ][ w ] * ( combo === 2 ? 1.3 : 1 ) ), fx = Math.sin( yaw ), fz = Math.cos( yaw );
		act( { type: 'harvest', key: n.key, dmg, dir: [ + fx.toFixed( 3 ), + fz.toFixed( 3 ) ] } );
		const share = mine.get( n.key ) ?? { d: 0, g: 0 };
		share.d += dmg;
		const total = Math.min( n.yield, Math.floor( share.d / n.hp * n.yield + 1e-9 ) );
		if ( total > share.g ) { inv.add( ITEM_OF[ n.kind ], total - share.g ); share.g = total; }
		mine.set( n.key, share );
		// (chips from where the blow lands: the trunk's or rock's side toward her, about chest high)
		const dx = n.x - x, dz = n.z - z, d = Math.hypot( dx, dz ) || 1, k = Math.max( 0, d - n.r ) / d;
		harvest.chips( x + dx * k, Math.max( y + 1.1, n.kind === 'rock' ? n.y + n.s * 0.3 : y + 1.1 ), z + dz * k, n.kind === 'rock' ? 'stone' : 'wood', n.kind === 'rock' ? 5 : 6, 0.1, 2.6 );
		return true;

	};
	// what comes back to me from the world's runner: a piece it wouldn't build (paid for: given back), pieces I took down
	let seenRefund = 0;
	const takeRefunds = () => {

		for ( const e of ws.events ) {

			if ( e.n <= seenRefund ) continue;
			seenRefund = e.n;
			if ( e.k === 'refund' && e.to === myId() ) for ( const [ k, n ] of Object.entries( e.items ?? {} ) ) inv.add( k, n );

		}

	};
	// the first tree or rock cut in a session made a frame or two of ~60 ms (the meshlet pipeline's code for a mesh that
	// changed, first run): done once at the start instead — a far tree and rock hidden for a few frames, then back,
	// and a few chips thrown far away
	let warmFrame = 0;
	const warming = [];
	const warmCutting = () => {

		if ( warmFrame > 12 ) return;
		warmFrame ++;
		if ( warmFrame === 4 ) {

			for ( const kind of [ 'tree', 'rock' ] ) {

				let far = null;
				for ( const n of world.nodes.values() ) if ( n.kind === kind && ! ws.cut.has( n.key ) && Math.hypot( n.x - player.x, n.z - player.z ) > 400 ) { far = n; break; }
				if ( far && world.setNodeGone( far.key, true ) ) warming.push( far.key );

			}
			for ( const k of [ 'wood', 'stone', 'bark' ] ) harvest.chips( player.x + 3000, - 500, player.z, k, 2 );

		}
		if ( warmFrame === 9 ) for ( const key of warming ) if ( ! ws.cut.has( key ) ) world.setNodeGone( key, false );

	};
	// (a guest: the events already in the welcome's state are from before me)
	for ( const e of ws.events ) seenRefund = Math.max( seenRefund, e.n );
	harvest.skipEvents();
	// a greatsword slam's release of force (anyone's): the shockwave, the dust, the camera shaken nearby
	const slamFx = createSlamFx( scene, world.heightAt );
	const fireflies = createFireflies( scene, world );
	const slamBurst = ( x, z ) => slamFx.burst( x, z, [ camera.position.x, camera.position.y, camera.position.z ] );
	// a training dummy (a punching bag) by the crates ahead of the spawn: the same place for everyone
	dummies = createDummies( scene, world.heightAt, [ { x: world.spawn.x + 2.6, z: world.spawn.z - 7.5 } ] );
	slimes = createSlimes( scene, world.heightAt );
	// weather: how cloudy, drifting between clear spells and broken-to-heavy cloud over tens of minutes (two slow
	// waves; faster while time runs), and thinner at night — mostly clear skies for the stars. cover= fixes it
	leafLight.value = num( 'leafLight', leafLight.value );
	const weather0 = worldWeather( seed, num( 'weather', 0 ) ); // (each world its own weather: environment.js)
	// fronts now and then (environment.js weatherAt): the cloud thickening to overcast, rain, at worst a thunderstorm —
	// the light dimmed and greyed, the grass blown hard, a mist, lightning. The same for everyone (the shared clock), or
	// fixed by the !weather cheat (sim.clock.weather). What's drawn eases toward it (a fixed change rolls in over seconds)
	const nightAt = ( h ) => 1 - THREE.MathUtils.smoothstep( sunAt( h ).dir.y, - 0.1, 0.05 );
	const naturalWeather = ( d, h ) => weatherAt( d * 24 + h, { offset: weather0, night: nightAt( h ) } );
	const weatherNow = () => {

		const fixed = FIXED[ sim.clock.weather ];
		if ( fixed ) return fixed;
		const W = naturalWeather( day, hour );
		return sim.clock.cover != null ? { ...W, clouds: sim.clock.cover } : W;

	};
	const shown = { ...weatherNow(), fog: 0 };
	let bolt = null;
	const rain = createRain( scene );
	const updateWeather = ( dt = 0 ) => {

		const W = weatherNow(), k = dt === 0 ? 1 : 1 - Math.exp( - dt / 2.5 );
		for ( const key of [ 'clouds', 'rain', 'storm', 'wind' ] ) shown[ key ] += ( W[ key ] - shown[ key ] ) * k;
		cloudCover.value = shown.clouds;
		uDark.value = 0.4 * THREE.MathUtils.smoothstep( shown.clouds, 0.7, 1 ) + 0.28 * shown.rain + 0.2 * shown.storm;
		windStrength.value = shown.wind;
		windPhase.value += dt * 1.6 * ( 1 + 1.6 * Math.max( 0, shown.wind - 0.15 ) );
		// rain mist: the far hills fading
		// and fog: the !fog cheat's, else the morning's own (environment.js fogAt: a low valley fog, thinning and lifting
		// as it burns off)
		const fixedFog = sim.clock.fog != null;
		shown.fog += ( ( fixedFog ? 0 : fogAt( day, hour, { offset: weather0 } ) ) - shown.fog ) * k;
		const lift = THREE.MathUtils.smoothstep( hour, 7, 10.5 );
		// (a layer over the ground where the player is: the valley floor in it, the hilltops above; as it burns off it
		// thins and rises a little before it goes)
		const floor = world.heightAt( camera.position.x, camera.position.z );
		const morning = { density: 0.022 * shown.fog ** 1.5, base: floor + 4 + 8 * lift, falloff: 9 + 5 * lift };
		const f = fixedFog ? FOGS[ fogIndex ] : morning, m = shown.rain;
		const mist = 0.0016 * m;
		uFogDensity.value = Math.max( f.density, mist );
		uFogBase.value = f.density > mist ? f.base : 60; uFogFalloff.value = f.density > mist ? f.falloff : 400;
		// lightning
		bolt = lightningAt( Date.now() / 1000, shown.storm );
		const near = bolt ? 0.35 + 0.65 * THREE.MathUtils.clamp( 1 - bolt.distance / 4400, 0, 1 ) : 0;
		uFlash.value = bolt ? flashOf( bolt.age ) * near * 0.6 : 0;
		uBolt.value.set( bolt?.az ?? 0, bolt?.el ?? 0.3, bolt?.seed ?? 0, bolt ? flashOf( bolt.age ) * near : 0 );

	};
	updateWeather();
	// the world's time and weather for game code (environment.js: env, window.env)
	attachEnvironment( {
		hour: () => hour, day: () => day,
		sunHeight: ( d, h ) => sunAt( h ).dir.y,
		moonAge, phaseName, moonLit: moonLitFraction, moonHeight: ( d, h, age ) => moonAt( h, age ).dir.y,
		weather: weatherNow, natural: naturalWeather,
		lightning: () => bolt,
		fog: () => sim.clock.fog != null ? [ 0, 0.3, 0.6, 1 ][ sim.clock.fog ] ?? 0 : fogAt( day, hour, { offset: weather0 } ),
		naturalFog: ( d, h ) => fogAt( d, h, { offset: weather0 } ),
		runsWorld: () => sim.running
	} );
	window.env = env;

	// is the sun / moon above the hills, seen from the eye? The steepest terrain slope along its compass direction
	// (out to the map's edge, where hills ring it 30 m high) against its elevation; soft over its disc (~0.03 rad).
	// The shadow map covers 70 m around the player only: without this, a sun set behind the far ridge still lit the
	// valley, and its halo over the ridge still drew shafts ('light through the land')
	const bodyVisible = ( dir, eye ) => {

		const l = Math.hypot( dir.x, dir.z );
		if ( l < 1e-3 ) return dir.y > 0 ? 1 : 0;
		const dx = dir.x / l, dz = dir.z / l;
		let slope = - Infinity;
		for ( let t = 4; t < world.outer / 2; t *= 1.04 ) {

			const x = eye.x + dx * t, z = eye.z + dz * t;
			if ( Math.max( Math.abs( x ), Math.abs( z ) ) > world.outer / 2 ) break;
			slope = Math.max( slope, ( world.heightAt( x, z ) - eye.y ) / t );

		}

		return THREE.MathUtils.smoothstep( Math.atan2( dir.y, l ) - Math.atan( slope ), - 0.025, 0.035 );

	};

	const hemi = scene.children.find( ( o ) => o.isHemisphereLight );
	const SKY_ZEN_NIGHT = new THREE.Color( 0x0b1730 ), SKY_ZEN_DAY = new THREE.Color( 0x3f86d6 ), SKY_HOR_NIGHT = new THREE.Color( 0x1c2a44 ), SKY_HOR_DAY = new THREE.Color( 0xcfe6f2 ), SKY_HOR_GOLD = new THREE.Color( 0xf3c08a );
	const HEMI_SKY = hemi.color.clone(), HEMI_GROUND = hemi.groundColor.clone(), GOLD_SKY = new THREE.Color( 0xffc89a ), GOLD_GROUND = new THREE.Color( 0x8a6a40 );
	let sunVis = - 1, moonVis = - 1, keyBody = 'sun';
	const applySun = ( dt = 0 ) => {

		const age = moonAge();
		const s = sunAt( hour ), m = moonAt( hour, age );
		uMoonAge.value = age;
		uMoonLit.value = moonLight( age );
		const ease = ( v, target ) => ( v < 0 || dt === 0 ? target : v + ( target - v ) * Math.min( 1, dt * 8 ) );
		sunVis = ease( sunVis, bodyVisible( s.dir, camera.position ) );
		moonVis = ease( moonVis, bodyVisible( m.dir, camera.position ) );
		uSunDir.value.copy( s.dir );
		uSunCol.value.copy( s.col );
		uMoonDir.value.copy( m.dir );
		uSkyDay.value = THREE.MathUtils.smoothstep( s.dir.y, - 0.12, 0.08 );
		uNight.value = 1 - THREE.MathUtils.smoothstep( s.dir.y, - 0.1, 0.02 );
		// one shadowed light, the brighter of sun and moon (by elevation); they trade at dusk and dawn, when both are
		// faint. The hills shade it per pixel (world.js terrain shadow, the whole map); the shafts are drawn from the
		// eye, so they fade with what the eye sees of the sun or moon past the hills
		const sunC = s.strength, moonC = m.strength * uNight.value;
		const k = sunC >= moonC ? s : m, c = Math.max( sunC, moonC ), vis = k === s ? sunVis : moonVis;
		keyBody = k === s ? 'sun' : 'moon';
		sunDirUniform.value.copy( k.dir );
		sun.color.copy( k.col );
		sun.intensity = c * ( 1 - 0.75 * uDark.value );
		sunColorUniform.value.copy( k.col ).multiplyScalar( Math.min( 1, c / 1.2 ) ); // rim light
		hemi.intensity = ( 0.25 + 1.1 * uSkyDay.value ) * ( 1 - 0.5 * uDark.value ) + 1.6 * uFlash.value;
		// golden hour: the sky fill peach above and warm below
		uGolden.value = s.golden * ( keyBody === 'sun' ? 1 : 0 );
		hemi.color.copy( HEMI_SKY ).lerp( GOLD_SKY, uGolden.value * 0.6 );
		// what the water reflects: the sky's zenith and horizon as painted (skyColor), the horizon warmed at golden hour
		skyZenithUniform.value.copy( SKY_ZEN_NIGHT ).lerp( SKY_ZEN_DAY, uSkyDay.value );
		skyHorizonUniform.value.copy( SKY_HOR_NIGHT ).lerp( SKY_HOR_DAY, uSkyDay.value ).lerp( SKY_HOR_GOLD, uGolden.value * 0.5 );
		hemi.groundColor.copy( HEMI_GROUND ).lerp( GOLD_GROUND, uGolden.value * 0.5 );
		// shafts from whichever lights the scene; the moon's boosted (its light is faint, its shafts are the point)
		const e = c * vis * ( k === s ? 1 : 3 ) * ( 1 - uDark.value );
		godrays.setSun( k.dir, [ k.col.r * e, k.col.g * e, k.col.b * e ] );
		exposure.value = 1 + 1.5 * ( 1 - uSkyDay.value );

	};

	// shadow map around the player, snapped to its texels (no shimmer while walking)
	const lightView = new THREE.Matrix4(), lightInv = new THREE.Matrix4(), tmp = new THREE.Vector3();
	const placeSun = ( center ) => {

		lightView.lookAt( new THREE.Vector3(), sunDirUniform.value.clone().negate(), new THREE.Vector3( 0, 1, 0 ) );
		lightInv.copy( lightView ).invert();
		tmp.copy( center ).applyMatrix4( lightInv );
		const texel = ( sun.shadow.camera.right - sun.shadow.camera.left ) / sun.shadow.mapSize.x;
		tmp.x = Math.round( tmp.x / texel ) * texel; tmp.y = Math.round( tmp.y / texel ) * texel;
		tmp.applyMatrix4( lightView );
		sun.target.position.copy( tmp );
		sun.position.copy( tmp ).addScaledVector( sunDirUniform.value, 200 );
		sun.target.updateMatrixWorld();

	};

	// ---------------------------------------------------------------- player
	const player = { x: world.spawn.x, z: world.spawn.z, y: 0, vy: 0, yaw: world.spawn.yaw, pitch: 0.05, fly: false, keys: new Set(), onGround: true, swim: false, crouchK: 0,
		// the moves (character.js poses them): crouch (C held, or the touch button), a dodge roll (Z: s left of it,
		// its direction), punches (left click: s since it began, which fist), a block (right button held)
		act: { crouch: false, crouchToggle: false, roll: 0, rollT: 0.62, rx: 0, rz: 0, punch: - 1, punchT: 0.36, side: 1, block: false, stun: 0,
			weapon: 'fists', combo: 0, strike: - 1, hit: - 1, lastAttack: - 9, plunge: - 1, plRate: 0, plState: null, plT: null, slam: 0, climb: 0, climbPitch: 0, climbT: 0, down: 0, downT: 0, dieV: 0, sit: 0, sitT: 0 }, airT: 0, climb: null, peakY: null };
	// swimming: in water deeper than this (m), she floats there (her feet this far down), not wading
	const SWIM_DEPTH = 1.3;
	const STUN = 1.0; // (s: after a hard landing)
	// hit points and stamina (vitals.js); a fall from higher than FALL_SAFE m hurts, FALL_DMG a metre past it
	const vitals = createVitals();
	const FALL_SAFE = 6, FALL_DMG = 6;
	// (players side by side at the spawn: by when they joined)
	player.x += 1.4 * ( session?.member( session.me )?.order ?? 0 );
	if ( q.has( 'pos' ) ) { const [ x, z ] = q.get( 'pos' ).split( ',' ).map( Number ); player.x = x; player.z = z; }
	player.yaw = num( 'yaw', player.yaw ); player.pitch = num( 'pitch', player.pitch );
	// the ground under the player: the terrain (in deeper water: wading at the surface), or a bridge's deck when the
	// player is on it or above it (a step's height below it counts: up a ramp) — not when wading under its arches
	// …or what's built there: a foundation's or floor's top, stairs (building.js surfaceAt: the highest no more than a
	// step above her — under an upper floor she stays on the one below)
	const groundAt = ( x, z, y = Infinity ) => {

		const g = Math.max( world.heightAt( x, z ), SEA - SWIM_DEPTH ), d = world.deckAt( x, z ), r = d > g && y > d - 0.7 ? d : g;
		const b = layout.surfaceAt( x, z, y );
		return b > r ? b : r;

	};
	player.y = groundAt( player.x, player.z );
	if ( q.has( 'y' ) ) { player.fly = true; player.y += num( 'y', 0 ); }
	// ---- saving (save.js): the world (its owner: soon after a change, and every 30 s) and me in it (everyone: what I
	// carry, where I stand), also when the tab is hidden or closed. URL load=0: start without them
	let playerDirty = false, saveT = 0, lastSave = 0, worldSeen = ws.version, worldChangedAt = - 1;
	const playerSave = q.get( 'load' ) !== '0' ? await saves.read( 'player-' + slot ) : null;
	if ( playerSave ) {

		inv.load( playerSave.inv );
		const P = playerSave.pos;
		if ( P && Number.isFinite( P.x ) && Number.isFinite( P.z ) && ! q.has( 'pos' ) && Math.abs( P.x ) < world.half - 10 && Math.abs( P.z ) < world.half - 10 ) {

			player.x = P.x; player.z = P.z; player.y = groundAt( P.x, P.z, Number.isFinite( P.y ) ? P.y + 0.1 : Infinity );
			if ( Number.isFinite( P.yaw ) ) player.yaw = P.yaw;

		}

	}
	const saveNow = async () => {

		const now = Date.now(), jobs = [ saves.write( 'player-' + slot, { v: 1, savedAt: now, inv: inv.toJSON(), pos: { x: + player.x.toFixed( 2 ), y: + player.y.toFixed( 2 ), z: + player.z.toFixed( 2 ), yaw: + player.yaw.toFixed( 3 ) } } ) ];
		if ( owner() ) jobs.push( saves.write( 'world-' + slot, { v: 1, name: worldName || `World ${ seed }`, seed, savedAt: now, clock: { hour: sim.clock.hour, day: sim.clock.day }, ws: ws.save( sim.tick ) } ) );
		playerDirty = false;
		return ( await Promise.all( jobs ) ).every( Boolean );

	};
	const saveTick = ( dt ) => {

		saveT += dt;
		if ( ws.version !== worldSeen ) { worldSeen = ws.version; worldChangedAt = saveT; }
		const changed = ( owner() && worldChangedAt >= 0 && saveT - worldChangedAt > 4 ) || ( playerDirty && saveT - lastSave > 8 );
		if ( changed || saveT - lastSave > 30 ) { lastSave = saveT; worldChangedAt = - 1; saveNow(); }

	};
	document.addEventListener( 'visibilitychange', () => { if ( document.visibilityState === 'hidden' ) saveNow(); } );
	window.addEventListener( 'pagehide', () => { saveNow(); } );
	const RADIUS = 0.35;
	// her movement: Rapier's character controller (mover.js), once loaded (the shared world loaded Rapier already);
	// until then (or if it fails) the old way: pushed out of circles (collide)
	let mover = null;
	createMover( { heightAt: world.heightAt, obstacles: world.colliders, radius: RADIUS } ).then( ( m ) => {

		mover = m;
		for ( const p of ws.pieces.values() ) mover.addStatic( 'piece-' + p.id, moverBoxes( p ) ); // (what's built already)

	}, ( e ) => console.warn( 'mover:', e ) );
	// shoves (shove.js): other players running into me, crates and balls coming at me, as I see them
	const shoves = createShoves( { radius: RADIUS } );
	const shoveStep = ( dt, mx, mz ) => {

		const others = [];
		for ( const [ id, p ] of coop?.players ?? [] ) if ( p.pose && ! p.left ) others.push( { id, x: p.pose.x, y: p.pose.y, z: p.pose.z, fly: !! p.pose.fly } );
		const bodies = [];
		for ( const b of sim.bodies.values() ) {

			const s = sim.where( b );
			bodies.push( { x: s[ 0 ], y: s[ 1 ], z: s[ 2 ], vx: s[ 7 ], vz: s[ 9 ], r: b.desc.shape === 'box' ? b.desc.size[ 0 ] * 0.6 : b.desc.size[ 0 ], mass: b.desc.mass } );

		}
		return shoves.update( dt, { x: player.x, y: player.y, z: player.z, vx: mx / dt, vz: mz / dt, fly: player.fly || player.swim }, others, bodies );

	};

	// what she can bump into, besides the trees and rocks: the crates and balls as I see them, the dummies
	const placeThings = () => {

		for ( const b of sim.bodies.values() ) mover.setThing( 'body-' + b.id, b.desc, sim.where( b ) );
		for ( const d of dummies?.list ?? [] ) mover.setThing( d.key, { shape: 'cylinder', size: [ d.radius, d.height ] }, [ d.x, d.y + d.height / 2, d.z ] );
		// the other players, where I see them (solid: mover.js; not while they or I fly)
		if ( ! player.fly ) for ( const [ id, p ] of coop?.players ?? [] ) if ( p.pose && ! p.left && ! p.pose.fly ) mover.setPlayer( 'player-' + id, p.pose.x, p.pose.y, p.pose.z );

	};
	let EYE = hero ? hero.eyeHeight : 1.65;
	// the camera: third person (behind her, orbiting with the mouse, pulled in where the ground is in the way) or
	// first person (her eyes; she's then seen only by her shadow). V switches; URL cam=1 starts in first person
	let thirdPerson = hero !== null && q.get( 'cam' ) !== '1', camDist = 3.6, frameDt = 1 / 60, camLift = 0, camClose = 0, camShoulder = 0, camIn = 0;
	const CAM_DIST = 3.8, CAM_TILT = 0.2;
	const eyeAt = new THREE.Vector3(), eyeOff = new THREE.Vector3(), tmpV = new THREE.Vector3(); // (first person: frame())
	let CAM_HEIGHT = hero ? hero.eyeHeight + 0.05 : 1.5; // (looking a little down on her, over the grass)
	const setView = ( third ) => { thirdPerson = third && hero !== null; hero?.setFirstPerson( ! thirdPerson ); };
	setView( thirdPerson );
	hero?.setYaw( player.yaw + Math.PI ); // (facing where the camera looks)
	// swap the character for another VRM (a URL: a file in models/, or a dropped file's object URL); the camera
	// fits the new one's eyes. Resolves to whether it worked
	const setCharacter = async ( url, opts = {} ) => {

		const next = await loadCharacter( url, renderer, { light: sun, toon, ...heroLights, ...opts } ).catch( ( e ) => { console.warn( 'character:', e ); return null; } );
		if ( ! next ) return false;
		const third = hero === null || thirdPerson;
		hero?.dispose();
		hero = next;
		scene.add( hero.object );
		if ( creator ) creator.setAppearance( createAppearance( hero ) ); else creator = createCreator( { appearance: createAppearance( hero ), ...creatorOpts } );
		EYE = hero.eyeHeight; CAM_HEIGHT = hero.eyeHeight + 0.05;
		setView( third );
		hero.setYaw( player.yaw + Math.PI );
		return true;

	};
	window.addEventListener( 'dragover', ( e ) => e.preventDefault() );
	window.addEventListener( 'drop', async ( e ) => {

		e.preventDefault();
		const file = [ ...e.dataTransfer.files ].find( ( f ) => /\.vrm$/i.test( f.name ) );
		if ( ! file ) return;
		const url = URL.createObjectURL( file );
		const ok = await setCharacter( url, { moves: here + 'anims/female.json' } );
		URL.revokeObjectURL( url );
		if ( ! ok ) hud.textContent = `couldn't load ${ file.name } as a VRM (see the console)`;

	} );
	const grid = new Map(), CELL = 8;
	for ( const c of world.colliders ) {

		const k = ( Math.floor( c[ 0 ] / CELL ) + 4096 ) * 8192 + Math.floor( c[ 1 ] / CELL ) + 4096;
		if ( ! grid.has( k ) ) grid.set( k, [] );
		grid.get( k ).push( c );

	}

	const collide = () => {

		const cx = Math.floor( player.x / CELL ), cz = Math.floor( player.z / CELL );
		for ( let i = - 1; i <= 1; i ++ ) for ( let j = - 1; j <= 1; j ++ ) for ( const [ x, z, r ] of grid.get( ( cx + i + 4096 ) * 8192 + cz + j + 4096 ) ?? [] ) {

			const dx = player.x - x, dz = player.z - z, d = Math.hypot( dx, dz ), m = r + RADIUS;
			if ( d < m && d > 1e-6 ) { player.x = x + dx / d * m; player.z = z + dz / d * m; }

		}

		// the crates and balls: solid, but a little soft (12 cm), so my capsule (where the world is run) reaches them —
		// walking into one pushes it
		for ( const b of sim.bodies.values() ) {

			const r = ( b.desc.shape === 'box' ? b.desc.size[ 0 ] * 0.6 : b.desc.size[ 0 ] ) - 0.12, s = sim.where( b ); // (where I see it)
			if ( s[ 1 ] + r < player.y + 0.25 || s[ 1 ] - r > player.y + 1.6 ) continue; // (under her feet / overhead)
			const dx = player.x - s[ 0 ], dz = player.z - s[ 2 ], d = Math.hypot( dx, dz ), m = r + RADIUS;
			if ( d < m && d > 1e-6 ) { player.x = s[ 0 ] + dx / d * m; player.z = s[ 2 ] + dz / d * m; }

		}

		// the training dummies' bases
		for ( const d of dummies?.list ?? [] ) {

			if ( player.y > d.y + d.height ) continue;
			const dx = player.x - d.x, dz = player.z - d.z, dd = Math.hypot( dx, dz ), m = d.radius + RADIUS;
			if ( dd < m && dd > 1e-6 ) { player.x = d.x + dx / dd * m; player.z = d.z + dz / dd * m; }

		}

		const lim = world.half - 4;
		player.x = THREE.MathUtils.clamp( player.x, - lim, lim ); player.z = THREE.MathUtils.clamp( player.z, - lim, lim );

	};

	const update = ( dt ) => {

		const k = player.keys, st = player.stick, a = player.act;
		// down (out of hit points: vitals.js): on the ground, nothing works until she's back up (at the spawn)
		if ( vitals.down > 0 && ! ( a.down > 0 ) ) a.dieV = Math.random() < 0.5 ? 0 : 1; // (which of the weapon's deaths)
		a.down = vitals.down;
		const downed = a.down > 0;
		a.downT = downed ? DOWN_TIME - a.down : 0;
		if ( downed ) { a.block = false; a.crouchToggle = false; a.punch = - 1; a.strike = - 1; a.roll = 0; a.plunge = - 1; a.plState = null; if ( player.climb ) endClimb( true ); }
		for ( let i = pendingHits.length - 1; i >= 0; i -- ) if ( ( pendingHits[ i ].t -= dt ) <= 0 ) { pendingHits[ i ].f(); pendingHits.splice( i, 1 ); }
		slimeHits();
		sitStep( dt );
		a.crouch = ! player.fly && ! player.swim && ! downed && ( k.has( 'KeyC' ) || a.crouchToggle );
		// stunned (a hard landing: down on one knee, getting up): no moving, jumping, punching, blocking or rolling
		if ( a.stun > 0 ) { a.stun = Math.max( 0, a.stun - dt ); a.block = false; a.crouchToggle = false; }
		const stunned = a.stun > 0;
		if ( stunned ) a.crouch = false;
		const fighting = a.block || a.punch >= 0;
		// (running costs stamina: out of breath, a jog until it's back)
		const wantRun = ( k.has( 'ShiftLeft' ) || k.has( 'ShiftRight' ) || ( st?.run ?? false ) ) && ! a.crouch;
		const run = wantRun && ! vitals.exhausted, jog = wantRun && vitals.exhausted;
		// (swinging a weapon: slower still — the swing carries her a step, not a run)
		const swinging = ( a.punch >= 0 || a.plunge >= 0 ) && a.weapon !== 'fists';
		// on foot: walking 2 m/s, running 9.9 — holding a weapon, a run of 6.5 (its packs' run: no sprint with a blade);
		// blocking, a guarded walk (1.8) or run (4.5)
		const armed = a.weapon !== 'fists';
		const foot = a.block ? ( run ? 4.5 : 1.8 ) : ( run ? ( armed ? 6.5 : 9.9 ) : jog ? 4 : 2 ) * ( swinging ? 0.4 : fighting ? 0.7 : 1 );
		const speed = player.fly ? ( run ? 160 : 20 ) : player.swim ? ( run ? 4 : 2.4 ) : a.crouch ? 1.2 : foot;
		if ( a.punch >= 0 ) {

			a.punch += dt;
			if ( a.strike >= 0 && a.punch >= a.strike ) { a.strike = - 1; myBlow(); } // (a weapon's blow lands)
			if ( a.punch > a.punchT ) { a.punch = - 1; a.lastAttack = performance.now() / 1000; }

		}
		if ( a.hit >= 0 && ( a.hit += dt ) > 1.5 ) a.hit = - 1;
		blowsLand( dt );
		player.crouchK += ( ( a.crouch ? 1 : 0 ) - player.crouchK ) * ( 1 - Math.exp( - 12 * dt ) );
		let fx = 0, fz = 0;
		if ( k.has( 'KeyW' ) ) fz -= 1; if ( k.has( 'KeyS' ) ) fz += 1; if ( k.has( 'KeyA' ) ) fx -= 1; if ( k.has( 'KeyD' ) ) fx += 1;
		// keys: full speed; the touch joystick (touch.js): as far as it's tilted (a small dead zone)
		let amount = fx || fz ? 1 : 0;
		if ( ! amount && st ) { const m = Math.hypot( st.x, st.y ); if ( m > 0.12 ) { fx = st.x; fz = st.y; amount = Math.min( 1, ( m - 0.12 ) / 0.8 ); } }
		if ( stunned || downed || a.sit > 0 || a.plState === 'recover' && a.plunge < ( a.plT?.strike ?? 0 ) + ( a.plT?.hold ?? 0 ) + 0.2 ) amount = 0; // (the jumping slash's landing: rooted a moment)
		if ( run && amount > 0 && ! player.fly && ! player.swim && ! player.climb && player.onGround ) vitals.drain( COST.run * amount, dt );
		const len = Math.hypot( fx, fz ) || 1, s = Math.sin( player.yaw ), c = Math.cos( player.yaw );
		let mx, mz; // (this frame's step along the ground)
		if ( a.roll > 0 ) {

			// rolling: its own direction, a burst easing off; the keys wait
			const v = 8 * ( 1 - 0.65 * ( 1 - a.roll / a.rollT ) );
			mx = a.rx * v * dt; mz = a.rz * v * dt;
			a.roll = Math.max( 0, a.roll - dt );

		} else {

			mx = ( fx * c + fz * s ) / len * speed * amount * dt;
			mz = ( - fx * s + fz * c ) / len * speed * amount * dt;

		}
		// a shove (shove.js): on top of her own moves, easing off
		const sh = shoveStep( dt, mx, mz );
		mx += sh.x; mz += sh.z;
		// steep ground (the terrain's own, not a bridge or a crate: the controller doesn't hold the terrain, game.js
		// keeps her on it): slower up it past ~25°, no way up past ~50° (the uphill part of her step taken away; across
		// it is fine), and past ~52° she slides back down. Also just after a jump, so she can't hop up a cliff
		if ( player.climb ) { climbStep( dt, mx, mz, amount ); if ( player.climb ) player.climb.at = [ player.x, player.z ]; return; }
		if ( airGrab( dt, mx, mz ) ) return;
		const terrain = world.heightAt( player.x, player.z );
		if ( ! player.fly && ! player.swim && player.y - terrain < 1.2 && world.deckAt( player.x, player.z ) < player.y - 0.5 && layout.surfaceAt( player.x, player.z, player.y ) < player.y - 0.5 ) {

			const e = 0.4, gx = ( world.heightAt( player.x + e, player.z ) - world.heightAt( player.x - e, player.z ) ) / ( 2 * e );
			const gz = ( world.heightAt( player.x, player.z + e ) - world.heightAt( player.x, player.z - e ) ) / ( 2 * e ), g = Math.hypot( gx, gz );
			if ( g > 0.47 ) {

				const ux = gx / g, uz = gz / g, up = mx * ux + mz * uz;
				// (bare hands, on the ground, pushing into a slope too steep to walk: she takes hold and climbs)
				const ml = Math.hypot( mx, mz );
				if ( g > CLIMB.min && ml > 1e-5 && up / ml > 0.5 && canClimb() && player.onGround && player.y - terrain < 0.3 ) { startClimb(); return; }
				const block = 0.45 * THREE.MathUtils.smoothstep( g, 0.47, 0.9 ) + 0.55 * THREE.MathUtils.smoothstep( g, 0.9, 1.19 ); // (tan 25°, 42°, 50°)
				if ( up > 0 ) { mx -= up * ux * block; mz -= up * uz * block; }
				const slide = THREE.MathUtils.smoothstep( g, 1.28, 1.73 ) * 4.5 * dt; // (tan 52°, 60°): 4.5 m/s down
				if ( player.y - terrain < 0.3 ) { mx -= ux * slide; mz -= uz * slide; }

			}

		}
		const lim = world.half - 4;
		if ( player.fly ) {

			player.peakY = null;
			player.x = THREE.MathUtils.clamp( player.x + mx, - lim, lim ); player.z = THREE.MathUtils.clamp( player.z + mz, - lim, lim );
			if ( k.has( 'Space' ) ) player.y += speed * dt;
			if ( k.has( 'KeyC' ) ) player.y -= speed * dt;
			player.y = Math.max( player.y, groundAt( player.x, player.z, player.y ) );

		} else {

			if ( player.onGround && ! player.swim && a.roll <= 0 && ! stunned && ! downed && ! ( a.sit > 0 ) && a.plunge < 0 && k.has( 'Space' ) && vitals.use( COST.jump ) ) { player.vy = 5.8; player.onGround = false; }
			player.vy -= 16 * dt;
			// the step: through what's around her (mover.js: slides along it, steps up onto it, stands on it)
			let onThing = false;
			if ( mover ) {

				placeThings();
				const dy = player.vy * dt, r = mover.move( player.x, player.y, player.z, { x: mx, y: dy, z: mz }, dt );
				if ( dy > 0 && r.y - player.y < dy * 0.5 ) player.vy = 0; // (her head hit something)
				if ( dy < 0 && r.y - player.y > dy * 0.5 && ! r.onThing ) player.vy = Math.max( player.vy, - 2 ); // (held up, not standing: sliding off a head)
				player.x = THREE.MathUtils.clamp( r.x, - lim, lim ); player.z = THREE.MathUtils.clamp( r.z, - lim, lim ); player.y = r.y;
				onThing = r.onThing && player.vy <= 0;

			} else { player.x += mx; player.z += mz; collide(); player.y += player.vy * dt; }
			// the ground: the terrain, the bridges, the wading depth (exact, as drawn: not in the controller's world)
			const ground = groundAt( player.x, player.z, player.y );
			const wasUp = ! player.onGround;
			if ( player.y <= ground ) { player.y = ground; player.vy = 0; player.onGround = true; }
			else if ( onThing ) { player.vy = 0; player.onGround = true; } // (on a crate, say)
			else if ( player.onGround && player.y - ground < 0.4 ) { player.y = ground; player.vy = 0; } // walking downhill
			else player.onGround = false; // (off an edge)
			// deep water (the ground there is the wading depth): swimming, unless on a bridge's deck
			player.swim = SEA - world.heightAt( player.x, player.z ) > SWIM_DEPTH && player.y <= SEA - SWIM_DEPTH + 0.01 && world.deckAt( player.x, player.z ) < player.y - 0.7;
			if ( player.swim ) a.roll = 0;
			// a hard landing (in the air over HARD_FALL s, onto land, not water): stunned a moment (character.js plays
			// the hard landing clip by the same rule)
			if ( wasUp && player.onGround && ! player.swim && player.airT > HARD_FALL && a.plunge < 0 ) { a.stun = STUN; a.punch = - 1; a.roll = 0; } // (a jumping slash lands as its own)
			// a fall: from the highest point since she left the ground (onto land: water breaks it)
			if ( ! player.onGround && ! player.swim ) player.peakY = Math.max( player.peakY ?? player.y, player.y );
			else {

				const drop = ( player.peakY ?? player.y ) - player.y;
				if ( wasUp && ! player.swim && drop > FALL_SAFE ) vitals.damage( Math.round( ( drop - FALL_SAFE ) * FALL_DMG ) );
				player.peakY = null;

			}
			if ( player.swim || player.fly ) { a.plunge = - 1; a.plState = null; }
			plungeStep( dt );
			player.airT = player.onGround || player.swim ? 0 : player.airT + dt;

		}

	};

	// ---------------------------------------------------------------- weapons
	// in hand: fists, sword & shield, greatsword (character.js holds and swings them; the others see it in my pose).
	// An attack (left click) plays the next of the weapon's three swings if it comes soon after the last (a combo), its
	// blow landing at the clip's own moment; blows on me are decided here, on my machine, from what I see of theirs
	// ---------------------------------------------------------------- climbing
	// With anything in hand (put away while she climbs: startClimb), on a slope steep enough to slow her (CLIMB.min, ~46°: before the walking limit stops her at ~50°, so
	// she never stalls short of a hold; under ~43°, off, she steps off; under ~29° ahead, top, over the top): pushing into it she takes hold — toward the slope up,
	// away down, sideways across. She keeps to its surface, held off it as far as the wall clips hold the body from
	// the wall, pitched forward by how far it is from upright (character.js: the clips, the pitch). Where it turns
	// gentle ahead she pulls herself over the top (the clip's own curve); down onto walkable ground she steps off;
	// Space lets go; drawing a weapon too. The others see it all in my pose (act.climb, climbPitch, climbT). What's
	// built climbs the same (climbH: building.js's climbAt over the terrain): a wall a face, its top a ridge to stand on
	const CLIMB = { min: 1.04, off: 0.93, top: 0.55, speed: 2.2, side: 1.4, wall: 0.3, topRate: 2.4, ahead: 1.1 };
	// what she climbs: the terrain, and what's built (building.js climbAt: walls, a doorway's posts, foundations'
	// sides, roofs — each a steep face from the ground to its top)
	// (as it is for her, at her height: a roof over the room she stands in is no wall to climb at its doorway)
	const climbH = ( x, z ) => Math.max( world.heightAt( x, z ), layout.climbAt( x, z, player.y ) );
	const onBuilt = ( x, z ) => layout.climbAt( x, z, player.y ) > world.heightAt( x, z ) - 0.01;
	const slopeAt = ( x, z ) => {

		// (the terrain's slope over 0.8 m, as ever; a building's, its faces being sharp, over 8 cm)
		const e = onBuilt( x, z ) ? 0.04 : 0.4, gx = ( climbH( x + e, z ) - climbH( x - e, z ) ) / ( 2 * e ), gz = ( climbH( x, z + e ) - climbH( x, z - e ) ) / ( 2 * e );
		return { gx, gz, g: Math.hypot( gx, gz ) };

	};
	// (with anything in hand: it's put away while she climbs, and drawn again after — startClimb, endClimb)
	const canClimb = () => {

		const a = player.act;
		return ! player.fly && ! player.swim && a.roll <= 0 && a.plunge < 0 && a.stun <= 0 && ! a.crouch && a.punch < 0 && !! hero?.climbTop && ! vitals.exhausted && ! ( a.down > 0 );

	};
	// her place from the point on the slope she holds: off it along its normal (the wall's distance), pitched
	const placeOnSlope = ( C, off = 1 ) => {

		const { gx, gz, g } = slopeAt( C.sx, C.sz ), n = Math.hypot( gx, 1, gz );
		player.x = C.sx - gx / n * CLIMB.wall * off; player.z = C.sz - gz / n * CLIMB.wall * off;
		player.y = climbH( C.sx, C.sz ) + CLIMB.wall * off / n;
		if ( g > 1e-3 ) { C.ux = gx / g; C.uz = gz / g; }
		C.pitch = Math.PI / 2 - Math.atan( g );
		return g;

	};
	const startClimb = ( sx = player.x, sz = player.z ) => {

		const a = player.act, C = player.climb = { sx, sz, ux: 0, uz: 1, pitch: 0, t: 0, top: null, space: player.keys.has( 'Space' ), stowed: null };
		// (a weapon in hand: put away while she climbs, drawn again when she's done)
		if ( a.weapon !== 'fists' ) { C.stowed = a.weapon; equip( 'fists' ); }
		const ox = player.x, oy = player.y, oz = player.z;
		placeOnSlope( C );
		// (from where she was onto the wall: eased over ~0.1 s, not a jump — climbStep)
		C.ease = [ ox - player.x, oy - player.y, oz - player.z ];
		player.x = ox; player.y = oy; player.z = oz;
		C.at = [ player.x, player.z ];
		a.climb = 1; a.climbPitch = C.pitch; a.climbT = 0; a.block = false;
		player.vy = 0; player.onGround = true; player.airT = 0;

	};
	// In the air (a jump, a fall), moving into a slope steep enough to climb: she grabs it at once, where it is at her
	// feet's height (within GRAB_REACH ahead), as on the ground. Not just after letting go (player.grabWait)
	const GRAB_REACH = 0.7;
	const airGrab = ( dt, mx, mz ) => {

		if ( player.grabWait > 0 ) player.grabWait = Math.max( 0, player.grabWait - dt );
		if ( player.fly || player.swim || player.grabWait > 0 || ! canClimb() ) return false;
		// (on the ground: only what's built — a face rising a metre or more ahead, a wall, not a foundation's step;
		// the terrain's slopes she takes hold of in the walking code)
		if ( player.onGround ) return grabAhead( mx, mz, true );
		return grabAhead( mx, mz, false );

	};
	const grabAhead = ( mx, mz, built ) => {

		const ml = Math.hypot( mx, mz );
		if ( ml < 1e-5 ) return false;
		const dx = mx / ml, dz = mz / ml, y = player.y;
		// the wall ahead: the first point whose ground is above her feet, then the point between at her feet's height
		let d0 = 0, d1 = - 1;
		for ( let d = 0; d <= GRAB_REACH + 1e-6; d += 0.1 ) {

			if ( climbH( player.x + dx * d, player.z + dz * d ) > y ) { d1 = d; break; }
			d0 = d;

		}
		if ( d1 <= 0 ) return false; // (nothing ahead, or she's already in the ground: the walking code's)
		for ( let i = 0; i < 6; i ++ ) {

			const m = ( d0 + d1 ) / 2;
			if ( climbH( player.x + dx * m, player.z + dz * m ) > y ) d1 = m; else d0 = m;

		}
		const sx = player.x + dx * d1, sz = player.z + dz * d1, { gx, gz, g } = slopeAt( sx, sz );
		if ( g < CLIMB.min || ( dx * gx + dz * gz ) / g < 0.5 ) return false; // (not steep, or not moving into it)
		if ( built && ( ! onBuilt( sx, sz ) || climbH( sx + dx * 0.3, sz + dz * 0.3 ) < y + 1 ) ) return false;
		// (a face as wide as she is, not a corner brushed going by — a doorway's post: either side of her too)
		if ( built && [ - 0.25, 0.25 ].some( ( o ) => climbH( sx + dx * 0.3 - dz * o, sz + dz * 0.3 + dx * o ) < y + 1 ) ) return false;
		if ( world.deckAt( sx, sz ) > y - 0.5 ) return false; // (a bridge or deck there, not the slope)
		startClimb( sx, sz );
		return true;

	};
	const endClimb = ( letGo = false ) => {

		const a = player.act, C = player.climb;
		player.climb = null; a.climb = 0; a.climbPitch = 0; a.climbT = 0;
		if ( C?.stowed ) equip( C.stowed ); // (what she had in hand, back)
		if ( letGo ) player.grabWait = 0.5; // (no grabbing the same wall again at once: airGrab)
		if ( letGo && C ) { player.x -= C.ux * 0.35; player.z -= C.uz * 0.35; player.vy = 1.5; player.onGround = false; } // (pushed off a little, falling)
		else { player.y = groundAt( player.x, player.z, player.y ); player.vy = 0; player.onGround = true; }

	};
	const climbStep = ( dt, mx, mz, amount ) => {

		const a = player.act, C = player.climb;
		// (moved from where the climb put her, a teleport, say: off the slope)
		if ( C.at && Math.hypot( player.x - C.at[ 0 ], player.z - C.at[ 1 ] ) > 1 ) { endClimb(); return; }
		player.airT = 0; player.vy = 0; player.onGround = true;
		if ( C.top ) {

			// over the top: along the clip's own rise curve, from where she held to standing on the top
			C.t += dt * CLIMB.topRate;
			const T = hero?.climbTop, d = T?.duration ?? 2, f = T ? T.progress( Math.min( C.t, d ) ) : Math.min( 1, C.t / d );
			const o = C.top;
			player.x = o.x0 + ( o.x1 - o.x0 ) * f; player.z = o.z0 + ( o.z1 - o.z0 ) * f;
			player.y = o.y0 + ( o.y1 - o.y0 ) * f;
			a.climbT = Math.min( C.t, d ); a.climbPitch = o.pitch * ( 1 - f );
			if ( C.t >= d ) { player.x = o.x1; player.z = o.z1; endClimb(); }
			return;

		}
		// letting go: Space (pressed anew), or a weapon drawn
		const space = player.keys.has( 'Space' );
		if ( a.weapon !== 'fists' ) C.stowed = null; // (a weapon drawn: she lets go, holding it)
		if ( ( space && ! C.space ) || a.weapon !== 'fists' || player.swim ) { endClimb( true ); return; }
		C.space = space;
		player.peakY = null;
		// the way pushed: along the slope (up, down) and across it
		const ml = Math.hypot( mx, mz );
		const du = ml > 1e-6 ? ( mx * C.ux + mz * C.uz ) / ml * amount : 0, ds = ml > 1e-6 ? ( - mx * C.uz + mz * C.ux ) / ml * amount : 0;
		const cosT = Math.cos( Math.PI / 2 - C.pitch ); // (the slope's angle: horizontal per metre along it)
		const px = player.x, py = player.y, pz = player.z;
		C.sx += ( C.ux * du * CLIMB.speed * cosT - C.uz * ds * CLIMB.side ) * dt;
		C.sz += ( C.uz * du * CLIMB.speed * cosT + C.ux * ds * CLIMB.side ) * dt;
		let g = placeOnSlope( C );
		// (through what's on the slope: rocks, trees — the controller's world, as walking; held where it stops her,
		// sliding along it)
		if ( mover ) {

			placeThings();
			const r = mover.move( px, py, pz, { x: player.x - px, y: player.y - py, z: player.z - pz }, dt );
			if ( Math.hypot( r.x - player.x, r.y - player.y, r.z - player.z ) > 0.01 ) {

				C.sx += r.x - player.x; C.sz += r.z - player.z;
				g = slopeAt( C.sx, C.sz ).g;
				player.x = r.x; player.y = r.y; player.z = r.z;

			}

		}
		// (just grabbed: still easing onto the wall from where she was)
		if ( C.ease ) {

			const k = Math.exp( - dt / 0.04 );
			C.ease[ 0 ] *= k; C.ease[ 1 ] *= k; C.ease[ 2 ] *= k;
			player.x += C.ease[ 0 ]; player.y += C.ease[ 1 ]; player.z += C.ease[ 2 ];
			if ( Math.hypot( ...C.ease ) < 1e-3 ) C.ease = null;

		}
		a.climbPitch = C.pitch; a.climbT = 0;
		// (it tires her: holding on a little, climbing more; out of breath, she lets go)
		vitals.drain( Math.abs( du ) + Math.abs( ds ) > 0.1 ? COST.climb : COST.climbHold, dt );
		if ( vitals.st <= 0 ) { endClimb( true ); return; }
		if ( du > 0.2 ) {

			// gentle ahead, and no lower than where she holds: over the top (the ground there: she stands on it)
			const ax = C.sx + C.ux * 0.8, az = C.sz + C.uz * 0.8, h0 = climbH( C.sx, C.sz );
			const topAt = ( x1, z1, h ) => { C.top = { x0: player.x, z0: player.z, y0: player.y, x1, z1, y1: groundAt( x1, z1, h + 0.1 ), pitch: C.pitch }; C.t = 0; a.climb = 2; };
			// (and on what's built, within reach: a roof 0.8 m ahead may be a storey above her hands)
			// (nor anything higher on the way there — a wall's 20 cm, with the floor beyond it)
			let between = - Infinity;
			for ( let d = 0.1; d < 0.8; d += 0.1 ) between = Math.max( between, climbH( C.sx + C.ux * d, C.sz + C.uz * d ) );
			if ( slopeAt( ax, az ).g < CLIMB.top && climbH( ax, az ) > h0 - 0.3 && between < climbH( ax, az ) + 0.3 && ( ! onBuilt( ax, az ) || climbH( ax, az ) < h0 + 0.5 ) ) topAt( C.sx + C.ux * CLIMB.ahead, C.sz + C.uz * CLIMB.ahead, climbH( C.sx + C.ux * CLIMB.ahead, C.sz + C.uz * CLIMB.ahead ) );
			else if ( onBuilt( C.sx, C.sz ) && climbH( C.sx + C.ux * 0.3, C.sz + C.uz * 0.3 ) < h0 + 0.05 ) {

				// (a ridge: a wall's top — no higher ahead, and no flat top beyond it: she stands on its highest point)
				let bd = 0, bh = h0;
				for ( let d = 0.05; d <= 0.6; d += 0.05 ) { const h = climbH( C.sx + C.ux * d, C.sz + C.uz * d ); if ( h > bh + 1e-3 ) { bh = h; bd = d; } }
				topAt( C.sx + C.ux * ( bd + 0.12 ), C.sz + C.uz * ( bd + 0.12 ), bh );

			}

		} else if ( g < CLIMB.off ) endClimb(); // (down, or across, onto ground she can walk)

	};

	const wheel = createWheel( { onPick: ( w ) => equip( w ) } );
	const BLOW = { fists: 0, sword: 3.2, greatsword: 4.6 }; // (m/s: how hard a blow knocks you: shove.js)
	const equip = ( w ) => {

		const a = player.act;
		if ( ! WEAPONS.includes( w ) || w === a.weapon ) return;
		a.weapon = w; a.punch = - 1; a.strike = - 1; a.combo = 0; a.plunge = - 1; a.plState = null;
		wheel.current = w;
		document.querySelector( '#touch .weapon' )?.replaceChildren( w === 'fists' ? '🗡️' : '✊' );

	};
	const attack = () => {

		const a = player.act;
		if ( ! hero || player.fly || player.swim || player.climb || a.roll > 0 || a.stun > 0 || a.hit >= 0 && a.hit < 0.4 || a.plunge >= 0 ) return;
		if ( a.down > 0 || a.sit > 0 || vitals.exhausted ) return;
		if ( ! player.onGround && player.airT > 0.05 && startPlunge() ) { vitals.use( COST.plunge ); return; } // (in the air: the jumping slash)
		const now = performance.now() / 1000;
		if ( a.punch >= 0 ) { if ( a.punch < a.punchT * 0.7 ) return; a.lastAttack = now; } // (late in a swing: the next one, at once)
		if ( ! vitals.use( COST[ a.weapon ] ) ) return;
		a.combo = now - a.lastAttack < 0.6 ? ( a.combo + 1 ) % 3 : 0;
		const { T, strike } = hero.attackTiming( a.weapon, a.combo );
		a.punch = 0; a.punchT = T; a.strike = strike;

	};
	// the jumping slash (the greatsword's, attacking in the air): its clip (character.js plungeTiming) up to the
	// wind-up's top (UP s), held there as she falls — a little faster than a plain fall — the chop timed to land with
	// her feet (CHOP s before she touches down, by her fall), the blade driven into the ground there (slam: a wide
	// blow; character.js bows her into it), held a moment, then she rises out of it
	const PLUNGE = { up: 0.3, chop: 0.16, recover: 1, dive: 10, reach: 2.6, at: 1.3, blast: 4.5 };
	const startPlunge = () => {

		const a = player.act, T = a.weapon === 'greatsword' ? hero.plungeTiming( 'greatsword' ) : null;
		if ( ! T ) return false;
		a.plT = T; a.plunge = T.start; a.plState = 'up'; a.punch = - 1; a.strike = - 1;
		player.vy = Math.max( player.vy, 3 ); // (a lift into it)
		return true;

	};
	const plungeStep = ( dt ) => {

		const a = player.act, T = a.plT;
		if ( a.plunge < 0 ) return;
		const G = 16 + ( a.plState === 'hold' ? PLUNGE.dive : 0 );
		const h = player.y - groundAt( player.x, player.z, player.y ), vy = player.vy;
		const toGround = player.onGround ? 0 : ( vy + Math.sqrt( Math.max( 0, vy * vy + 2 * G * Math.max( 0, h ) ) ) ) / G;
		let rate = 0;
		if ( a.plState === 'up' || a.plState === 'hold' ) {

			if ( a.plState === 'up' ) { rate = ( T.top - T.start ) / PLUNGE.up; a.plunge += rate * dt; if ( a.plunge >= T.top ) { a.plunge = T.top; a.plState = 'hold'; rate = 0; } }
			if ( a.plState === 'hold' && ! player.onGround ) player.vy -= PLUNGE.dive * dt;
			if ( toGround <= PLUNGE.chop ) a.plState = 'chop';

		}
		if ( a.plState === 'chop' ) {

			rate = ( T.strike - a.plunge ) / Math.max( 0.05, toGround || PLUNGE.chop * 0.5 );
			rate = Math.max( rate, ( T.strike - T.top ) / PLUNGE.chop );
			a.plunge = Math.min( T.strike, a.plunge + rate * dt );
			if ( a.plunge >= T.strike ) { rate = 0; if ( player.onGround ) { a.plState = 'recover'; slam(); } }

		} else if ( a.plState === 'recover' ) {

			rate = PLUNGE.recover;
			a.plunge += rate * dt;
			if ( a.plunge >= T.duration ) { a.plunge = - 1; a.plState = null; rate = 0; }

		}
		a.plRate = rate;

	};
	// the slam: barrels in the blade's reach smashed, the dummies rocked; and a blast out to the shockwave's reach
	// (PLUNGE.blast): everything loose thrown out and up from where the blade comes down, hardest at the middle, less
	// the heavier it is, a little low and on the near side (they tumble); the others (their screens: theirSlam)
	// knocked back
	const slam = () => {

		const a = player.act, y = hero?.yaw ?? player.yaw + Math.PI, fx = Math.sin( y ), fz = Math.cos( y );
		const px = player.x + fx * PLUNGE.at, pz = player.z + fz * PLUNGE.at;
		a.slam ++;
		slamBurst( px, pz );
		dummies?.punch( player.x, player.z, y, PLUNGE.at + PLUNGE.reach, 0, 3 );
		// (the slimes in the blast: hurt and thrown, most at the middle)
		for ( const v of npcView ) {

			if ( v.st === ST.DEAD || Math.abs( v.y - player.y ) > 2 ) continue;
			const dx = v.x - px, dz = v.z - pz, d = Math.hypot( dx, dz );
			if ( d > PLUNGE.blast + slimes.radius * v.size ) continue;
			const f = 1 - Math.min( 1, d / PLUNGE.blast );
			act( { type: 'hurt', id: v.id, dmg: Math.round( 18 + 32 * f ), dir: d > 0.05 ? [ dx / d, dz / d ] : [ fx, fz ], kb: 5 + 6 * f } );
			slimes.flash( v.id );

		}
		const gy = groundAt( px, pz );
		for ( const b of [ ...sim.bodies.values() ] ) {

			const s = sim.where( b ), dx = s[ 0 ] - px, dz = s[ 2 ] - pz, d = Math.hypot( dx, dz );
			if ( d > PLUNGE.blast || s[ 1 ] - gy > 3 || s[ 1 ] - gy < - 1 ) continue;
			const nx = d > 0.05 ? dx / d : fx, nz = d > 0.05 ? dz / d : fz;
			if ( b.desc.kind === 'barrel' && d < PLUNGE.reach + 0.4 ) { breakBarrel( b, s, 'greatsword', nx, nz ); continue; }
			const m = b.desc.mass ?? 20, f = 1 - d / PLUNGE.blast, heavy = 1 / ( 1 + m / 120 );
			const out = ( 1 + 7.5 * f ** 0.8 ) * heavy * m, up = ( 1.2 + 3.5 * f ) * heavy * m;
			act( { type: 'push', id: b.id, impulse: [ nx * out, up, nz * out ], point: [ s[ 0 ] - nx * 0.15, s[ 1 ] - 0.15, s[ 2 ] - nz * 0.15 ] } );

		}

	};
	const theirSlam = ( x, z, yaw, P ) => {

		const px = x + Math.sin( yaw ) * PLUNGE.at, pz = z + Math.cos( yaw ) * PLUNGE.at;
		slamBurst( px, pz );
		dummies?.punch( x, z, yaw, PLUNGE.at + PLUNGE.reach, 0, 3 );
		const a = player.act;
		let dx = player.x - px, dz = player.z - pz;
		const d = Math.hypot( dx, dz );
		if ( player.fly || a.roll > 0 || d > PLUNGE.blast || Math.abs( player.y - P.y ) > 1.6 ) return;
		dx /= d || 1; dz /= d || 1;
		const my = hero?.yaw ?? player.yaw + Math.PI;
		const blocked = a.block && ( - dx * Math.sin( my ) - dz * Math.cos( my ) ) > 0.4;
		// (in the blade's reach: the full blow, a flinch; further out, in the blast: pushed, less the further)
		const inReach = d <= PLUNGE.reach + 0.3, sp = inReach ? 5.5 : 2 + 2.5 * ( 1 - ( d - PLUNGE.reach ) / ( PLUNGE.blast - PLUNGE.reach ) );
		shoves.hit( dx, dz, sp * ( blocked ? 0.4 : 1 ) );
		if ( ! blocked && inReach ) { a.hit = 0; a.punch = - 1; a.strike = - 1; }

	};

	// blows on the slimes (sim/npcs.js: the authority's word on their hit points; here at once, a flash): those in
	// front of the swinger, within reach and a wide arc, about level — damage, and how hard it knocks them back (m/s)
	const DMG = { fists: 7, sword: 15, greatsword: 26 }, KB = { fists: 3.5, sword: 4.5, greatsword: 7 };
	const pendingHits = []; // (a fist's blow lands a moment after it's thrown)
	const hitSlimes = ( x, y, z, yaw, reach, dmg, kb ) => {

		const fx = Math.sin( yaw ), fz = Math.cos( yaw );
		for ( const v of npcView ) {

			if ( v.st === ST.DEAD || Math.abs( v.y - y ) > 1.8 ) continue;
			const dx = v.x - x, dz = v.z - z, d = Math.hypot( dx, dz ), r = slimes.radius * v.size;
			if ( d > reach + r || ( d > r && ( dx * fx + dz * fz ) / d < Math.cos( 1.25 ) ) ) continue;
			act( { type: 'hurt', id: v.id, dmg, dir: d > 0.05 ? [ + ( dx / d ).toFixed( 3 ), + ( dz / d ).toFixed( 3 ) ] : [ fx, fz ], kb } );
			slimes.flash( v.id );

		}

	};
	// the slimes' blows on me (npcs.js events, each once): a roll dodges them; a guard facing them takes them on stamina
	// (out of it: the guard breaks — a stagger, and what's left gets through); else hurt, flinching, knocked back
	let hitSeen = - 1;
	const myId = () => ( coop ? coop.session.me : 'me' );
	const slimeHits = () => {

		let top = hitSeen;
		for ( const e of sim.npcs.events ) {

			if ( e.n <= hitSeen ) continue;
			top = Math.max( top, e.n );
			if ( hitSeen < 0 || e.to !== myId() ) continue; // (the first look: what was before I came, not mine)
			const a = player.act;
			if ( a.down > 0 || player.fly || a.roll > 0 ) continue;
			let dx = player.x - e.x, dz = player.z - e.z;
			const l = Math.hypot( dx, dz ) || 1; dx /= l; dz /= l;
			const my = hero?.yaw ?? player.yaw + Math.PI;
			if ( a.block && ( - dx * Math.sin( my ) - dz * Math.cos( my ) ) > 0.4 ) {

				const short = vitals.spend( e.dmg * COST.blockPerDmg );
				if ( short <= 0 ) { shoves.hit( dx, dz, 2.2 ); continue; }
				vitals.damage( Math.round( e.dmg * short ) );
				a.block = false; a.stun = 0.6; shoves.hit( dx, dz, 4 );
				continue;

			}
			vitals.damage( e.dmg );
			if ( player.climb ) endClimb( true );
			shoves.hit( dx, dz, 4.5 );
			a.hit = 0; a.punch = - 1; a.strike = - 1;

		}
		hitSeen = Math.max( top, 0 );

	};

	// sitting by the campfire (camp.js): close to it, on foot and doing nothing else, F (or the prompt) sits her down on
	// the ground facing it — moved onto a seat a little way out, on her side of it; moving, jumping or F again stands
	// her up. The clips: character.js (SIT). Resting there heals (vitals.js)
	const SEAT = { near: 3.1, at: 1.9 };
	const sitDown = ( SIT.to - SIT.from ) / SIT.down, standUp = ( SIT.to - SIT.from ) / SIT.up;
	const nearFire = () => Math.hypot( player.x - camp.fire.x, player.z - camp.fire.z ) < SEAT.near;
	const canSit = () => {

		const a = player.act;
		return nearFire() && ! player.climb && ! player.fly && ! player.swim && player.onGround && ! ( a.down > 0 ) && a.punch < 0 && a.roll <= 0 && a.plunge < 0 && a.stun <= 0 && ! a.block && ! ( a.sit > 0 ) && !! hero;

	};
	const toggleSit = () => {

		const a = player.act;
		if ( a.sit === 2 ) { a.sit = 3; a.sitT = 0; return; }
		if ( ! canSit() ) return;
		let dx = player.x - camp.fire.x, dz = player.z - camp.fire.z;
		const l = Math.hypot( dx, dz ) || 1; dx /= l; dz /= l;
		const x1 = camp.fire.x + dx * SEAT.at, z1 = camp.fire.z + dz * SEAT.at;
		player.seat = { x0: player.x, z0: player.z, x1, z1, yaw: Math.atan2( - dx, - dz ) };
		a.sit = 1; a.sitT = 0; a.crouchToggle = false;

	};
	const sitStep = ( dt ) => {

		const a = player.act;
		if ( ! ( a.sit > 0 ) ) return;
		a.sitT += dt;
		const k = player.keys, st = player.stick;
		const moving = [ 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space' ].some( ( c ) => k.has( c ) ) || ( st && Math.hypot( st.x, st.y ) > 0.3 );
		// (knocked about, out of hit points, flying: up at once)
		if ( a.down > 0 || player.fly || shoves.speed > 1.5 ) { a.sit = 0; a.sitT = 0; return; }
		if ( a.sit === 1 ) {

			const S = player.seat, f = THREE.MathUtils.smoothstep( a.sitT, 0, 0.5 );
			player.x = S.x0 + ( S.x1 - S.x0 ) * f; player.z = S.z0 + ( S.z1 - S.z0 ) * f;
			if ( a.sitT >= sitDown ) { a.sit = 2; a.sitT = 0; }

		} else if ( a.sit === 2 ) { if ( moving ) { a.sit = 3; a.sitT = 0; } }
		else if ( a.sitT >= standUp ) { a.sit = 0; a.sitT = 0; }

	};
	// the action key (F, or the prompt): the door I'm by (building.js 'door': open or shut, for everyone), else the fire
	const doorNear = () => {

		if ( player.climb || player.fly || player.swim || player.act.sit > 0 ) return null;
		let best = null, bd = 2.2;
		for ( const p of layout.near( player.x, player.z, 2.5 ) ) {

			if ( p.type !== 'door' || Math.abs( p.y - player.y ) > 1.5 ) continue;
			const d = Math.hypot( p.x - player.x, p.z - player.z );
			if ( d < bd ) { bd = d; best = p; }

		}
		return best;

	};
	const action = () => {

		const d = doorNear();
		if ( d ) { act( { type: 'door', id: d.id, open: ! d.open } ); return; }
		toggleSit();

	};
	const prompt = document.createElement( 'button' );
	prompt.id = 'prompt'; prompt.hidden = true;
	for ( const t of [ 'pointerdown', 'mousedown' ] ) prompt.addEventListener( t, ( e ) => e.stopPropagation() );
	prompt.addEventListener( 'click', ( e ) => { e.stopPropagation(); action(); } );
	document.body.appendChild( prompt );
	let promptText = '';
	const updatePrompt = () => {

		const a = player.act, door = bv.active ? null : doorNear();
		const text = door ? ( door.open ? 'Close the door' : 'Open the door' ) : a.sit === 2 ? 'Stand up' : ! a.sit && canSit() ? 'Sit by the fire' : '';
		if ( text === promptText ) return;
		promptText = text;
		prompt.hidden = ! text;
		if ( text ) prompt.innerHTML = `${ touch ? '' : '<kbd>F</kbd>' }${ text }`;

	};

	// (a blow's reach: in front of the swinger, within the weapon's reach and a wide arc, about level)
	const inReach = ( x, y, z, yaw, w, tx, ty, tz, r = 0.3 ) => {

		const dx = tx - x, dz = tz - z, d = Math.hypot( dx, dz );
		return d < REACH[ w ] + r && ( dx * Math.sin( yaw ) + dz * Math.cos( yaw ) ) > d * Math.cos( 1.25 ) - r && Math.abs( ty - y ) < 1.6;

	};
	// my blow landing: the dummies, crates and balls in reach
	const myBlow = () => {

		const a = player.act, w = a.weapon, y = hero?.yaw ?? player.yaw + Math.PI, fx = Math.sin( y ), fz = Math.cos( y );
		dummies?.punch( player.x, player.z, y, REACH[ w ], 0, w === 'greatsword' ? 2 : 1.4 );
		hitSlimes( player.x, player.y, player.z, y, REACH[ w ], Math.round( DMG[ w ] * ( a.combo === 2 ? 1.3 : 1 ) ), KB[ w ] ); // (a combo's last blow: harder)
		hitNode( player.x, player.y, player.z, y, w, a.combo ); // (a tree or a rock in reach: logs, stone)
		for ( const b of [ ...sim.bodies.values() ] ) {

			const s = sim.where( b );
			if ( ! inReach( player.x, player.y + 1, player.z, y, w, s[ 0 ], s[ 1 ], s[ 2 ], 0.4 ) ) continue;
			if ( b.desc.kind === 'barrel' ) { breakBarrel( b, s, w, fx, fz ); continue; }
			const m = b.desc.mass ?? 20, k = Math.min( w === 'greatsword' ? 90 : 60, m * ( w === 'greatsword' ? 10 : 7 ) ), up = Math.min( 30, m * 3 );
			act( { type: 'push', id: b.id, impulse: [ fx * k, up, fz * k ], point: [ s[ 0 ] - fx * 0.2, s[ 1 ] + 0.1, s[ 2 ] - fz * 0.2 ] } );

		}

	};
	// a barrel in a blade's way: cut along the plane the blade swept (its line and the way it moved), through the
	// barrel's middle part; a sword slices it in two, a greatsword smashes it. Done here at once, and asked of the
	// authority (which tells everyone, sim.js)
	const blade = { tip: new THREE.Vector3(), base: new THREE.Vector3(), prev: new THREE.Vector3(), ok: false };
	const breakBarrel = ( b, s, w, fx, fz ) => {

		const q = new THREE.Quaternion( s[ 3 ], s[ 4 ], s[ 5 ], s[ 6 ] ), inv = q.clone().invert(), c = new THREE.Vector3( s[ 0 ], s[ 1 ], s[ 2 ] );
		const along = blade.tip.clone().sub( blade.base ), swept = blade.tip.clone().sub( blade.prev );
		let n = along.clone().cross( swept );
		if ( ! blade.ok || n.lengthSq() < 1e-6 ) n.set( fz, 0.4, - fx ); // (no swing seen: a slanting cut across her)
		n.normalize().applyQuaternion( inv );
		// (the plane's point: where the blade's line passes nearest the barrel's middle, kept well inside it)
		const o = c.clone();
		if ( blade.ok && along.lengthSq() > 1e-6 ) { const d = along.clone().normalize(); o.copy( blade.base ).addScaledVector( d, c.clone().sub( blade.base ).dot( d ) ); }
		o.sub( c ).applyQuaternion( inv );
		o.y = THREE.MathUtils.clamp( o.y, - 0.25, 0.25 ); const rr = Math.hypot( o.x, o.z ); if ( rr > 0.12 ) { o.x *= 0.12 / rr; o.z *= 0.12 / rr; }
		const e = { type: 'break', id: b.id, cut: { n: n.toArray().map( ( v ) => + v.toFixed( 4 ) ), o: o.toArray().map( ( v ) => + v.toFixed( 4 ) ) }, seed: ( Math.random() * 2 ** 31 ) | 0,
			mode: w === 'greatsword' ? 'smash' : 'slice', dir: [ + fx.toFixed( 3 ), + fz.toFixed( 3 ) ] };
		sim.breakHere( { ...e, s: Array.from( s ) } );
		act( e );

	};

	// someone else's swing starting (avatars.js): the dummies take it on my screen too; a weapon's blow, when it lands,
	// knocks me (blocking it, facing them: only a nudge)
	const blows = [];
	const theirBlow = ( x, z, yaw, A, h, id ) => {

		const w = A.weapon ?? 'fists';
		if ( w === 'fists' ) { dummies?.punch( x, z, yaw ); return; }
		const { strike } = h.attackTiming( w, A.combo ?? 0 );
		const t = Math.max( 0, strike - Math.max( 0, A.punch ) );
		dummies?.punch( x, z, yaw, REACH[ w ], t, w === 'greatsword' ? 2 : 1.4 );
		blows.push( { t, id, w } );

	};
	const blowsLand = ( dt ) => {

		for ( let i = blows.length - 1; i >= 0; i -- ) {

			const b = blows[ i ];
			if ( ( b.t -= dt ) > 0 ) continue;
			blows.splice( i, 1 );
			const P = coop?.players.get( b.id )?.pose, a = player.act;
			if ( ! P || player.fly || a.roll > 0 || ! inReach( P.x, P.y, P.z, P.yaw, b.w, player.x, player.y, player.z ) ) continue;
			let dx = player.x - P.x, dz = player.z - P.z;
			const l = Math.hypot( dx, dz ) || 1; dx /= l; dz /= l;
			const my = hero?.yaw ?? player.yaw + Math.PI;
			const blocked = a.block && ( - dx * Math.sin( my ) - dz * Math.cos( my ) ) > 0.4;
			shoves.hit( dx, dz, BLOW[ b.w ] * ( blocked ? 0.35 : 1 ) );
			if ( ! blocked ) { a.hit = 0; a.punch = - 1; a.strike = - 1; }

		}

	};

	// the moves' starts
	const moves = {
		punch: () => {

			const a = player.act;
			if ( a.weapon !== 'fists' ) { attack(); return; }
			if ( player.fly || player.swim || a.roll > 0 || a.stun > 0 || a.sit > 0 || ( a.punch >= 0 && a.punch < a.punchT * 0.6 ) || ! vitals.use( COST.punch ) ) return;
			a.punch = 0; a.side = - a.side; a.punchT = 0.36;
			// a crate or ball in front of her, within reach: knocked away (whoever runs the world does it)
			const y = hero?.yaw ?? player.yaw + Math.PI, fx = Math.sin( y ), fz = Math.cos( y );
			dummies?.punch( player.x, player.z, y );
			{ const x = player.x, z = player.z, py = player.y; pendingHits.push( { t: 0.12, f: () => { hitSlimes( x, py, z, y, REACH.fists, DMG.fists, KB.fists ); hitNode( x, py, z, y, 'fists' ); } } ); } // (as the fist lands)
			let best = null, bd = 1.5;
			for ( const b of sim.bodies.values() ) {

				const s = sim.where( b ), dx = s[ 0 ] - player.x, dz = s[ 2 ] - player.z, d = Math.hypot( dx, dz );
				if ( d < bd && ( dx * fx + dz * fz ) / ( d || 1 ) > 0.3 && Math.abs( s[ 1 ] - ( player.y + 1 ) ) < 1.4 ) { bd = d; best = b; }

			}

			if ( best ) {

				const m = best.desc.mass ?? 20, k = Math.min( 45, m * 6 ), up = Math.min( 20, m * 2.5 ), s = sim.where( best );
				act( { type: 'push', id: best.id, impulse: [ fx * k, up, fz * k ], point: [ s[ 0 ] - fx * 0.2, s[ 1 ] + 0.1, s[ 2 ] - fz * 0.2 ] } );

			}

		},
		roll: () => {

			const a = player.act;
			if ( player.fly || player.swim || player.climb || ! player.onGround || a.roll > 0 || a.stun > 0 || a.plunge >= 0 || a.sit > 0 || ! vitals.use( COST.roll ) ) return;
			// toward where she's steered (keys or stick, relative to the camera), else the way she faces
			const k = player.keys, st = player.stick;
			let fx = ( k.has( 'KeyD' ) ? 1 : 0 ) - ( k.has( 'KeyA' ) ? 1 : 0 ), fz = ( k.has( 'KeyS' ) ? 1 : 0 ) - ( k.has( 'KeyW' ) ? 1 : 0 );
			if ( ! fx && ! fz && st && Math.hypot( st.x, st.y ) > 0.12 ) { fx = st.x; fz = st.y; }
			const s = Math.sin( player.yaw ), c = Math.cos( player.yaw );
			let rx = fx * c + fz * s, rz = - fx * s + fz * c;
			if ( ! fx && ! fz ) { const y = hero?.yaw ?? player.yaw + Math.PI; rx = Math.sin( y ); rz = Math.cos( y ); }
			const l = Math.hypot( rx, rz ) || 1;
			a.rx = rx / l; a.rz = rz / l; a.roll = a.rollT; a.punch = - 1;

		},
		block: ( on ) => { player.act.block = on && ! ( player.act.stun > 0 ) && ! ( player.act.down > 0 ) && ! ( player.act.sit > 0 ); },
		nextWeapon: () => equip( WEAPONS[ ( WEAPONS.indexOf( player.act.weapon ) + 1 ) % WEAPONS.length ] ),
		crouch: () => { player.act.crouchToggle = ! player.act.crouchToggle; return player.act.crouchToggle; }
	};

	// ---------------------------------------------------------------- input
	const canvas = renderer.domElement;
	// mouse (captured): left punches, right (held) blocks
	canvas.addEventListener( 'mousedown', ( e ) => {

		if ( document.pointerLockElement !== canvas ) return;
		// (building: left click builds the piece shown, right click leaves)
		if ( bv.active ) { if ( e.button === 0 ) placePiece(); if ( e.button === 2 ) bv.toggle( false ); return; }
		if ( e.button === 0 && ! wheel.open ) moves.punch();
		if ( e.button === 2 ) moves.block( true );

	} );
	window.addEventListener( 'mouseup', ( e ) => { if ( e.button === 2 ) moves.block( false ); } );
	canvas.addEventListener( 'contextmenu', ( e ) => e.preventDefault() );
	start.textContent = touch ? 'tap to play' : 'click to play';
	if ( q.get( 'overlay' ) === '0' ) start.classList.add( 'hidden' );

	// ---------------------------------------------------------------- cheats (as Minecraft's "allow cheats")
	// the host's to allow (solo: mine) — on the title screen, in the menu's Players page or with !cheats. While allowed,
	// anyone in the world may use the !commands: flying, and the time of day, the moon and the weather (those change
	// the shared clock: for everyone; sim.js checks it too). Turned off: whoever's flying lands
	let soloCheats = cheats;
	const cheatsOn = () => ( session ? !! session.config.cheats : soloCheats );
	const canAllowCheats = () => ! session || session.isOwner;
	let cheatsShown = null;
	const cheatsChanged = () => {

		const on = cheatsOn();
		document.body.classList.toggle( 'cheats', on );
		if ( cheatsShown !== null && on !== cheatsShown ) chat.system( on ? 'Cheats are allowed: type !help in the chat' : 'Cheats are off' );
		cheatsShown = on;
		if ( ! on && player.fly ) { player.fly = false; player.vy = 0; }
		menu.refresh();

	};
	let voiceShown = session?.config.voice ?? null;
	onConfig = () => {

		cheatsChanged();
		const v = session?.config.voice ?? 'none';
		if ( voiceShown !== null && v !== voiceShown ) chat.system( v === 'none' ? 'Voice chat is off' : `Voice chat: ${ v }${ micInput === 'ptt' ? ' — hold T to talk' : '' }` );
		voiceShown = v;
		updateVoiceHud();

	};
	const setCheats = ( on ) => {

		if ( ! canAllowCheats() ) return;
		if ( session ) session.setConfig( { cheats: on } ); else soloCheats = on;
		cheatsChanged();

	};

	// ---------------------------------------------------------------- !commands (the chat: a line starting with !)
	const pad2 = ( v ) => String( v ).padStart( 2, '0' );
	const fmtHour = ( h ) => { const m = Math.round( h * 60 ) % 1440; return `${ pad2( Math.floor( m / 60 ) ) }:${ pad2( m % 60 ) }`; };
	const HOUR_NAMES = { dawn: 6.5, sunrise: 6.5, morning: 9, noon: 12, day: 12, afternoon: 15.5, evening: 17.5, sunset: 19.2, dusk: 19.6, night: 22, midnight: 0 };
	const parseHour = ( s ) => {

		if ( s in HOUR_NAMES ) return HOUR_NAMES[ s ];
		const m = /^(\d{1,2})(?::(\d{2}))?$/.exec( s );
		if ( ! m || + m[ 1 ] > 23 || + ( m[ 2 ] ?? 0 ) > 59 ) return null;
		return + m[ 1 ] + ( m[ 2 ] ? + m[ 2 ] / 60 : 0 );

	};
	const MOONS = { new: 0, crescent: 0.125, first: 0.25, quarter: 0.25, half: 0.25, gibbous: 0.375, full: 0.5, waning: 0.625, last: 0.75 };
	const FOG_NAMES = [ 'off', 'haze', 'mist', 'thick' ], WEATHERS = [ ...Object.keys( FIXED ), 'auto' ];
	const TIME_SPEEDS = { stop: 0, stopped: 0, normal: 1, fast: 2 };
	const COMMANDS = [
		[ 'help', '', 'this list' ],
		[ 'cheats', 'on | off', 'allow cheats (the host)' ],
		[ 'slimes', 'on | off | here', 'creatures on or off (everyone\'s); here: one in front of you' ],
		[ 'heal', '', 'full hit points and stamina' ],
		[ 'pos', '', 'where you are, the day and the time' ],
		[ 'fly', '', 'fly or land (Space up, C down, Shift fast)' ],
		[ 'tp', 'x z', 'go to a place' ],
		[ 'time', 'HH:MM | dawn | noon | sunset | night…', 'the time of day' ],
		[ 'timespeed', 'stop | normal | fast', 'how fast the day goes' ],
		[ 'day', '+n | -n', 'days on or back (the moon follows)' ],
		[ 'moon', 'new | crescent | first | gibbous | full | last', 'the next night with that moon' ],
		[ 'fog', FOG_NAMES.join( ' | ' ) + ' | auto', 'auto: morning fog as it comes' ],
		[ 'weather', WEATHERS.join( ' | ' ), 'the weather (auto: as it comes)' ],
		[ 'give', 'wood | stone [amount] [player ID]', 'into your inventory, or that player\'s (IDs: the Players page); 1 if no amount' ],
		[ 'save', '', 'save now (the world: the host\'s; what you carry: yours)' ]
	];
	const CHEAT_FREE = new Set( [ 'help', 'cheats', 'pos', 'save' ] );
	const command = ( text ) => {

		const [ name = '', ...args ] = text.slice( 1 ).trim().toLowerCase().split( /\s+/ );
		const say = ( t ) => chat.system( t );
		if ( ! COMMANDS.some( ( c ) => c[ 0 ] === name ) ) { say( `No command !${ name }: try !help` ); return; }
		if ( ! CHEAT_FREE.has( name ) && ! cheatsOn() ) { say( canAllowCheats() ? 'Cheats are off: allow them in the menu (Players) or with !cheats on' : 'Cheats are off: only the host can allow them' ); return; }
		switch ( name ) {

			case 'help':
				if ( ! cheatsOn() ) say( 'Cheats are off: only !help, !pos and the host\'s !cheats work' );
				for ( const [ n, a, d ] of COMMANDS ) say( `!${ n }${ a ? ' ' + a : '' }${ d ? ' — ' + d : '' }` );
				break;
			case 'cheats':
				if ( ! canAllowCheats() ) { say( 'Only the host can allow cheats' ); break; }
				if ( args[ 0 ] !== 'on' && args[ 0 ] !== 'off' ) { say( `Cheats are ${ cheatsOn() ? 'allowed' : 'off' }: !cheats on, !cheats off` ); break; }
				if ( ( args[ 0 ] === 'on' ) === cheatsOn() ) say( `Cheats are already ${ cheatsOn() ? 'allowed' : 'off' }` ); else setCheats( args[ 0 ] === 'on' );
				break;
			case 'pos':
				say( `${ player.x.toFixed( 1 ) } ${ player.z.toFixed( 1 ) } (height ${ player.y.toFixed( 1 ) } m) · day ${ day + 1 }, ${ fmtHour( hour ) } · ${ phaseName( moonAge() ) }` );
				break;
			case 'slimes': {

				if ( args[ 0 ] === 'on' || args[ 0 ] === 'off' ) { act( { type: 'npcs', on: args[ 0 ] === 'on' } ); say( `Creatures ${ args[ 0 ] }` ); break; }
				if ( args[ 0 ] === 'here' ) {

					const y = hero?.yaw ?? player.yaw + Math.PI;
					act( { type: 'npcs', at: [ player.x + Math.sin( y ) * 4, player.z + Math.cos( y ) * 4 ] } );
					say( 'A slime, 4 m ahead (if it can stand there)' );
					break;

				}
				say( `!slimes on, off or here (now ${ sim.npcs.enabled ? 'on' : 'off' }, ${ sim.npcs.list.size } about)` );
				break;

			}
			case 'heal':
				vitals.revive();
				say( 'Healed' );
				break;
			case 'fly':
				player.fly = ! player.fly; player.vy = 0;
				say( player.fly ? 'Flying: Space up, C down, Shift fast; !fly again to land' : 'Landing' );
				break;
			case 'tp': {

				const [ x, z ] = args.map( Number ), lim = world.size / 2 - 10;
				if ( ! Number.isFinite( x ) || ! Number.isFinite( z ) ) { say( '!tp x z (see !pos)' ); break; }
				player.x = THREE.MathUtils.clamp( x, - lim, lim ); player.z = THREE.MathUtils.clamp( z, - lim, lim );
				player.y = groundAt( player.x, player.z ) + ( player.fly ? 20 : 0 ); player.vy = 0;
				say( `Moved to ${ player.x.toFixed( 0 ) } ${ player.z.toFixed( 0 ) }` );
				break;

			}
			case 'time': {

				const h = parseHour( args[ 0 ] ?? '' );
				if ( h === null ) { say( '!time HH:MM, or dawn, morning, noon, afternoon, evening, sunset, night, midnight' ); break; }
				timeAct( { hour: h } );
				say( `Time set to ${ fmtHour( h ) }` );
				break;

			}
			case 'timespeed': {

				const i = TIME_SPEEDS[ args[ 0 ] ];
				if ( i === undefined ) { say( `!timespeed stop, normal (a day in 24 minutes) or fast (4 minutes); now ${ SPEEDS[ speed ].name }` ); break; }
				timeAct( { rate: SPEEDS[ i ].rate } );
				say( `Time ${ SPEEDS[ i ].name }` );
				break;

			}
			case 'day': {

				const n = parseInt( args[ 0 ], 10 );
				if ( ! Number.isFinite( n ) || n === 0 || Math.abs( n ) > 1000 ) { say( `!day +1 or !day -1 (now day ${ day + 1 }, ${ phaseName( moonAge() ) })` ); break; }
				timeAct( { dayStep: n } );
				say( `Day ${ day + n + 1 }: ${ phaseName( moonAge( day + n ) ) }` );
				break;

			}
			case 'moon': {

				const want = MOONS[ args[ 0 ] ];
				if ( want === undefined ) { say( `!moon ${ Object.keys( MOONS ).join( ', ' ) } (now ${ phaseName( moonAge() ) })` ); break; }
				// the nearest night ahead (tonight included) with that phase (at its midnight), then that night's hour
				// when the moon is highest; the phase as it is at that very time
				const off = ( a ) => Math.abs( ( ( a - want ) % 1 + 1.5 ) % 1 - 0.5 );
				let k = 0;
				for ( let i = 1; i < LUNAR; i ++ ) if ( off( moonAge( day + i, 24 ) ) < off( moonAge( day + k, 24 ) ) - 1e-6 ) k = i;
				let best = 24, top = - 2;
				for ( let h = 19.5; h <= 29.5; h += 0.25 ) { const y = moonAt( h % 24, moonAge( day + k, h ) ).dir.y; if ( y > top ) { top = y; best = h; } }
				const d = day + k + ( best >= 24 ? 1 : 0 ), h = best % 24;
				timeAct( { dayStep: d - day, hour: h } );
				say( `Day ${ d + 1 }, ${ fmtHour( h ) }: ${ phaseName( moonAge( d, h ) ) }` );
				break;

			}
			case 'fog': {

				if ( args[ 0 ] === 'auto' ) { timeAct( { fog: null } ); say( 'Fog: as it comes (some mornings)' ); break; }
				const i = FOG_NAMES.indexOf( args[ 0 ] );
				if ( i < 0 ) { say( `!fog ${ FOG_NAMES.join( ', ' ) }, auto` ); break; }
				timeAct( { fog: i } );
				say( `Fog: ${ FOGS[ i ].name }` );
				break;

			}
			case 'give': {

				// !give wood, !give wood 999, !give stone 50 X5S6 (the amount and the player in either order)
				const item = { log: 'log', logs: 'log', wood: 'log', stone: 'stone', stones: 'stone', rock: 'stone', rocks: 'stone' }[ args[ 0 ] ];
				if ( ! item ) { say( '!give wood | stone [amount] [player ID] — e.g. !give wood 999, !give stone 50 X5S6' ); break; }
				let n = 1, who = null;
				for ( const a of args.slice( 1 ) ) { if ( /^\d+$/.test( a ) ) n = Math.min( 999, Math.max( 1, parseInt( a, 10 ) ) ); else who = a.toUpperCase(); } // (999: all she can carry of a thing)
				const what = `${ n } ${ item === 'log' ? ( n === 1 ? 'log' : 'logs' ) : ITEMS.stone.name.toLowerCase() }`;
				if ( ! who || who === shortId( myId() ) ) { inv.add( item, n ); break; }
				const m = session?.members.find( ( q ) => shortId( q.id ) === who );
				if ( ! m ) { say( `No player with the ID ${ who } here (IDs: the Players page)` ); break; }
				act( { type: 'give', to: m.id, items: { [ item ]: n } } );
				say( `Gave ${ m.name } ${ what }` );
				break;

			}
			case 'save':
				saveNow().then( ( ok ) => say( ok ? ( owner() ? 'Saved (the world and what you carry)' : 'Saved what you carry (the world is the host\'s to save)' ) : 'Could not save (see the console)' ) );
				break;
			case 'weather': {

				if ( ! WEATHERS.includes( args[ 0 ] ) ) { say( `!weather ${ WEATHERS.join( ', ' ) } (now: ${ env.weather })` ); break; }
				timeAct( { weather: args[ 0 ] === 'auto' ? null : args[ 0 ], cover: null } );
				say( args[ 0 ] === 'auto' ? 'The weather changes by itself again' : `Weather: ${ args[ 0 ] }` );
				break;

			}

		}

	};
	onCommand = command;

	// ---------------------------------------------------------------- the game menu (Esc, ☰): settings, players, quit
	// graphics settings: some apply at once, some (built when the world is) on the next start; all are kept
	// (settings.js) and read back through q, as if they were in the URL
	const near = ( list, v ) => list.reduce( ( b, x, i ) => ( Math.abs( Math.log( x / v ) ) < Math.abs( Math.log( list[ b ] / v ) ) ? i : b ), 0 );
	const FARS = [ 1000, 4000, 12000, 24000 ], SENS = [ 0.5, 0.75, 1, 1.5, 2 ];
	const onOff = [ 'off', 'on' ];
	let sens = THREE.MathUtils.clamp( num( 'sens', 1 ), 0.25, 4 );
	let showStats = THREE.MathUtils.clamp( num( 'fps', 0 ), 0, 2 ); // 0 nothing, 1 fps, 2 the full readout
	const saved = ( param, def ) => ( { param, current: q.get( param ) ?? def, def } );
	const graphicsRows = [
		{ heading: 'display' },
		{ label: 'Show FPS', options: [ 'off', 'FPS · CPU · GPU', 'all stats' ], get: () => showStats, set: ( i ) => { showStats = i; saveSetting( 'fps', i ); hud.textContent = ''; }, hint: 'top left: frames a second, and the CPU and GPU time a frame' },
		{ label: 'Resolution', options: [ '100 %', '75 %', '50 %' ], values: [ '1', '0.75', '0.5' ], ...saved( 'res', touch ? '0.75' : '1' ), hint: 'of the screen, up to 1920 × 1080' },
		{ label: 'Anti-aliasing', options: [ 'off', '4× MSAA' ], values: [ '1', '4' ], ...saved( 'msaa', '4' ) },
		{ label: 'View distance', options: [ '1 km', '4 km', '12 km', '24 km' ], get: () => near( FARS, camera.far ), set: ( i ) => { camera.far = FARS[ i ]; camera.updateProjectionMatrix(); uFar.value = camera.far; saveSetting( 'far', FARS[ i ] ); } },
		{ heading: 'shadows' },
		{ label: 'Shadow quality', options: [ 'high', 'medium', 'low' ], values: [ '4096', '2048', '1024' ], ...saved( 'shadow', touch ? '2048' : '4096' ) },
		{ label: 'Shadow distance', options: [ '70 m', '300 m' ], values: [ '0', '3' ], ...saved( 'csm', touch ? '0' : '3' ), hint: 'far: trees shade the hills (+~1 ms)' },
		{ label: 'Shadow updates', options: [ 'every frame', 'every 2nd' ], get: () => shadowEvery - 1, set: ( i ) => { shadowEvery = i + 1; saveSetting( 'shadowEvery', shadowEvery ); } },
		{ heading: 'nature' },
		{ label: 'Grass', options: [ 'full', 'low', 'off' ], values: [ 'full', 'low', 'off' ], ...saved( 'grass', touch ? 'low' : 'full' ) },
		{ label: 'Grass sway', options: onOff, values: [ '0', '1' ], ...saved( 'wind', '1' ) },
		{ label: 'Distant trees', options: [ 'full', 'simplified' ], values: [ '0', '1' ], ...saved( 'impostors', touch ? '1' : '0' ) },
		{ heading: 'effects' },
		{ label: 'Ambient occlusion', options: onOff, get: () => ( aoMode ? 1 : 0 ), set: ( i ) => { aoMode = i; saveSetting( 'ao', i ); } },
		{ label: 'Outlines', options: onOff, get: () => uOutlines.value, set: ( i ) => { uOutlines.value = i; saveSetting( 'outlines', i ); } },
		{ label: 'Sun shafts', options: onOff, get: () => ( godrays.enabled ? 1 : 0 ), set: ( i ) => { godrays.enabled = i === 1; saveSetting( 'godrays', i ); } },
		{ label: 'Lens flare', options: onOff, get: () => ( flareOn ? 1 : 0 ), set: ( i ) => { flareOn = i === 1; saveSetting( 'flare', i ); } },
		{ heading: 'performance' },
		{ label: 'What costs what here', action: () => benchmark(), text: 'run test (1–2 min)', hint: 'each part off in turn, from where you stand' },
		{ label: 'All settings', action: () => { if ( confirm( 'Put every setting back to its default?' ) ) { clearSettings(); restartGame(); } }, text: 'reset to defaults' }
	];
	const gameRows = [
		{ heading: 'controls' },
		{ label: 'Camera', options: [ 'third person', 'first person' ], get: () => ( thirdPerson ? 0 : 1 ), set: ( i ) => { setView( i === 0 ); saveSetting( 'cam', i ); } },
		{ label: 'Look sensitivity', options: SENS.map( ( s ) => s + '×' ), get: () => near( SENS, sens ), set: ( i ) => { sens = SENS[ i ]; saveSetting( 'sens', sens ); } },
		{ heading: 'voice chat' },
		{ label: 'Microphone', options: [ 'push to talk (T)', 'open', 'off' ], get: () => [ 'ptt', 'open', 'off' ].indexOf( micInput ), set: ( i ) => { micInput = [ 'ptt', 'open', 'off' ][ i ]; if ( voice ) voice.input = micInput; saveSetting( 'mic', micInput ); updateVoiceHud(); }, hint: 'open: always on (headphones help)' },
		{ label: 'Voices', options: [ 'off', '50 %', '100 %', '150 %' ], get: () => VOICE_VOLS.indexOf( voiceVol ), set: ( i ) => { voiceVol = VOICE_VOLS[ i ]; if ( voice ) voice.volume = voiceVol; saveSetting( 'voiceVol', i ); } },
		{ heading: 'minimap' },
		{ label: 'Zoom', options: [ 'close', 'medium', 'far' ], get: () => MAP_ZOOMS.indexOf( minimap.mPerPx ), set: ( i ) => { minimap.mPerPx = MAP_ZOOMS[ i ]; saveSetting( 'mapZoom', i ); } },
		{ label: 'Turns', options: [ 'with the camera', 'north up' ], get: () => ( minimap.northUp ? 1 : 0 ), set: ( i ) => { minimap.northUp = i === 1; saveSetting( 'mapNorth', i ); } }
	];
	// the restart a saved setting needs: solo (not opened to friends), the page reloads into the same world; online,
	// leaving would drop out of the session, so it waits for the next game
	const restartGame = () => location.assign( `${ location.pathname }?solo=1&seed=${ seed }&slot=${ encodeURIComponent( slot ) }${ soloCheats ? '&cheats=1' : '' }` );
	const controls = document.createElement( 'div' );
	controls.className = 'controls';
	const keyRows = touch ? [
		[ 'left thumb', 'move (push further: run)' ], [ '⤒', 'jump' ], [ '✊', 'punch / attack' ], [ '⛨', 'block (hold)' ], [ '🗡️', 'next weapon' ], [ '↻', 'dodge roll' ], [ '⤓', 'crouch' ],
		[ '👁', 'third / first person' ], [ 'right side', 'look around' ], [ '💬', 'chat' ], [ '🎤', 'push to talk (hold)' ], [ '👥', 'players' ], [ 'minimap', 'the full map' ], [ '☰', 'this menu' ]
	] : [
		[ 'W A S D', 'move' ], [ 'Shift', 'run' ], [ 'Space', 'jump' ], [ 'C', 'crouch (hold)' ], [ 'Z', 'dodge roll' ], [ 'left click', 'punch / attack (in the air with the greatsword: a jumping slash)' ],
		[ 'right click', 'block (hold)' ], [ 'E', 'weapon wheel (hold, point, let go; a tap: the next one)' ], [ '1 2 3', 'fists, sword & shield, greatsword' ], [ 'Q', 'lock on (Q again: let go; a flick of the mouse: the next target)' ], [ 'V', 'third / first person' ], [ 'F', 'action: open or close a door, sit by the fire / stand up' ], [ 'B', 'build: the build menu (then click: place, R: turn, wheel: piece, G: wood / stone, F: make the piece looked at of that, X held: take down, B: the menu, right click: stop)' ], [ 'I', 'inventory' ], [ 'M', 'the map' ], [ 'T', 'push to talk (hold)' ], [ 'Enter', 'chat' ], [ 'Tab', 'players' ], [ 'Esc', 'this menu' ]
	];
	for ( const [ k, what ] of keyRows ) {

		const r = document.createElement( 'div' );
		r.className = 'key-row';
		const kb = document.createElement( 'kbd' ); kb.textContent = k;
		const w = document.createElement( 'span' ); w.textContent = what;
		r.append( kb, w );
		controls.append( r );

	}
	const tip = document.createElement( 'p' );
	tip.className = 'tip';
	tip.textContent = 'The full map is in this menu (or click the minimap): click it to set a waypoint — your friends see it in your colour. Deep water: you swim. When the host allows cheats, type !help in the chat for the commands (flying, time of day, the moon, the weather).';
	controls.append( tip );
	// ---------------------------------------------------------------- the voice HUD: a pill (bottom right; a button to
	// hold on a touch screen) — hold T to talk / talking / open mic / microphone blocked; hidden without voice chat
	const voiceHud = document.createElement( 'button' );
	voiceHud.id = 'voice-hud'; voiceHud.hidden = true;
	// (bottom right, together: the players button and this pill — #corner)
	const corner = document.createElement( 'div' );
	corner.id = 'corner';
	corner.append( voiceHud );
	const partyBtn = document.querySelector( '#party-ui .party-btn' );
	if ( partyBtn ) corner.append( partyBtn );
	document.body.appendChild( corner );
	const talk = ( on ) => { voice?.talk( on ); updateVoiceHud(); };
	for ( const t of [ 'click', 'mousedown' ] ) voiceHud.addEventListener( t, ( e ) => e.stopPropagation() );
	voiceHud.addEventListener( 'pointerdown', ( e ) => { e.preventDefault(); e.stopPropagation(); voiceHud.setPointerCapture?.( e.pointerId ); talk( true ); } );
	for ( const t of [ 'pointerup', 'pointercancel', 'lostpointercapture' ] ) voiceHud.addEventListener( t, () => talk( false ) );
	let voiceHudText = '';
	function updateVoiceHud() {

		const st = voice?.state ?? 'none';
		const on = st !== 'none' && st !== 'unavailable' && micInput !== 'off';
		voiceHud.hidden = ! on;
		if ( ! on ) return;
		const tx = voice.transmitting;
		const text = st === 'denied' ? '🎤 microphone blocked' : st === 'asking' ? '🎤 allow the microphone…' : micInput === 'open' ? ( voice.speaking ? '🎤 talking' : '🎤 open mic' ) : tx ? '🎤 talking' : touch ? '🎤 hold to talk' : '🎤 hold T to talk';
		if ( text !== voiceHudText ) { voiceHud.textContent = text; voiceHudText = text; }
		voiceHud.classList.toggle( 'live', tx );
		voiceHud.classList.toggle( 'blocked', st === 'denied' );

	}

	// ---------------------------------------------------------------- the map (map.js): the minimap and the menu's (M)
	// Map page, painted from the world's grids — the far land darker, under the world. Players in their colours (by
	// when they joined); a waypoint, set on the full map, goes out in my pose: the others see it in my colour
	const PLAYER_COLORS = [ '#ffd25a', '#5ec8ff', '#ff86bd', '#8fe388' ];
	const colorOf = ( id ) => PLAYER_COLORS[ ( session?.member( id )?.order ?? 0 ) % PLAYER_COLORS.length ];
	const layerOf = ( grid, dim, trees ) => ( { image: paintMap( grid, SEA, dim, trees ), x0: grid.x0, z0: grid.z0, spacing: grid.spacing, cols: grid.cols } );
	const mapT0 = performance.now();
	const mapLayers = [ layerOf( world.maps.coarse, 0.62 ), layerOf( world.maps.fine, 1, world.trees ) ];
	const mapMs = performance.now() - mapT0;
	let waypoint = null;
	const mapMarkers = () => {

		const list = [ { kind: 'spawn', x: world.spawn.x, z: world.spawn.z } ];
		const mine = colorOf( session?.me );
		if ( waypoint ) list.push( { kind: 'waypoint', x: waypoint[ 0 ], z: waypoint[ 1 ], color: mine, mine: true } );
		for ( const p of coop?.players.values() ?? [] ) {

			if ( ! p.pose ) continue;
			const c = colorOf( p.id );
			if ( Array.isArray( p.pose.wp ) && p.pose.wp.length === 2 && p.pose.wp.every( Number.isFinite ) ) list.push( { kind: 'waypoint', x: p.pose.wp[ 0 ], z: p.pose.wp[ 1 ], color: c } );
			list.push( { kind: 'player', x: p.pose.x, z: p.pose.z, facing: Math.PI - p.pose.yaw, color: c, name: p.name } );

		}

		list.push( { kind: 'me', x: player.x, z: player.z, facing: hero ? Math.PI - hero.yaw : - player.yaw, color: mine, name } );
		return list;

	};
	const minimap = createMinimap( { layers: mapLayers, onClick: () => openMenu( 'map' ) } );
	// under it: the moon, the weather, the time (ui/skybar.js)
	const skybar = createSkybar( document.getElementById( 'minimap' ) );
	const MAP_ZOOMS = [ 0.8, 1.4, 2.6 ]; // m per px: close, medium, far
	minimap.mPerPx = MAP_ZOOMS[ THREE.MathUtils.clamp( num( 'mapZoom', 1 ), 0, 2 ) ];
	minimap.northUp = q.get( 'mapNorth' ) === '1';
	// M: the full map, opened and closed (the minimap stays up)
	const toggleMap = () => { if ( menu.isOpen && menu.page === 'map' ) menu.close(); else if ( ! menu.isOpen && ! creator?.open && ! benching ) openMenu( 'map' ); };
	const fullMap = createFullMap( { layers: mapLayers, half: world.size / 2, markers: mapMarkers, me: () => player, onWaypoint: ( w ) => { waypoint = w; } } );
	const players = document.createElement( 'div' );
	players.append( ui.panel );
	const quit = () => {

		if ( session?.isOwner && ! confirm( 'Quit? This ends the session for everyone.' ) ) return;
		if ( ! session && ! confirm( 'Quit to the title screen?' ) ) return;
		if ( session?.isOwner ) session.end(); else session?.leave();
		setTimeout( () => location.assign( location.pathname ), session ? 300 : 0 );

	};
	// the friend code, on the menu's first page too (as on Players): to hand it out at a glance — copy the code or the
	// invite link; playing solo, the way to open the world
	const invite = document.createElement( 'div' );
	invite.className = 'menu-invite';
	let inviteFor;
	const copyBtn = ( text, value ) => {

		const b = document.createElement( 'button' );
		b.textContent = text;
		b.onclick = async () => { try { await navigator.clipboard.writeText( value() ); b.textContent = 'copied'; setTimeout( () => { b.textContent = text; }, 1500 ); } catch { prompt( text, value() ); } };
		return b;

	};
	const refreshInvite = () => {

		const code = session?.code ?? null;
		if ( inviteFor === code ) return;
		inviteFor = code;
		invite.replaceChildren();
		if ( code ) {

			const label = document.createElement( 'div' ); label.className = 'label'; label.textContent = 'Friend code';
			const c = document.createElement( 'div' ); c.className = 'code'; c.textContent = code;
			const row = document.createElement( 'div' ); row.className = 'buttons';
			row.append( copyBtn( 'copy code', () => code ), copyBtn( 'copy invite link', () => `${ location.origin }${ location.pathname }?join=${ code }` ) );
			const hint = document.createElement( 'div' ); hint.className = 'hint'; hint.textContent = 'Friends join with Join a game → this code, or open the link.';
			invite.append( label, c, row, hint );

		} else {

			const b = document.createElement( 'button' ); b.className = 'primary'; b.textContent = 'Open to friends';
			b.onclick = async () => { b.disabled = true; b.textContent = 'opening…'; try { await openToFriends(); } catch ( e ) { b.disabled = false; b.textContent = 'Open to friends'; ui.toast( 'could not open: ' + e.message ); } menu.refresh(); };
			const hint = document.createElement( 'div' ); hint.className = 'hint'; hint.textContent = 'Playing solo: open your world and you get a code to give friends (up to 4 players).';
			invite.append( b, hint );

		}

	};
	let keepUnlocked = false; // (the menu closed for the creator or the test: not back to the game yet)
	const closeMenuFor = ( f ) => { keepUnlocked = true; menu.close(); keepUnlocked = false; f(); };
	const menu = createGameMenu( {
		nav: [
			{ label: 'Resume', action: () => menu.close(), primary: true },
			{ label: 'Map', page: 'map' },
			{ label: 'Character', action: () => closeMenuFor( () => toggleCreator( true ) ) },
			{ label: 'Players', page: 'players' },
			{ label: 'Settings', page: 'settings' },
			{ label: 'Controls', page: 'controls' },
			{ label: 'Quit', action: quit, danger: true }
		],
		pages: {
			players: { title: 'Players', el: players, rows: [
				{ label: 'Allow cheats', options: onOff, get: () => ( cheatsOn() ? 1 : 0 ), set: ( i ) => setCheats( i === 1 ), disabled: () => ! canAllowCheats(),
					hint: 'chat commands for everyone here: flying, time of day, moon, weather (!help)' + ( canAllowCheats() ? '' : ' — the host decides' ) },
				{ label: 'Voice chat', options: [ 'none', 'proximity', 'global' ], get: () => [ 'none', 'proximity', 'global' ].indexOf( session?.config.voice ?? 'none' ), set: ( i ) => session?.setConfig( { voice: [ 'none', 'proximity', 'global' ][ i ] } ),
					disabled: () => ! session?.isOwner, show: () => !! session, hint: 'proximity: voices come from the characters and fade with distance' }
			] },
			settings: { title: 'Settings', tabs: { Graphics: graphicsRows, Game: gameRows } },
			controls: { title: 'Controls', el: controls },
			map: { title: 'Map', el: fullMap.el }
		},
		home: { el: invite, refresh: refreshInvite },
		summary: () => [
			`${ worldName || 'World' } · seed ${ seed }`,
			`Day ${ day + 1} · ${ fmtHour( hour ) } · ${ phaseName( moonAge() ) }`,
			session ? `Online · ${ session.members.length } of 4 players · code ${ session.code }` : 'Solo',
			cheatsOn() ? 'Cheats allowed (!help in the chat)' : ''
		].filter( Boolean ).join( '\n' )
	} );
	menu.setRestart( session ? { text: 'Applies the next time you start or join a game.' } : { text: 'Restart to apply (the same world; moved crates and balls reset).', action: restartGame } );
	menu.onPage( ( p ) => ui.toggle( p === 'players' ) );
	menu.onPage( ( p ) => fullMap.setActive( p === 'map' ) );
	const openMenu = ( page = null ) => {

		if ( creator?.open ) toggleCreator( false );
		menu.open( page );
		menuOpenedAt = performance.now();
		player.keys.clear(); moves.block( false ); talk( false );
		start.classList.add( 'hidden' );
		if ( document.pointerLockElement ) document.exitPointerLock();

	};
	let menuOpenedAt = 0;
	menu.onClose( () => { if ( ! keepUnlocked ) lock(); } );
	cheatsChanged();
	document.getElementById( 'menu-btn' ).addEventListener( 'click', ( e ) => { e.stopPropagation(); if ( menu.isOpen ) menu.close(); else openMenu(); } );
	if ( q.get( 'hud' ) === '1' ) openMenu( 'settings' );

	// the benchmark (bench.js): each part off in turn, from where the player stands; the report in a panel to copy
	const benchPanel = document.createElement( 'div' );
	benchPanel.id = 'bench'; benchPanel.hidden = true;
	benchPanel.innerHTML = '<pre></pre><div class="buttons"><button class="copy">copy</button><button class="close">close</button></div>';
	document.body.appendChild( benchPanel );
	for ( const t of [ 'click', 'pointerdown' ] ) benchPanel.addEventListener( t, ( e ) => e.stopPropagation() );
	const benchText = benchPanel.querySelector( 'pre' );
	const selectReport = () => { const r = document.createRange(); r.selectNodeContents( benchText ); const sel = getSelection(); sel.removeAllRanges(); sel.addRange( r ); };
	benchPanel.querySelector( '.copy' ).addEventListener( 'click', () => {

		const b = benchPanel.querySelector( '.copy' );
		// (the clipboard needs https and a tap; where it's refused, the report is selected for the phone's own copy)
		const done = () => { b.textContent = 'copied'; };
		const fallback = () => { selectReport(); b.textContent = 'selected: copy it'; try { if ( document.execCommand( 'copy' ) ) done(); } catch ( e ) { /* the selection stays */ } };
		if ( navigator.clipboard?.writeText ) navigator.clipboard.writeText( benchText.textContent ).then( done, fallback ); else fallback();

	} );
	benchPanel.querySelector( '.close' ).addEventListener( 'click', () => { benchPanel.hidden = true; openMenu( 'settings' ); } );
	let benching = false;
	const benchmark = async () => {

		if ( benching ) return;
		benching = true;
		closeMenuFor( () => {} );
		benchPanel.hidden = false; benchPanel.querySelector( '.buttons' ).hidden = true; benchPanel.querySelector( '.copy' ).textContent = 'copy';
		const rate0 = sim.clock.rate; sim.clock.rate = 0; // (here only: the benchmark holds the light still)
		const hide = ( list ) => () => { const was = list.map( ( m ) => m.visible ); for ( const m of list ) m.visible = false; return () => list.forEach( ( m, i ) => { m.visible = was[ i ]; } ); };
		const set = ( get, put, value ) => () => { const was = get(); put( value ); return () => put( was ); };
		const leaves = world.forest.meshes.filter( ( m ) => [ 'broadleaf', 'bush', 'conifer' ].includes( m.name ) );
		const steps = [
			[ 'sun shadows', set( () => sun.castShadow, ( v ) => { sun.castShadow = v; }, false ) ],
			[ 'sun shafts', set( () => godrays.enabled, ( v ) => { godrays.enabled = v; }, false ) ],
			[ 'ambient occlusion', set( () => aoMode, ( v ) => { aoMode = v; }, 0 ) ],
			[ 'outlines', set( () => uOutlines.value, ( v ) => { uOutlines.value = v; }, 0 ) ],
			[ 'clouds', set( () => cloudsOn.value, ( v ) => { cloudsOn.value = v; }, 0 ) ],
			[ 'all trees and bushes', hide( world.treeMeshes ) ],
			[ 'leaves (near trees, bushes)', hide( leaves ) ],
			[ 'shadows on the leaves', () => { for ( const m of leaves ) m.receiveShadow = false; return () => { for ( const m of leaves ) m.receiveShadow = true; }; } ],
			[ 'far tree cards', hide( world.forest.cards ) ],
			[ 'grass', hide( world.parts.grass ) ],
			[ 'flowers', hide( world.parts.flowers ) ],
			[ 'rocks', hide( world.parts.rocks ) ],
			...( hero ? [ [ 'character', hide( [ hero.vrm.scene ] ) ] ] : [] )
		];
		const report = await runBenchmark( {
			steps,
			sample: () => ( { gpu: gpuTimed ? gpuRender + gpuCompute : null, render: gpuRender, compute: gpuCompute, cpu: cpuMs } ),
			onProgress: ( t ) => { benchText.textContent = t; }
		} );
		sim.clock.rate = rate0;
		benchText.textContent = `${ W }×${ H }, at ${ player.x.toFixed( 0 ) }, ${ player.z.toFixed( 0 ) }\n${ report }`;
		benchPanel.querySelector( '.buttons' ).hidden = false;
		benching = false;

	};
	// the creator: the camera turns to face her (third person), the mouse is freed to use the panel
	const toggleCreator = ( v ) => {

		if ( ! creator ) return;
		creator.toggle( v );
		document.body.classList.toggle( 'creating', creator.open ); // (hides the touch controls and the overlay)
		if ( ! creator.open ) return;
		if ( document.pointerLockElement ) document.exitPointerLock();
		setView( true );
		player.yaw = hero.yaw; player.pitch = - 0.02;

	};

	// ---------------------------------------------------------------- pointer lock (mouse)
	// a click captures the mouse; losing it (Esc) opens the menu, unless the chat, the creator or the test took it.
	// Never on a touch screen: a phone grants the lock to the tap, and then every touch goes to the canvas, none to
	// the joystick
	// The lock is granted a moment later (pointerlockchange), so the overlay stays hidden meanwhile. Chrome refuses a
	// new lock for a short while after the player leaves one with Esc ("The user has exited the lock before this
	// request was completed"): a click that closes the menu right away would be refused, and asked for again. So a
	// refused lock is asked for again, quietly, every 250 ms for up to 4 s (the click still counts as the player's for
	// a few seconds); only then does the overlay ask for a click
	let lockTry = 0;
	const lock = () => {

		if ( touch ) return;
		const want = () => document.pointerLockElement !== canvas && ! menu.isOpen && ! chat.typing && ! creator?.open && ! bv.menuOpen;
		const t0 = performance.now(), my = ++ lockTry;
		const ask = () => {

			if ( my !== lockTry || ! want() ) return;
			const refused = ( e ) => {

				if ( my !== lockTry || ! want() ) return;
				if ( performance.now() - t0 < 4000 ) { setTimeout( ask, 250 ); return; }
				console.warn( 'pointer lock refused:', e?.message ?? e );
				start.classList.toggle( 'hidden', q.get( 'overlay' ) === '0' );

			};
			try {

				const p = canvas.requestPointerLock();
				if ( p?.catch ) p.catch( refused );
				else document.addEventListener( 'pointerlockerror', refused, { once: true } ); // (no promise: an older browser)

			} catch ( e ) { refused( e ); }

		};
		start.classList.add( 'hidden' );
		ask();

	};
	let wasLocked = false;
	if ( ! touch ) {

		start.addEventListener( 'click', () => lock() );
		canvas.addEventListener( 'click', () => { if ( ! menu.isOpen ) lock(); } );
		document.addEventListener( 'pointerlockchange', () => {

			const locked = document.pointerLockElement === canvas;
			start.classList.toggle( 'hidden', locked || menu.isOpen || chat.typing || q.get( 'overlay' ) === '0' );
			if ( wasLocked && ! locked && ! chat.typing && ! creator?.open && ! menu.isOpen && ! bv.menuOpen && ! benching ) openMenu();
			wasLocked = locked;

		} );

	}
	// touch screens: a tap starts; the joystick, look area and buttons (touch.js)
	if ( touch ) {

		// a tap starts: full screen and locked to landscape where the browser allows it (Android Chrome; an iPhone
		// can't lock, the rotate notice in index.html asks instead)
		start.addEventListener( 'click', () => {

			start.classList.add( 'hidden' );
			const el = document.documentElement;
			if ( ! document.fullscreenElement && el.requestFullscreen ) el.requestFullscreen( { navigationUI: 'hide' } ).then( () => screen.orientation?.lock?.( 'landscape' ) ).catch( () => {} );

		} );
		setupTouch( {
			player,
			look: ( dx, dy ) => { player.yaw -= dx * 0.006 * sens; player.pitch = THREE.MathUtils.clamp( player.pitch - dy * 0.006 * sens, - 1.5, 1.5 ); },
			toggleView: () => setView( ! thirdPerson ),
			toggleFly: () => { if ( cheatsOn() ) { player.fly = ! player.fly; player.vy = 0; } }, // (its button: shown while cheats are allowed)
			moves,
			openCreator: null
		} );

	}
	document.addEventListener( 'mousemove', ( e ) => {

		if ( document.pointerLockElement !== canvas ) return;
		recenter = null;
		// locked on: the camera follows the target; a sideways flick moves the lock (up and down still look)
		if ( wheel.open ) { wheel.move( e.movementX, e.movementY ); return; } // (pointing at a weapon: the view holds still)
		if ( lockOn.target ) lockOn.look( e.movementX, lockTargets() );
		else player.yaw -= e.movementX * 0.0022 * sens;
		player.pitch = THREE.MathUtils.clamp( player.pitch - e.movementY * 0.0022 * sens, - 1.5, 1.5 );

	} );
	window.addEventListener( 'keydown', ( e ) => {

		if ( chat.typing || e.target?.closest?.( 'input, textarea' ) ) return;
		if ( e.code === 'Escape' && bv.menuOpen ) { bv.closeMenu(); return; }
		if ( bv.menuOpen && e.code === 'KeyB' ) { if ( ! e.repeat ) bv.closeMenu(); return; }
		if ( bv.menuOpen && e.code !== 'KeyG' ) return;
		if ( e.code === 'Escape' ) {

			// (the menu: a page back, then closed; Esc that just freed the mouse opened it — not closed at once)
			if ( menu.isOpen ) { if ( performance.now() - menuOpenedAt > 300 ) menu.back(); } else if ( ! creator?.open && ! benching ) openMenu();
			return;

		}
		if ( e.code === 'KeyM' ) { if ( ! e.repeat ) toggleMap(); return; }
		if ( menu.isOpen ) return;
		player.keys.add( e.code );
		switch ( e.code ) {

			case 'KeyB': if ( ! e.repeat ) buildKey(); break;
			case 'KeyI': if ( ! e.repeat ) inv.toggle(); break;
			case 'KeyR': if ( bv.active ) bv.turn(); break;
			case 'Digit4': case 'Digit5': case 'Digit6': case 'Digit7': case 'Digit8': case 'Digit9': case 'Digit0': if ( bv.active ) bv.select( PIECE_TYPES.findIndex( ( t ) => PIECES[ t ].key === e.code.slice( 5 ) ) ); break;
			case 'KeyG': if ( bv.active && ! e.repeat ) bv.nextMat(); break;
			case 'KeyZ': if ( ! e.repeat ) moves.roll(); break;
			case 'KeyQ': if ( ! e.repeat ) toggleLock(); break;
			case 'KeyE': if ( ! e.repeat && ! bv.active ) wheel.show(); break;
			case 'Digit1': case 'Digit2': case 'Digit3': if ( bv.active ) bv.select( PIECE_TYPES.findIndex( ( t ) => PIECES[ t ].key === e.code.slice( 5 ) ) ); else equip( WEAPONS[ + e.code.slice( 5 ) - 1 ] ); break;
			case 'KeyV': setView( ! thirdPerson ); break;
			case 'KeyF': if ( ! e.repeat ) { if ( bv.active ) restylePiece(); else action(); } break;
			case 'KeyT': if ( ! e.repeat ) talk( true ); break;

		}

	} );
	window.addEventListener( 'keyup', ( e ) => { player.keys.delete( e.code ); if ( e.code === 'KeyT' ) talk( false ); if ( e.code === 'KeyE' ) wheel.hide(); } );
	window.addEventListener( 'blur', () => { player.keys.clear(); moves.block( false ); talk( false ); wheel.cancel(); } );
	// building (B): bare-handed and on foot; the mouse wheel chooses the piece
	const toggleBuild = ( on = ! bv.active ) => {

		if ( on && ( player.fly || player.swim || player.act.down > 0 || player.act.sit > 0 ) ) return;
		if ( on ) { if ( player.climb ) player.climb.stowed = null; equip( 'fists' ); moves.block( false ); lockOn.release?.(); } // (building: bare hands, after a climb too)
		bv.toggle( on );

	};
	// B: building — the build menu (the mouse freed for it; a piece picked, back to aiming); B again: the menu again
	const buildKey = () => {

		if ( ! bv.active ) { toggleBuild( true ); if ( bv.active ) bv.openMenu(); }
		else if ( bv.menuOpen ) bv.closeMenu();
		else bv.openMenu();

	};
	bv.onMenu( ( open ) => { if ( open ) { player.keys.clear(); if ( document.pointerLockElement ) document.exitPointerLock(); } else if ( ! menu.isOpen ) lock(); } );
	window.addEventListener( 'wheel', ( e ) => { if ( bv.active && document.pointerLockElement === canvas ) bv.select( Math.sign( e.deltaY ), true ); }, { passive: true } );
	const placePiece = () => {

		const p = bv.place();
		if ( ! p || ! inv.take( costOf( p.type, p.mat ) ) ) return;
		act( { type: 'build', p } );

	};
	// (F in build mode) the piece I look at made of the chosen material: paid now, the old given back (worldstate.js)
	const restylePiece = () => {

		const r = bv.restyle();
		if ( ! r ) return;
		if ( ! inv.take( r.cost ) ) { chat.system( 'Not enough to make it of that' ); return; }
		act( { type: 'restyle', id: r.id, mat: r.mat } );

	};
	inv.onChange = () => { bv.refreshCosts(); playerDirty = true; };

	// ---------------------------------------------------------------- frame
	const frame = () => {

		if ( hero ) { EYE = hero.eyeHeight; CAM_HEIGHT = EYE + 0.05; } // (her height: the creator)
		// the other players as drawn (their feet): the camera stays out of them
		const bodiesNear = [];
		for ( const p of coop?.players.values() ?? [] ) if ( p.pose && ! p.left ) bodiesNear.push( p.pose );
		const inBody = ( x, y, z, P, r ) => Math.hypot( x - P.x, z - P.z ) < r && y > P.y - 0.2 && y < P.y + 1.9;
		if ( thirdPerson ) {

			const pitch = THREE.MathUtils.clamp( player.pitch - CAM_TILT, - 1.25, 0.9 ), cp = Math.cos( pitch );
			const fx = - Math.sin( player.yaw ) * cp, fy = Math.sin( pitch ), fz = - Math.cos( player.yaw ) * cp;
			// (swimming: aimed higher than her head, just over the water — room for the camera above the surface)
			camLift += ( ( player.swim ? Math.max( 0, SEA + 0.85 - ( player.y + CAM_HEIGHT ) ) : 0 ) - camLift ) * ( 1 - Math.exp( - 4 * frameDt ) );
			// (the creator open: in close, on her middle)
			camClose += ( ( creator?.open ? 1 : 0 ) - camClose ) * ( 1 - Math.exp( - 5 * frameDt ) );
			// (indoors — a floor or roof over her head: in closer and lower, under the ceiling; eased in and out)
			const ceil = layout.ceilingAt( player.x, player.z, player.y + 0.5 );
			camIn += ( ( ceil - player.y < 7 ? 1 : 0 ) - camIn ) * ( 1 - Math.exp( - 4 * frameDt ) );
			const want = CAM_DIST - 1.5 * camClose - 1.3 * camIn;
			// (locked on: over her right shoulder, so she doesn't stand in front of the target)
			camShoulder += ( ( lockOn.target ? 0.65 : 0 ) - camShoulder ) * ( 1 - Math.exp( - 5 * frameDt ) );
			const tx = player.x + Math.cos( player.yaw ) * camShoulder, tz = player.z - Math.sin( player.yaw ) * camShoulder;
			const ty = Math.min( player.y + CAM_HEIGHT - 0.45 * player.crouchK + camLift - 0.6 * camClose * ( hero?.eyeHeight ?? 1.5 ) / 1.5 - 0.25 * camIn, ceil - 0.35 );
			let d = want;
			for ( let i = 1; i <= 24; i ++ ) {

				const t = want * i / 24, cy = ty - fy * t;
				// (above the ground, and above the water: its surface is seen from above only — under it, she'd swim in the
				// sky. The ground as it is under that point: a roof or floor over it is no ground — the ceiling, below)
				if ( Math.max( groundAt( tx - fx * t, tz - fz * t, cy ) + 0.4, SEA + 0.3 ) > cy ) { d = Math.max( 0.7, t - want / 24 ); break; }
				// (under a ceiling there)
				if ( camIn > 0.01 && layout.ceilingAt( tx - fx * t, tz - fz * t, player.y + 0.5 ) - 0.3 < cy ) { d = Math.max( 0.5, t - want / 24 ); break; }
				// (and in front of another player, not inside them)
				if ( bodiesNear.some( ( P ) => inBody( tx - fx * t, ty - fy * t, tz - fz * t, P, 0.42 ) ) ) { d = Math.max( 0.5, t - want / 24 ); break; }

			}
			// (and short of anything solid between her and it: trees, rocks, crates, the dummies, other players — a ball
			// swept back from her head through the controller's world, mover.js)
			if ( mover ) { const k = mover.sweep( tx, ty, tz, - fx * want, - fy * want, - fz * want, 0.22 ); if ( k < 1 ) d = Math.min( d, Math.max( 0.35, want * k - 0.05 ) ); }
			camDist = d < camDist ? d : camDist + ( d - camDist ) * ( 1 - Math.exp( - 4 * frameDt ) ); // in at once, out gently
			camera.position.set( tx - fx * camDist, ty - fy * camDist, tz - fz * camDist );
			camera.rotation.set( pitch, player.yaw, 0 );

		} else {

			// first person: at her eyes as she moves (her head bobs, leans into a punch, crouches), a few cm forward —
			// her body seen below, her head not (character.js setFirstPerson). Eased a little against the clips' jitter
			if ( hero ) {

				hero.eyes( eyeAt ).sub( tmpV.set( player.x, player.y, player.z ) );
				eyeAt.x += - Math.sin( player.yaw ) * 0.06; eyeAt.z += - Math.cos( player.yaw ) * 0.06;
				if ( eyeOff.lengthSq() === 0 || eyeOff.distanceTo( eyeAt ) > 1 ) eyeOff.copy( eyeAt ); else eyeOff.lerp( eyeAt, 1 - Math.exp( - 25 * frameDt ) );
				camera.position.set( player.x + eyeOff.x, player.y + eyeOff.y, player.z + eyeOff.z );

			} else camera.position.set( player.x, player.y + EYE - 0.55 * player.crouchK, player.z );
			camera.rotation.set( player.pitch, player.yaw, 0 );

		}
		slamFx.shakeCamera( camera ); // (a slam nearby)
		// the near plane: 0.5 m (the far distance's depth precision), nearer only while a body is that close — another
		// player, or her (the camera pulled in on a slope); in first person, close enough for her own arms
		let near = 0.5;
		if ( ! thirdPerson && hero ) near = 0.05;
		else {

			const c = camera.position, all = thirdPerson && hero ? [ ...bodiesNear, player ] : bodiesNear;
			for ( const P of all ) {

				const dy = Math.max( 0, P.y + 0.3 - c.y, c.y - ( P.y + 1.5 ) ); // (to the middle line of their body, 0.3–1.5 m up)
				near = Math.min( near, Math.hypot( Math.hypot( c.x - P.x, c.z - P.z ), dy ) - 0.35 );

			}
			// (indoors, or held in by something solid: near enough not to cut away the wall behind her)
			if ( camIn > 0.05 || camDist < CAM_DIST - 0.5 ) near = Math.min( near, 0.12 );
			near = Math.max( 0.08, near );

		}
		if ( Math.abs( near - camera.near ) > 1e-3 ) { camera.near = near; camera.updateProjectionMatrix(); uNear.value = near; }
		camera.updateMatrixWorld();
		uProjInv.value.copy( camera.projectionMatrixInverse );
		uCamWorld.value.copy( camera.matrixWorld );
		uCamPos.value.copy( camera.position );
		camera.getWorldDirection( uCamFwd.value );
		// the sun on screen (for the flare and glare)
		tmp.copy( uSunDir.value ).multiplyScalar( 1000 ).add( camera.position ).project( camera );
		const front = uSunDir.value.dot( uCamFwd.value ) > 0;
		uSunUV.value.set( front ? tmp.x * 0.5 + 0.5 : - 9, front ? 0.5 - tmp.y * 0.5 : - 9 );
		const day = horizonFade( uSunDir.value.y ) * ( keyBody === 'sun' ? 1 : 0 );
		uFlare.value = flareOn ? day * sunVis * Math.min( 1, uSunCol.value.g * 1.4 ) : 0;
		const centre = front ? 1 - THREE.MathUtils.smoothstep( Math.hypot( tmp.x * W / H, tmp.y ), 0.1, 1.3 ) : 0;
		uGlare.value += ( day * sunVis * centre - uGlare.value ) * 0.12;
		if ( shadowN ++ % shadowEvery === 0 ) { placeSun( camera.position ); sun.shadow.needsUpdate = true; if ( csm ) for ( const l of csm.lights ) l.shadow.needsUpdate = true; }
		world.updateTerrainShadow( renderer );
		world.update( camera.position );

		if ( heroLight && hero ) heroLight.update( hero.object.getWorldPosition( tmp ).setY( hero.object.position.y + hero.eyeHeight * 0.55 ) );
		renderer.setRenderTarget( sceneRT );
		renderer.setMRT( sceneMRT );
		renderer.render( scene, camera );
		renderer.setMRT( null );
		renderer.setRenderTarget( gradedRT );
		gradeQuads[ aoMode ].render( renderer );
		renderer.setRenderTarget( null );
		if ( view === 1 ) { const e = godrays.enabled; godrays.enabled = true; godrays.render( renderer, camera ); godrays.enabled = e; quads.mask.render( renderer ); return; }
		godrays.render( renderer, camera );
		( godrays.active ? quads.shafts : quads.plain ).render( renderer );

	};

	let last = performance.now(), fpsT = last, fpsN = 0, fps = 0, n = 0, cpuMs = 0;
	// GPU time a frame (render passes + compute: the meshlet culling), from timestamp queries resolved every frame
	// (the pool holds a few frames); null where the device has none
	const gpuTimed = renderer.backend.trackTimestamp === true;
	let gpuRender = 0, gpuCompute = 0, gpuMs = 0;
	const readGpu = () => {

		if ( ! gpuTimed ) return;
		renderer.resolveTimestampsAsync( 'render' ).then( ( v ) => { if ( v ) gpuRender = v; } );
		renderer.resolveTimestampsAsync( 'compute' ).then( ( v ) => { if ( v ) gpuCompute = v; } );
		gpuMs = gpuMs * 0.9 + ( gpuRender + gpuCompute ) * 0.1;

	};
	// the lock-on (lockon.js): its targets each frame — the other players (their middles) and the training dummies
	const lockOn = createLockOn( camera ), lockFrom = new THREE.Vector3();
	const lockPts = new Map();
	const lockTargets = () => {

		const out = [];
		for ( const d of dummies?.list ?? [] ) out.push( { key: d.key, pos: dummies.aimPoint( d, lockPts.get( d.key ) ?? lockPts.set( d.key, new THREE.Vector3() ).get( d.key ) ) } );
		for ( const v of npcView ) {

			if ( v.st === ST.DEAD ) continue;
			const key = 'slime-' + v.id;
			out.push( { key, pos: slimes.aimPoint( v, lockPts.get( key ) ?? lockPts.set( key, new THREE.Vector3() ).get( key ) ) } );

		}
		for ( const k of lockPts.keys() ) if ( k.startsWith( 'slime-' ) && ! npcView.some( ( v ) => 'slime-' + v.id === k && v.st !== ST.DEAD ) ) lockPts.delete( k );
		for ( const [ id, a ] of avatars.avatars ) {

			const P = coop?.players.get( id )?.pose;
			if ( ! a.hero || ! P ) continue;
			const key = 'player-' + id, v = lockPts.get( key ) ?? lockPts.set( key, new THREE.Vector3() ).get( key );
			out.push( { key, pos: v.set( P.x, P.y + a.hero.eyeHeight * 0.72, P.z ) } );

		}
		return out;

	};
	let recenter = null; // (a yaw the camera eases to)
	const turnToward = ( a, b, rate, dt ) => a + Math.atan2( Math.sin( b - a ), Math.cos( b - a ) ) * ( 1 - Math.exp( - rate * dt ) );
	// Q: lock onto the target nearest the middle of the view, or let go; nothing to lock onto: the camera behind her
	const toggleLock = () => {

		const was = lockOn.target;
		if ( lockOn.toggle( lockTargets(), lockFrom.set( player.x, player.y + 1.2, player.z ) ) ) { recenter = null; return; }
		if ( ! was && hero ) recenter = hero.yaw + Math.PI;

	};
	const gpuText = () => ( gpuTimed ? `   GPU ${ gpuMs.toFixed( 1 ) } ms` : '   GPU –' );
	const loop = () => {

		if ( window.__pauseLoop ) { requestAnimationFrame( loop ); return; } // (tests drive frame() themselves)

		const now = performance.now(), dt = Math.min( 0.05, ( now - last ) / 1000 );
		last = now;
		// locked on: the camera turns to keep the target ahead (movement is relative to it: round the target and to and
		// from it); otherwise a recentring (Q with nothing to lock onto) eases the camera behind her
		const lockT = lockOn.update( dt, lockTargets(), lockFrom.set( player.x, player.y + 1.2, player.z ), innerWidth, innerHeight );
		// (aimed from her, not the camera over her shoulder: then A and D circle the target at the same distance)
		if ( lockT ) player.yaw = turnToward( player.yaw, Math.atan2( player.x - lockT.pos.x, player.z - lockT.pos.z ), 10, dt );
		else if ( recenter !== null ) { player.yaw = turnToward( player.yaw, recenter, 10, dt ); if ( Math.abs( Math.sin( ( player.yaw - recenter ) / 2 ) ) < 0.005 ) recenter = null; }
		// (sitting down by the fire: the camera comes round behind her, a little to one side — her and the fire in view;
		// once she's sat, it's free again)
		else if ( player.act.sit === 1 && thirdPerson ) player.yaw = turnToward( player.yaw, player.seat.yaw + Math.PI + 0.55, 3, dt );
		update( dt );
		frameDt = dt;
		// facing her aim: blocking, punching, or locked on (unless running, flying or swimming: then the way she goes)
		const running = player.keys.has( 'ShiftLeft' ) || player.keys.has( 'ShiftRight' ) || !! player.stick?.run;
		const locked = !! lockT && ! ( running && ! player.act.block ) && ! player.fly && ! player.swim;
		// (shoved, and not steering: she keeps facing where she was and stumbles aside or back)
		const shoved = shoves.speed > 0.5 && ! [ 'KeyW', 'KeyA', 'KeyS', 'KeyD' ].some( ( c ) => player.keys.has( c ) ) && ! ( player.stick && Math.hypot( player.stick.x, player.stick.y ) > 0.12 );
		// (first person: always the way I look — her body under the camera, not turned toward where she steps)
		const aim = player.act.block || player.act.punch >= 0 || player.act.plunge >= 0 || locked || ( shoved && !! hero ) || ( ! thirdPerson && !! hero ) || !! player.climb || player.act.sit > 0;
		const faceYaw = player.climb ? Math.atan2( player.climb.ux, player.climb.uz ) : player.act.sit > 0 ? player.seat.yaw : locked ? Math.atan2( lockT.pos.x - player.x, lockT.pos.z - player.z ) : shoved && hero && ! player.act.block && player.act.punch < 0 ? hero.yaw : player.yaw + Math.PI;
		hero?.update( dt, player, { face: thirdPerson && ! aim ? null : faceYaw, aim } );
		// (the blade, as it moves: the plane of its swing cuts the barrels: myBlow)
		if ( hero && player.act.weapon !== 'fists' ) { blade.prev.copy( blade.tip ); blade.ok = !! hero.bladeAt( blade.tip, blade.base ); }
		dummies?.update( dt );
		camp.update( dt, sim.clock.hour < 6 || sim.clock.hour > 19, camera );
		// the creatures as drawn (between the authority's snapshots, or as stepped here)
		npcView = sim.npcs.view( sim.drawTick( now ), sim.running );
		slimes.update( dt, npcView, camera );
		// hit points and stamina; down long enough: back up at the spawn, whole
		const wasDown = vitals.down > 0;
		vitals.update( dt, { blocking: player.act.block, resting: player.act.sit === 2 } );
		updatePrompt();
		if ( wasDown && vitals.down <= 0 ) {

			vitals.revive();
			player.x = world.spawn.x + 1.4 * ( session?.member( session.me )?.order ?? 0 ); player.z = world.spawn.z;
			player.y = groundAt( player.x, player.z ); player.vy = 0; player.peakY = null; player.act.down = 0;
			lockOn.release?.();

		}
		// the shared world: stepped here if I run it (else its snapshots came in); my pose out, the others' in
		const me = poseOf( player, hero, aim );
		if ( waypoint ) me.wp = waypoint; // (the others draw it on their maps)
		if ( coop ) coop.frame( dt, now, me ); else { sim.setPlayer( 'me', me.x, me.y, me.z ); sim.update( dt, now ); }
		avatars.update( dt, coop?.players ?? new Map(), camera, innerWidth, innerHeight );
		// everyone's fists move everyone else's hair, clothes and chest (character.js setHits): on my screen, as I see them
		{

			const chars = [ hero, ...[ ...avatars.avatars.values() ].map( ( a ) => a.hero ) ].filter( Boolean );
			const fists = chars.map( ( h ) => [ ...h.fists() ].map( ( v ) => v.clone() ) );
			chars.forEach( ( h, i ) => h.setHits( fists.filter( ( f, j ) => j !== i ).flat() ) );

		}
		bodiesView.update( now );
		// buildings, trees and rocks as the shared state has them; the ghost where I look; taking a piece down (X held)
		harvest.sync();
		piecesChanged( bv.sync() );
		takeRefunds();
		harvest.update( dt );
		warmCutting();
		if ( bv.active && ( player.fly || player.swim || player.act.down > 0 ) ) bv.toggle( false ); // (climbing: still building — up a wall to put a floor or a roof on)
		bv.update( dt, { camera, player, heightAt: world.heightAt } );
		{ const id = bv.dismantle( dt, player.keys.has( 'KeyX' ) ); if ( id !== null ) act( { type: 'unbuild', id } ); }
		saveTick( dt );
		debris.update( dt );
		slamFx.update( dt );
		fireflies.update( dt, firefliesAt( hour ) * ( 1 - THREE.MathUtils.smoothstep( shown.rain, 0.03, 0.2 ) ), camera ); // (none in the rain)
		rain.update( dt, shown.rain, camera, [ 0, 0 ], 0.3 + 0.7 * uSkyDay.value * ( 1 - 0.4 * uDark.value ) + 2 * uFlash.value );
		meteors.update( uNight.value > 0.7 );
		voice?.update( camera );
		if ( n % 6 === 0 ) updateVoiceHud();
		if ( n % 10 === 0 ) skybar.update( { moonAge: moonAge(), phase: phaseName( moonAge() ), weather: env.weather, night: env.isNight, foggy: env.foggy, time: fmtHour( hour ) } );
		if ( n % 2 === 0 ) minimap.draw( { x: player.x, z: player.z, heading: - player.yaw, markers: mapMarkers(), waypoint: waypoint && Math.hypot( waypoint[ 0 ] - player.x, waypoint[ 1 ] - player.z ) } );
		world.time.value += dt;
		// the clock is the shared one; the weather follows it (the same sky for everyone: ~310 s of weather a game hour)
		hour = sim.clock.hour; day = sim.clock.day; speed = speedOf( sim.clock.rate );
		fogIndex = sim.clock.fog ?? 0; // (null: the mornings' own fog, updateWeather)
		updateWeather( dt );
		updateEnvironment();

		applySun( dt ); // every frame: the hills hide the sun or moon as the player moves

		const c0 = performance.now();
		frame();
		cpuMs = cpuMs * 0.9 + ( performance.now() - c0 ) * 0.1;
		readGpu();
		n ++; fpsN ++;
		if ( now - fpsT > 500 ) { fps = fpsN * 1000 / ( now - fpsT ); fpsT = now; fpsN = 0; }
		if ( n % 15 === 0 ) {

			// the readout (top left, Settings → Performance → Show): fps and CPU / GPU time, or everything
			const info = pipeline.isMeshletDrawingPipeline ? pipeline.info : null;
			const ct = world.counts;
			hud.textContent = showStats === 0 ? '' : showStats === 1 ? `${ fps.toFixed( 0 ) } fps   CPU ${ cpuMs.toFixed( 1 ) } ms${ gpuText() }` : [
				`${ fps.toFixed( 0 ) } fps   CPU ${ cpuMs.toFixed( 1 ) } ms${ gpuText() } (render ${ gpuRender.toFixed( 1 ) }, compute ${ gpuCompute.toFixed( 1 ) })   ${ W }×${ H }   pipeline ${ cfg.pipeline }${ info ? `   clusters ${ info.clusters }   triangles ${ ( info.triangles / 1e6 ).toFixed( 2 ) } M` : '' }`,
				`day ${ day + 1 } ${ fmtHour( hour ) } (${ SPEEDS[ speed ].name })   moon: ${ phaseName( moonAge() ) } ${ ( moonLitFraction( moonAge() ) * 100 ).toFixed( 0 ) } % lit   light: ${ keyBody } (sun ${ ( sunVis * 100 ).toFixed( 0 ) } % / moon ${ ( moonVis * 100 ).toFixed( 0 ) } % above the hills)   fog: ${ sim.clock.fog != null ? FOGS[ fogIndex ].name : 'morning ' + ( shown.fog * 100 ).toFixed( 0 ) + ' %' }   weather: ${ env.weather }${ sim.clock.weather ? ' (fixed)' : '' }, clouds ${ ( cloudCover.value * 100 ).toFixed( 0 ) } %, rain ${ ( shown.rain * 100 ).toFixed( 0 ) } %, wind ${ ( shown.wind * 100 ).toFixed( 0 ) } %`,
				`view ${ ( camera.far / 1000 ).toFixed( 1 ) } km   LOD ${ pipeline.isMeshletDrawingPipeline ? pipeline.lodThreshold : '–' } px   at ${ player.x.toFixed( 0 ) }, ${ player.z.toFixed( 0 ) }  altitude ${ player.y.toFixed( 0 ) } m${ player.fly ? ' (flying)' : '' }`,
				`world ${ world.size / 1000 } km: ${ ct.tiles } terrain tiles   trees ${ ct.broadleaf + ct.conifer }   grass blades ${ ( world.tufts / 1e6 ).toFixed( 2 ) } M   generated in ${ ( buildMs / 1000 ).toFixed( 1 ) } s`
			].join( '\n' );
			menu.refresh();

		}

		requestAnimationFrame( loop );

	};

	// before the first frame, behind the loading text: build every geometry's meshlet clusters (otherwise built over
	// the first seconds, the world meanwhile drawn without GPU culling: ~300 ms frames) and compile the scene's
	// shaders in the background, for the scene pass's target and outputs (otherwise compiled in the first frames,
	// twice — the standard pipeline's, then the meshlet pipeline's — stalling the GPU for seconds each time)
	loading( 'preparing shaders', 0.94 );
	camera.position.set( player.x, player.y + EYE, player.z );
	camera.rotation.set( player.pitch, player.yaw, 0 );
	camera.updateMatrixWorld();
	if ( pipeline.isMeshletDrawingPipeline ) await pipeline.prepareAsync( scene, camera );
	renderer.setRenderTarget( sceneRT );
	renderer.setMRT( sceneMRT );
	await renderer.compileAsync( scene, camera );
	renderer.setMRT( null );
	renderer.setRenderTarget( null );
	// then a few whole frames, each waited for: what compileAsync doesn't reach (the shadow passes, the post chain,
	// the terrain's shadow) compiles here, still behind the loading text
	for ( let i = 0; i < 4; i ++ ) { frame(); await device.queue.onSubmittedWorkDone(); }
	start.textContent = touch ? 'tap to play' : 'click to play';
	start.classList.remove( 'sky' ); document.body.classList.remove( 'sky' ); // (the world drawn: no waiting sky)
	session?.setReady(); // (now I can be chosen to run the world; the host takes it at once)
	setTimeout( () => bv.makeThumbs( device ), 4000 ); // (the build menu's pictures: a few seconds in, one a frame)

	frame();
	window.__game = { ws, layout, bv, inv, harvest, saves, saveNow, pf, toggleBuild, act, hitNode, get vitals() { return vitals; }, get slimes() { return slimes; }, get npcView() { return npcView; }, lockOn, groundAt, moves, equip, wheel, get debris() { return debris; }, get slamFx() { return slamFx; }, fireflies, meteors, get mover() { return mover; }, get dummies() { return dummies; }, get voice() { return voice; }, talk, camera, minimap, fullMap, mapMs, mapMarkers, get waypoint() { return waypoint; }, get creator() { return creator; }, openCreator: () => toggleCreator( true ), menu, openMenu, command, get cheats() { return cheatsOn(); }, setCheats, chat, sim, get session() { return session; }, get coop() { return coop; }, avatars, bodiesView, ui, openToFriends, player, get hero() { return hero; } };
	window.__forest = { csm, get gpu() { return { render: gpuRender, compute: gpuCompute }; }, setCharacter, get hero() { return hero; }, renderer, world, player, camera, godrays, pipeline, frame, sceneRT, gradedRT, get hour() { return hour; }, set hour( h ) { timeAct( { hour: h } ); sim.clock.hour = hour = h; applySun(); }, get sunVis() { return sunVis; }, get moonDir() { return uMoonDir.value; }, get day() { return day; }, set day( d ) { timeAct( { dayStep: d - day } ); sim.clock.day = day = d; applySun(); }, get moonAge() { return moonAge(); }, get moonVis() { return moonVis; }, get keyBody() { return keyBody; }, linearTexture: () => renderer.backend.get( godrays.active ? godrays.output : gradedRT.texture ).texture };
	window.renderer = renderer; // tools/page-eval.mjs waits for it
	requestAnimationFrame( loop );

}


