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
//      grass=full|low|off (default: full; low on touch screens)  wind=0 (no grass sway)  godrays=0 (no sun shafts)  outlines=0|1 (default off on touch screens)  touch=1 (touch controls)  hud=1 (the menu open on Settings)  res=0.25..1 (resolution scale; touch screens 0.75)  gputime=0 (no GPU timing)  shadow=4096|2048|1024 (sun shadow map; touch: 2048)  shadowEvery=1|2 (shadow map redrawn every nth frame; touch: 2)  thin= (grass thins past this many m; default 10, low 7)  impostors=0|1 (far trees as impostors; touch: 1)  shadowRange= (m; touch 45, else 70; with csm=0)  csm=0|2|3|4 (cascaded shadows out to csmFar= m; touch 0, else 3)  csmStagger=0 (every cascade redrawn each time; default: the nearest each time, the rest taking turns)  csmFarEvery= (each far cascade redrawn once in this many; default 4)  shadowTaps=1|5 (touch: 1)  bushShadows=0|1 (touch: 0)  canopyGrass= (0–1, less grass under trees; touch 0.65, else 0.45)  treeRing= (with impostors: real trees this many 48 m chunks out; default 3)
//      haze= (aerial haze distance, m; default 2600)  fog=0..3 (off, morning haze, valley mist, thick fog)  ao=0|1|2 (off, on, AO only)
//      fps=0|1|2 (the readout: none, fps, everything)  sens= (look sensitivity, default 1)  cam=1 (first person)
//      view=1 (the sun-shaft mask)  cheats=1 (solo: cheats allowed)
// Settings chosen in the game menu are kept in the browser under these same names (settings.js); the URL wins.
// Keys: WASD move, Shift run, Space jump, C crouch, Z dodge roll, left click punch (or a weapon's attack), right click
// (held) block (magic: aim), Q lock on, E (held) the weapon wheel, 1–4 a weapon, mouse wheel a skill (F: a blade's;
// magic: a click), I the inventory (items, equipment, skills, character), K the skills book
// (lockon.js; the training dummy ahead of the spawn: dummy.js), V third /
// first person, M minimap, Enter chat, Tab players, Esc the menu (Map: the full map). Cheats (allowed by the host): chat commands, !help — flying
// (Space / C up / down, Shift fast), the time of day and its speed, the day (the moon's phase), fog, the weather.

import * as THREE from 'three/webgpu';
import { Fn, abs, atan, cos, texture, screenUV, uniform, vec2, vec3, vec4, float, mix, max, min, pow, exp, sin, floor, fract, length, hash, smoothstep, dot, normalize, normalView, mrt, output, neutralToneMapping, saturation, perspectiveDepthToViewZ, color, select, positionView } from 'three/tsl';
import { MeshletDrawingPipeline } from 'three/addons/pipelines/MeshletDrawingPipeline.js';
import { updateCardLod } from '../engine/card-lod.js';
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
import { auroraLight, setAurora } from '../engine/aurora.js';
import { auroraAt } from '../engine/aurora-night.js';
import { createSim, startingBodies, SLEEP } from '../sim/sim.js';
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
import { createSpeedFx } from './speedfx.js';
import { createOrbTrail } from './orbtrail.js';
import { createMagic, BOLT as magicBolt } from './magic.js';
import { createFireflies, firefliesAt, createMeteors } from './nightfx.js';
import { createRain } from './rain.js';
import { createSkybar } from '../ui/skybar.js';
import { env, attachEnvironment, updateEnvironment, weatherAt, weatherName, FIXED, lightningAt, flashOf, fogAt, worldWeather } from './environment.js';
import { createDummies } from './dummy.js';
import { createLockOn } from './lockon.js';
import { createMover } from './mover.js';
import { createNpcs, ST } from '../sim/npcs.js';
import { createFolk } from './villagers.js';
import { createVillagerView } from './villager-view.js';
import { createTalk, linesFor } from './talk.js';
import { slip } from './slip.js';
import { createTownThings } from './townthings.js';
import { vaultAt, vaultPose } from './vault.js';
import { createPathfinder } from '../sim/pathfind.js';
import { createSlimes } from './slimes.js';
import { createCamp } from './camp.js';
import { createVitals, COST, DOWN_TIME } from './vitals.js';
import { SNOW, DEFAULT_WORLD } from '../engine/terrain-gen.js';
import { createShoves } from './shove.js';
import { createSessionUI } from '../ui/session-ui.js';
import { createChat } from '../ui/chat.js';
import { createGameMenu } from '../ui/game-menu.js';
import { loadParams, saveSetting, clearSettings } from './settings.js';
import { saved } from './name.js';
import { paintMap, createMinimap, createFullMap } from './map.js';
import { createLayout, PIECES, PIECE_TYPES, boxesOf, quatOf, ROOF_RISE, FLAT_T, costOf, axesOf, toLocal } from './building.js';
import { bedOf, besideBed } from './bedspawn.js';
import { createWorldState } from '../sim/worldstate.js';
import { createInventory, ITEMS } from './inventory.js';
import { createProgress, xpFor } from './progress.js';
import { createSkills, SKILLS } from './skills.js';
import { createSkillFx, FISSURE, CRESCENT } from './skillfx.js';
import { shortId } from '../net/shortid.js';
import { createHarvest } from './harvest.js';
import { createBuildView } from './build-view.js';
import { createLamps } from './decor.js';
import { findVillages, villageAt } from './houses.js';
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
	// distant trees (forest.js): real trees in a ring around the player, impostor cards past it — full: ±600 m
	// (treeRing 12 of 48 m chunks), simplified (touch screens): ±170 m (3). allTrees=1: every tree of the world real
	// (as "full" was before: the pipeline's buffers sized for ~180 000 trees in every view, ~2 GB more memory)
	impostors: q.get( 'allTrees' ) !== '1',
	treeRing: num( 'treeRing', ( q.get( 'impostors' ) ?? ( touch ? '1' : '0' ) ) === '1' ? 3 : 12 )
};

// light from a body near the horizon: fades smoothly as it sinks, from ~13° up to none at all just above the
// horizon (elevation sine 0.02), and returns the same way as it rises. Nothing lights the world from at or below the
// ground plane (grazing light slipped past the hills and lit faces from beneath); between sunset and moonrise only
// the sky light (hemisphere) remains
const horizonFade = ( y ) => THREE.MathUtils.smoothstep( y, 0.02, 0.22 );

// 0 … 1 … 0: the sun low but up (from ~30°, full under ~12°, gone at the horizon) — early enough that the golden
// light still reaches the land before the sun drops behind the ranges
export const goldenOf = ( y ) => ( 1 - THREE.MathUtils.smoothstep( y, 0.2, 0.5 ) ) * THREE.MathUtils.smoothstep( y, - 0.02, 0.08 );

// sun path: rises in the east at 6, stands in the south (+z) at noon, sets in the west at 19, never overhead
export function sunAt( h ) {

	// over the day (6:00 → 19:00) up and over; over the night (19:00 → 6:00) on round under the land, as deep at
	// midnight as it was high at noon — not held just under the horizon all night (its glow over the land, the sky
	// never quite dark)
	const day = h >= 6 && h <= 19, t = day ? ( h - 6 ) / 13 : ( ( h - 19 + 24 ) % 24 ) / 11;
	const el = day ? Math.sin( Math.PI * t ) * 0.95 - 0.06 : - Math.sin( Math.PI * t ) * 0.95 - 0.06;
	const az = Math.PI * t + ( day ? 0 : Math.PI );
	const dir = new THREE.Vector3( Math.cos( az ) * Math.cos( el ), Math.sin( el ), 0.45 * Math.cos( el ) ).normalize();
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

// moon path: on a lower arc than the sun's, through the south too. It rises ~50 min later each day, as the real one
// does: the full moon rises at sunset (~18:20) and sets at dawn, the new moon rises and sets with the sun (unseen in
// its glare), a waxing crescent hangs in the west after sunset, the last quarter rises around midnight
function moonAt( h, age = 0.5 ) {

	const rise = 18.3 + ( age - 0.5 ) * 24;
	// up for 12.75 h, then round under the land for the rest (as the sun: not held just under the horizon, where its
	// glow lit the sky over the land where it had set)
	const t = ( ( ( h - rise ) % 24 + 48 ) % 24 ) / 12.75, up = t <= 1, u = up ? t : ( t - 1 ) / ( 24 / 12.75 - 1 );
	const el = up ? Math.sin( Math.PI * u ) * 0.8 - 0.06 : - Math.sin( Math.PI * u ) * 0.8 - 0.06;
	const az = Math.PI * u + ( up ? 0 : Math.PI );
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
export async function startGame( { seed, size = null, session = null, welcomeSnap = null, name = 'player', cheats = false, slot = null, worldName = null, device: given = null } ) {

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
	// the world's size (terrain-gen.js WORLD_SIZES): a guest's, the host's (its session's settings); a saved world's,
	// as it was made; a new one's, as chosen on the title screen (or size= in km: 4, 8, 16); else 8 km
	const savedSize = ! session || session.isOwner ? await ( async () => { const sl = slot ?? q.get( 'slot' ); return sl && SLOT_RE.test( sl ) ? ( await createSaves().read( 'world-' + sl ) )?.size : null; } )().catch( () => null ) : null;
	const worldSize = ( session && ! session.isOwner ? session.config?.size : null ) ?? savedSize ?? size ?? ( q.has( 'size' ) ? num( 'size', 8 ) * 1024 : null ) ?? DEFAULT_WORLD;
	const t0 = performance.now();
	const world = await createWorld( { seed, size: worldSize, cell: cfg.cell, grassLevel: cfg.grass, grassWind: cfg.wind, grassThin: q.has( 'thin' ) ? num( 'thin', 10 ) : null, treeRing: cfg.treeRing, treeTile: num( 'treeTile', 0 ), impostors: cfg.impostors, bushShadows: ( q.get( 'bushShadows' ) ?? ( touch ? '0' : '1' ) ) === '1', canopyGrass: num( 'canopyGrass', touch ? 0.65 : 0.45 ), viewHeight: cfg.height, pipeline, renderer, onProgress: ( t, f ) => loading( t, f == null ? null : f * 0.8 ) } );
	const buildMs = performance.now() - t0;
	if ( session?.isOwner && session.config ) session.config.size = world.size; // (what a guest's world is built to)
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
	const csmStagger = q.get( 'csmStagger' ) !== '0';
	const csmFarEvery = Math.max( 1, Math.round( num( 'csmFarEvery', 4 ) ) );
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
		// past the last cascade: fade to unshadowed over its last 15 % (as the one map fades at its edge), not a line —
		// unshadowed by the cascades, that is: the hills' and the clouds' shade (the material's receivedShadowNode,
		// world.js terrainShadowNode) still lies on the land there. Each cascade's own shadow node applies it to its
		// slice; fading to plain 1 dropped it past csmFar (no cloud or hill shade beyond 300 m, so none at all from high up)
		const setup = csm.setup.bind( csm );
		csm.setup = ( builder ) => {

			const beyond = builder.material.receivedShadowNode ? builder.material.receivedShadowNode( vec4( 1 ) ) : vec4( 1 );
			return mix( setup( builder ), beyond, smoothstep( far * 0.85, far, positionView.z.negate() ) );

		};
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
	const avatars = createAvatars( { scene, renderer, sun, baseModel, toon, onPunch: ( x, z, yaw, A, h, id ) => theirBlow( x, z, yaw, A, h, id ), onSlam: ( x, z, yaw, P, id ) => theirSlam( x, z, yaw, P, id ), reachOf: ( P ) => tkReachOf( P ) } );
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
		c = c.add( color( 0x8ea4d6 ).mul( pow( m, 24 ).mul( 0.22 ).add( pow( m, 400 ).mul( 0.5 ) ) ).mul( uNight ).mul( uMoonLit ).mul( smoothstep( - 0.05, 0.03, uMoonDir.y ) ) ); // (gone as it sets)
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
		// (the northern lights: behind the clouds and the moon, the stars through them)
		const lights = auroraLight( uCamPos, dir ).mul( float( 1 ).sub( disc ) );
		let sky = skyColor( dir ).add( lights ).add( uSunCol.mul( 9 ).mul( smoothstep( 0.99955, 0.9997, dot( dir, uSunDir ) ) ).mul( uSkyDay ) ).add( night );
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
	// the feeling of speed (speedfx.js): past ~16 m/s the view widens, its edges blur and speed lines stream out, the
	// camera trembles. (The fov changed: the shadow cascades fitted to the new frustum.) speedfx=0, or Settings
	const speedFx = createSpeedFx( { camera, aspect: W / H, onFov: () => { if ( csm?.camera ) csm.updateFrustums(); } } );
	speedFx.enabled = q.get( 'speedfx' ) !== '0';
	const display = ( src ) => new THREE.QuadMesh( new THREE.MeshBasicNodeMaterial( { colorNode: Fn( () =>
	{

		const fl = flare(); // (rgb: the flare; a: how open the sky is over the sun — a cloud over it, no glare)
		// (celpost.js: tone mapping, saturation, golden hour's warm grade)
		return finalGrade( speedFx.sample( src ), exposure.mul( float( 1 ).sub( uGlare.mul( fl.a ).mul( 0.35 ) ) ), uGolden ).add( fl.rgb ).add( speedFx.lines() );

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
	// what things stand on: the land, or a frozen lake's ice (engine/ice.js)
	const standAt = ( x, z ) => { const h = world.heightAt( x, z ); return h < SEA && world.iceAt( x, z ) ? SEA : h; };
	const ground = { heightAt: standAt, iceAt: ( x, z ) => world.heightAt( x, z ) < SEA && world.iceAt( x, z ), trunks: world.obstacles, sea: SEA, grassAt: ( x, z ) => world.bioAt( x, z, 2 ) };
	// (the clock carries the fog and the cloud cover too: cheats change them for everyone; cover null: the weather's)
	const sim = await createSim( { physics: true, ground, clock: { hour: cfg.time, day: 0, rate: SPEEDS[ speed ].rate, scrub: 0, fog: q.has( 'fog' ) ? fogIndex : null, cover: q.has( 'cover' ) ? num( 'cover', 0.5 ) : null } } );
	sim.prediction = q.get( 'predict' ) !== '0'; // (predict=0: my pushes wait for whoever runs the world — to compare)
	// the creatures (sim/npcs.js: whoever runs the world runs them, on paths found over the ground: pathfind.js) — slimes,
	// coloured by where they came from: snowy heights, desert, rock, forest, meadow. URL mobs=0: none
	const kindAt = ( x, z ) => {

		if ( world.heightAt( x, z ) > SNOW - 40 || world.coldAt( x, z ) > 0.5 ) return 4;
		const dry = world.bioAt( x, z, 0 ), tree = world.bioAt( x, z, 1 ), grass = world.bioAt( x, z, 2 ), rock = world.bioAt( x, z, 3 );
		return dry > 0.5 ? 2 : rock > Math.max( tree, grass ) ? 3 : tree > grass ? 1 : 0;

	};
	// what players change in the world (worldstate.js): buildings (building.js: the rules), trees and rocks cut down
	// (world.nodes). Trees, rocks, bushes and lanterns stand in a building's way unless cut (their collider off)
	const obstaclesNear = ( x, z, r ) => world.obstacles.near( x, z, r );
	const layout = createLayout( { heightAt: standAt, sea: SEA, spawn: world.spawn, obstaclesNear } );
	const ws = sim.world = createWorldState( { layout, node: ( key ) => world.nodes.get( key ) ?? null } );
	// the villages (houses.js), from the seed: every machine builds the same, before a save or the host's state says what
	// became of them (a world from before there were villages has none). URL villages=0: none
	loading( 'raising the villages', 0.92 );
	const villageT0 = performance.now();
	const villages = q.get( 'villages' ) === '0' ? [] : findVillages( { seed, half: world.half, sea: SEA, spawn: world.spawn, heightAt: world.farHeightAt, coldAt: world.coldAt, env: layout.env,
		bioAt: ( x, z, c ) => { const F = world.maps.fine, i = Math.round( ( x - F.x0 ) / F.spacing ), j = Math.round( ( z - F.z0 ) / F.spacing ); return i < 0 || j < 0 || i >= F.cols || j >= F.cols ? 0 : F.bio[ ( j * F.cols + i ) * 4 + c ] / 255; } } );
	ws.setBase( villages.flatMap( ( v ) => v.pieces ) );
	const villageMs = performance.now() - villageT0;
	const villagesHere = () => ( ws.hasBase ? villages : [] );
	console.log( `[villages] ${ villages.map( ( v ) => `${ v.name } (${ v.look }, ${ v.houses.length } houses) at ${ v.x.toFixed( 0 ) } ${ v.z.toFixed( 0 ) }` ).join( ', ' ) || 'none' } — ${ villageMs.toFixed( 0 ) } ms` );
	const pf = createPathfinder( { heightAt: standAt, ice: ground.iceAt, colliders: world.obstacles, sea: SEA, nav: ( x, z, h ) => layout.navAt( x, z, h ), cross: ( x0, z0, x1, z1, y ) => layout.crosses( x0, z0, x1, z1, y ) } );
	// (the creatures and buildings: the nearest wall, doorway or foundation to attack when walled out; damage to it; no
	// spawning within 30 m of a foundation)
	const raidable = new Set( [ 'wall', 'doorway', 'window', 'door', 'foundation', 'stairs', ...PIECE_TYPES.filter( ( t ) => PIECES[ t ].bars ) ] );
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
	sim.npcs = createNpcs( { heightAt: standAt, pathfinder: pf, kindAt,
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

		const s = await Session.host( { transport: new NetlibTransport(), name, look: loadLook(), seed, config: { physics: true, cheats: soloCheats, pvp: false, voice: hostVoice(), size: world.size } } );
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
	// (the villages' barrels, crates and balls: townthings.js)
	const townThings = createTownThings( { sim, villages: villagesHere, seed, heightAt: standAt } );
	let townT = 0;
	// a barrel broken (by anyone: sim.js 'break'): its pieces, here
	const debris = createDebris( scene, standAt );
	sim.onBreak = ( e ) => debris.breakBarrel( e, e.dir );
	// the inventory (what I carry: inventory.js), the trees and rocks as cut (harvest.js), building (build-view.js)
	// (my level and attributes, my skills: progress.js, skills.js — the book's pages, inventory.js)
	const progress = createProgress();
	let pstats = progress.stats;
	const skills = createSkills( { progress } );
	const inv = createInventory( { progress, skills } );
	// (something that stood in the way gone or back — a tree, a rock: the movers, the shared physics and the creatures'
	// paths take it in)
	const obstacleChanged = ( x, z, r = 1 ) => {

		for ( const [ dx, dz ] of [ [ - r, - r ], [ r, - r ], [ - r, r ], [ r, r ] ] ) { mover?.refresh( x + dx, z + dz ); sim.physics?.refresh( x + dx, z + dz ); }
		pf.invalidate( x, z, r + 1 );

	};
	const harvest = createHarvest( { scene, world, ws, onObstacle: obstacleChanged, sim } );
	// ---- what's left lying about (whoever runs the world makes it, the physics on: sim.js bodies that time out): a
	// felled tree, once it's down (harvest.js draws it where its body is), DEBRIS.tree s; a smashed rock's pieces
	// (bodies.js draws them), DEBRIS.chunk s. Physics like the crates': pushed, knocked, held and thrown by
	// telekinesis. Kept few — the oldest go first — and asleep once still, so they cost next to nothing
	const DEBRIS = { tree: 60, chunk: 45, chunks: 30, pieces: 5 };
	const lasting = ( kind ) => [ ...sim.bodies.values() ].filter( ( b ) => b.desc.kind === kind ).sort( ( a, b ) => a.desc.die - b.desc.die );
	const HZ = 60;
	harvest.onLanded = ( L ) => {

		if ( ! sim.running || ! sim.physics ) return;
		const kind = harvest.kindOf( L.key ), same = lasting( 'tree' ).filter( ( b ) => harvest.kindOf( b.desc.src ) === kind );
		while ( same.length >= harvest.FALL_SLOTS - 1 ) sim.removeBody( same.shift().id ); // (its kind's slots: one kept free to fall into)
		sim.addBody( { shape: 'tree', kind: 'tree', size: L.size.map( ( v ) => + v.toFixed( 3 ) ), mass: Math.round( L.mass ), src: L.key, die: sim.tick + DEBRIS.tree * HZ }, [ ...L.p, ...L.q, 0, - 1, 0, 0, 0, 0 ] );

	};
	harvest.onSmash = ( n ) => {

		if ( ! sim.running || ! sim.physics ) return;
		const old = lasting( 'chunk' );
		while ( old.length > DEBRIS.chunks - DEBRIS.pieces ) sim.removeBody( old.shift().id );
		for ( let i = 0; i < DEBRIS.pieces; i ++ ) {

			const a = ( i / DEBRIS.pieces + Math.random() * 0.15 ) * Math.PI * 2, k = Math.max( 0.45, n.s * ( 0.55 + Math.random() * 0.3 ) );
			const size = [ k * ( 0.8 + Math.random() * 0.5 ), k * ( 0.6 + Math.random() * 0.4 ), k * ( 0.8 + Math.random() * 0.5 ) ].map( ( v ) => + v.toFixed( 3 ) );
			const sp = 2 + Math.random() * 2.5, q = new THREE.Quaternion().random();
			sim.addBody( { shape: 'box', kind: 'chunk', size, mass: Math.round( Math.min( 140, Math.max( 10, 500 * size[ 0 ] * size[ 1 ] * size[ 2 ] ) ) ), die: sim.tick + ( DEBRIS.chunk + Math.random() * 5 ) * HZ },
				[ n.x + Math.cos( a ) * n.s * 0.6, n.y + n.s * ( 0.4 + Math.random() * 0.5 ), n.z + Math.sin( a ) * n.s * 0.6, q.x, q.y, q.z, q.w, Math.cos( a ) * sp, 2.5 + Math.random() * 2.5, Math.sin( a ) * sp, ( Math.random() - 0.5 ) * 8, ( Math.random() - 0.5 ) * 8, ( Math.random() - 0.5 ) * 8 ] );

		}

	};
	const bv = createBuildView( { scene, layout, ws, inv, tex: world.tex, pipeline } );
	// the villages' people (villagers.js: where the seed and the clock have them; villager-view.js: as drawn). URL
	// people=0: none
	const folks = q.get( 'people' ) === '0' ? [] : villages.map( ( v ) => createFolk( v, { seed } ) );
	const people = createVillagerView( scene, { folks: () => ( ws.hasBase ? folks : [] ), heightAt: world.heightAt, layout, onDoor: ( id, k ) => bv.swing( id, k ) } );
	const speech = createTalk( { inv, touch, onClose: () => people.hold( null ) } );
	const talkNear = () => ( player.climb || player.fly || player.swim || player.act.sit > 0 || player.act.down > 0 || speech.person ? null : people.near( player.x, player.y, player.z, 2.3, hero ? hero.yaw : player.yaw + Math.PI ) );
	const talkTo = ( v ) => {

		const V = v.folk.village, chilled = snowsAt( V.x, V.z ) > 0.5;
		people.hold( v );
		speech.open( v.person, linesFor( v.person, { hour, day, village: V, villages, weather: shown.storm > 0.4 ? 'storm' : shown.rain > 0.15 ? ( chilled ? 'snow' : 'rain' ) : null } ) );

	};
	const talkStep = () => { const v = people.held; if ( speech.person && ( ! v || Math.hypot( v.x - player.x, v.z - player.z ) > 4.5 || player.act.down > 0 || bv.active ) ) speech.close(); };
	// (the lamps and hearths near me give light: decor.js; lit from dusk to dawn)
	const lamps = createLamps( scene );
	const lampNight = () => Math.max( THREE.MathUtils.smoothstep( hour, 18, 19 ), 1 - THREE.MathUtils.smoothstep( hour, 5.6, 6.6 ) );
	// (coming into a village: its name; the first time, the way there by the map unlocked: travel, below)
	const been = new Set(); // (names: saved with me)
	let home = null; // (the bed she last slept in, { id, x, y, z }: where she comes back to — bedspawn.js; saved with me)
	let inVillage = null;
	const arrive = () => {

		const v = villageAt( villagesHere(), player.x, player.z, inVillage ? 25 : 5 );
		if ( v && ! been.has( v.name ) ) { been.add( v.name ); playerDirty = true; ui.toast( `${ v.name } found — you can now travel here from the map (M)`, 6000 ); }
		else if ( v && v !== inVillage ) ui.toast( v.name );
		inVillage = v;

	};
	// a piece's solid boxes for my movement: walls and the like whole; a foundation only below its top (walked onto
	// from low ground; its top and a floor's are surfaces: groundAt), stairs not at all (a ramp: groundAt)
	const moverBoxes = ( p ) => {

		if ( p.type === 'stairs' || PIECES[ p.type ].soft ) return [];
		if ( p.type === 'foundation' ) { const b = p.b ?? p.y - 1, h = ( p.y - 0.4 - b ) / 2; return h > 0.03 ? [ { c: [ p.x, b + h, p.z ], h: [ 2, h, 2 ], q: quatOf( { rot: p.rot } ) } ] : []; }
		return boxesOf( p ).map( ( b ) => ( { c: b.c, h: b.h, q: quatOf( b ) } ) );

	};
	const piecesChanged = ( { added, removed } ) => {

		// (no grass through a foundation: the world's grass mask)
		// (no rain under a roof or a floor, nor through a foundation: rain.js)
		if ( added.length || removed.length ) rain.setCover( [ ...ws.pieces.values() ].filter( ( p ) => p.type === 'foundation' || p.type === 'floor' || p.type === 'flatroof' || p.type === 'roof' )
			.map( ( p ) => p.type === 'roof' ? { x: p.x, z: p.z, rot: p.rot, hx: 2.1, hz: 2.1, y: p.y + 0.1 - 0.05 * ROOF_RISE, rise: ROOF_RISE / 4 } : { x: p.x, z: p.z, rot: p.rot, hx: 2, hz: 2, y: p.y + ( p.type === 'flatroof' ? FLAT_T : 0 ) } ) );
		if ( [ ...added, ...removed ].some( ( p ) => p.type === 'foundation' ) ) world.coverGrass( [ ...ws.pieces.values() ].filter( ( p ) => p.type === 'foundation' ).map( ( p ) => ( { x: p.x, z: p.z, rot: p.rot, hx: 2, hz: 2 } ) ).concat( villagesHere().flatMap( ( v ) => v.paths ) ) ); // (nor on a village's paths)

		for ( const p of removed ) { mover?.removeStatic( 'piece-' + p.id ); sim.physics?.removeStatic( 'piece-' + p.id ); pf.invalidate( p.x, p.z, 4 ); }
		for ( const p of added ) {

			mover?.addStatic( 'piece-' + p.id, moverBoxes( p ) );
			if ( ! PIECES[ p.type ].soft ) sim.physics?.addStatic( 'piece-' + p.id, boxesOf( p ).map( ( b ) => ( { c: b.c, h: b.h, q: quatOf( b ) } ) ) );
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
	// a tree cut through or a rock broken at once (the Crescent Wave, the Fissure): down for everyone (worldstate.js
	// 'harvest', fell), all its logs or stone left to me
	const breakNode = ( n, dx, dz, y ) => {

		act( { type: 'harvest', key: n.key, dmg: n.hp, fell: 1, dir: [ + dx.toFixed( 3 ), + dz.toFixed( 3 ) ] } );
		const share = mine.get( n.key ) ?? { d: 0, g: 0 };
		if ( n.yield > share.g ) inv.add( ITEM_OF[ n.kind ], n.yield - share.g );
		mine.set( n.key, { d: n.hp, g: n.yield } );
		harvest.chips( n.x, Math.max( y, n.y + 0.6 ), n.z, n.kind === 'rock' ? 'stone' : 'wood', 12, 0.13, 3.5 );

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
				for ( let a = 0; a < 8 && ! far; a ++ ) { const x = player.x + Math.cos( a ) * 450, z = player.z + Math.sin( a ) * 450; far = world.nodesIn( x - 60, z - 60, x + 60, z + 60 ).find( ( n ) => n.kind === kind && ! ws.cut.has( n.key ) ) ?? null; }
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
	const slamFx = createSlamFx( scene, standAt );
	const fireflies = createFireflies( scene, world );
	const slamBurst = ( x, z ) => slamFx.burst( x, z, [ camera.position.x, camera.position.y, camera.position.z ] );
	// magic's spells (anyone's): the circles, bolts, bursts and novas (magic.js; what they do: the weapons, below)
	const magic = createMagic( scene, { heightAt: standAt } );
	const skillFx = createSkillFx( scene, { heightAt: standAt, chips: ( ...c ) => harvest.chips( ...c ), partGrass: world.partGrass } );
	// a training dummy (a punching bag) by the crates ahead of the spawn: the same place for everyone
	dummies = createDummies( scene, world.heightAt, [ { x: world.spawn.x + 2.6, z: world.spawn.z - 7.5 } ] );
	slimes = createSlimes( scene, standAt );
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
	// where rain falls as snow (0 … 1: sleet between): the cold country, and up by the snow line
	const snowsAt = ( x, z ) => Math.max( THREE.MathUtils.smoothstep( world.coldAt( x, z ), 0.25, 0.42 ), THREE.MathUtils.smoothstep( world.heightAt( x, z ), SNOW - 60, SNOW - 25 ) );
	let chilly = 0; // (0 … 1: in the cold country — snow for rain, and a little of it whenever it's cloudy)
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
	// (out to the map's edge, past the sea round the island) against its elevation; soft over its disc (~0.03 rad).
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
			slope = Math.max( slope, ( world.farHeightAt( x, z ) - eye.y ) / t ); // (the rougher grids: no tiles made for it)

		}

		return THREE.MathUtils.smoothstep( Math.atan2( dir.y, l ) - Math.atan( slope ), - 0.025, 0.035 );

	};

	const hemi = scene.children.find( ( o ) => o.isHemisphereLight );
	const SKY_ZEN_NIGHT = new THREE.Color( 0x0b1730 ), SKY_ZEN_DAY = new THREE.Color( 0x3f86d6 ), SKY_HOR_NIGHT = new THREE.Color( 0x1c2a44 ), SKY_HOR_DAY = new THREE.Color( 0xcfe6f2 ), SKY_HOR_GOLD = new THREE.Color( 0xf3c08a );
	const HEMI_SKY = hemi.color.clone(), HEMI_GROUND = hemi.groundColor.clone(), GOLD_SKY = new THREE.Color( 0xffc89a ), AURORA_SKY = new THREE.Color( 0x6fffc0 ), GOLD_GROUND = new THREE.Color( 0x8a6a40 );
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
		// the northern lights: a faint green on the snow under them
		const lightsK = auroraAt( { seed, day, hour, sunY: s.dir.y, dark: uDark.value } );
		setAurora( lightsK );
		hemi.color.lerp( AURORA_SKY, lightsK * 0.4 * chilly );
		hemi.intensity += lightsK * 0.12 * chilly;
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
			weapon: 'fists', combo: 0, strike: - 1, hit: - 1, lastAttack: - 9, plunge: - 1, plRate: 0, plState: null, plT: null, slam: 0, climb: 0, climbPitch: 0, climbT: 0, down: 0, downT: 0, dieV: 0, sit: 0, sitT: 0, sleep: 0, aim: false, at: null, skill: '', sat: null, blink: 0, tk: 0, tkTo: null, tkFn: 0, tkFid: null, tkFv: null, orb: 0 }, airT: 0, climb: null, peakY: null };
	const EDGE_CURRENT = 150; // (m: the sea's current at the world's edge — the move step)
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

		const g = Math.max( world.heightAt( x, z ), SEA - SWIM_DEPTH ), d = world.deckAt( x, z );
		let r = d > g && y > d - 0.7 ? d : g;
		if ( r < SEA && y > SEA - 2 && ground.iceAt( x, z ) ) r = SEA; // (a frozen lake; swimming in under it from a river's mouth: up onto it)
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
		progress.load( playerSave.progress );
		skills.load( playerSave.skills );
		if ( Array.isArray( playerSave.been ) ) for ( const n of playerSave.been ) been.add( String( n ) );
		if ( [ 'x', 'y', 'z' ].every( ( k ) => Number.isFinite( playerSave.home?.[ k ] ) ) ) home = playerSave.home;
		const P = playerSave.pos;
		if ( P && Number.isFinite( P.x ) && Number.isFinite( P.z ) && ! q.has( 'pos' ) && Math.abs( P.x ) < world.half - 10 && Math.abs( P.z ) < world.half - 10 ) {

			player.x = P.x; player.z = P.z; player.y = groundAt( P.x, P.z, Number.isFinite( P.y ) ? P.y + 0.1 : Infinity );
			if ( Number.isFinite( P.yaw ) ) player.yaw = P.yaw;

		}

	}
	// the ground where she starts, at the detail wanted there (streamed terrain: built around the spawn while loading)
	if ( world.terrain && Math.hypot( player.x - world.spawn.x, player.z - world.spawn.z ) > 100 ) await world.terrain.ready( player.x, player.z );
	// (what the attributes make of her: her bars' maxima, her speed, her blows; the level under the bars)
	const statsChanged = () => {

		pstats = progress.stats;
		vitals.setStats( pstats ); vitals.setLevel( progress.level, progress.xp / progress.need );
		playerDirty = true;
		if ( inv.open ) inv.refresh();

	};
	progress.onChange = statsChanged;
	skills.onChange = () => { playerDirty = true; if ( inv.open ) inv.refresh(); };
	statsChanged(); playerDirty = false;
	const saveNow = async () => {

		const now = Date.now(), jobs = [ saves.write( 'player-' + slot, { v: 1, savedAt: now, inv: inv.toJSON(), progress: progress.toJSON(), skills: skills.toJSON(), been: [ ...been ], home, pos: { x: + player.x.toFixed( 2 ), y: + player.y.toFixed( 2 ), z: + player.z.toFixed( 2 ), yaw: + player.yaw.toFixed( 3 ) } } ) ];
		if ( owner() ) jobs.push( saves.write( 'world-' + slot, { v: 1, name: worldName || `World ${ seed }`, seed, size: world.size, savedAt: now, clock: { hour: sim.clock.hour, day: sim.clock.day }, ws: ws.save( sim.tick ) } ) );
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
	createMover( { heightAt: world.heightAt, obstacles: world.obstacles, radius: RADIUS } ).then( ( m ) => {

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
	let thirdPerson = hero !== null && q.get( 'cam' ) !== '1', camDist = 3.6, camRush = 0, frameDt = 1 / 60, camLift = 0, camClose = 0, camShoulder = 0, camIn = 0, camAim = 0;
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
	const CELL = 8;

	const collide = () => {

		const cx = Math.floor( player.x / CELL ), cz = Math.floor( player.z / CELL );
		for ( const [ x, z, r ] of world.obstacles.inRect( ( cx - 1 ) * CELL, ( cz - 1 ) * CELL, ( cx + 2 ) * CELL, ( cz + 2 ) * CELL ) ) {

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
		const wantRun = ( k.has( 'ShiftLeft' ) || k.has( 'ShiftRight' ) || ( st?.run ?? false ) ) && ! a.crouch && ! a.aim; // (aiming: a walk)
		const run = wantRun && ! vitals.exhausted, jog = wantRun && vitals.exhausted;
		// (swinging a weapon: slower still — the swing carries her a step, not a run)
		const swinging = ( a.punch >= 0 || a.plunge >= 0 ) && a.weapon !== 'fists';
		// on foot: walking 2 m/s, running 9.9 — holding a weapon, a run of 6.5 (its packs' run: no sprint with a blade);
		// blocking, a guarded walk (1.8) or run (4.5)
		const armed = a.weapon !== 'fists';
		const foot = ( a.block ? ( run ? 4.5 : 1.8 ) : ( run ? ( armed ? 6.5 : 9.9 ) : jog ? 4 : 2 ) * ( swinging ? 0.4 : fighting ? 0.7 : 1 ) ) * pstats.speed; // (agility: progress.js)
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
		if ( orb.on ) { orbStep( dt, ( fx * c + fz * s ) / len * amount, ( - fx * s + fz * c ) / len * amount ); return; } // (in the rolling orb: its own way of moving)
		let mx, mz; // (this frame's step along the ground)
		if ( a.roll > 0 ) {

			// rolling: its own direction, a burst easing off; the keys wait
			const v = ( a.blink ? BLINK.v * ( 1 - 0.5 * ( 1 - a.roll / a.rollT ) ) : 8 * ( 1 - 0.65 * ( 1 - a.roll / a.rollT ) ) ) * pstats.roll;
			mx = a.rx * v * dt; mz = a.rz * v * dt;
			a.roll = Math.max( 0, a.roll - dt );

		} else {

			mx = ( fx * c + fz * s ) / len * speed * amount * dt;
			mz = ( - fx * s + fz * c ) / len * speed * amount * dt;

		}
		// a shove (shove.js): on top of her own moves, easing off
		const sh = shoveStep( dt, mx, mz );
		mx += sh.x; mz += sh.z;
		// on a frozen lake (slip.js): she keeps the way she had, and off it in the air too. Her feet (a.ice: character.js)
		// go as she steps, not as she slides
		const icy = ! player.fly && ! player.swim && ! player.climb && Math.abs( player.y - SEA ) < 0.12 && player.onGround && ground.iceAt( player.x, player.z );
		if ( icy || player.slide && ! player.onGround && ! player.fly && ! player.swim && ! player.climb ) {

			const want = { x: ( mx - sh.x ) / dt, z: ( mz - sh.z ) / dt }, v = player.slide ??= { x: ( player.wasV?.x ?? want.x ), z: ( player.wasV?.z ?? want.z ) };
			a.ice = icy && a.roll <= 0 ? [ want.x, want.z ] : null;
			if ( a.roll > 0 && a.roll > a.rollT * 0.6 ) { v.x = want.x; v.z = want.z; } // (a roll: a push off, then a long slide)
			else slip( v, want, { dt, steering: amount > 0, crouch: a.crouch, air: ! icy } );
			v.x += sh.x * 6; v.z += sh.z * 6; // (a shove sends her off too)
			mx = v.x * dt + sh.x; mz = v.z * dt + sh.z;

		} else { player.slide = null; a.ice = null; player.wasV = { x: mx / dt, z: mz / dt }; }
		// the sea round the world: over its last EDGE_CURRENT m a current sets back toward the island, stronger than
		// she can swim at the edge itself — turned back, not stopped by a wall (flying: the edge as before)
		if ( ! player.fly ) {

			const from = world.half - EDGE_CURRENT, push = 6 * dt;
			const kx = THREE.MathUtils.smoothstep( Math.abs( player.x ), from, world.half - 4 ), kz = THREE.MathUtils.smoothstep( Math.abs( player.z ), from, world.half - 4 );
			mx -= Math.sign( player.x ) * kx * push; mz -= Math.sign( player.z ) * kz * push;

		}
		// steep ground (the terrain's own, not a bridge or a crate: the controller doesn't hold the terrain, game.js
		// keeps her on it): slower up it past ~25°, no way up past ~50° (the uphill part of her step taken away; across
		// it is fine), and past ~52° she slides back down. Also just after a jump, so she can't hop up a cliff
		if ( player.vault ) { vaultStep( dt ); return; }
		if ( ! player.climb && startVault( dt, mx, mz, amount, run ) ) return;
		if ( player.climb ) { climbStep( dt, mx, mz, amount ); if ( player.climb ) player.climb.at = [ player.x, player.z ]; return; }
		if ( airGrab( dt, mx, mz ) ) return;
		const terrain = standAt( player.x, player.z );
		if ( ! player.fly && ! player.swim && player.y - terrain < 1.2 && world.deckAt( player.x, player.z ) < player.y - 0.5 && layout.surfaceAt( player.x, player.z, player.y ) < player.y - 0.5 ) {

			const e = 0.4, gx = ( standAt( player.x + e, player.z ) - standAt( player.x - e, player.z ) ) / ( 2 * e );
			const gz = ( standAt( player.x, player.z + e ) - standAt( player.x, player.z - e ) ) / ( 2 * e ), g = Math.hypot( gx, gz );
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

			if ( player.onGround && ! player.swim && a.roll <= 0 && ! stunned && ! downed && ! ( a.sit > 0 ) && a.plunge < 0 && k.has( 'Space' ) && vitals.use( COST.jump ) ) { player.vy = 5.8 * Math.sqrt( pstats.jump ); player.onGround = false; }
			player.vy -= 16 * dt;
			// the step: through what's around her (mover.js: slides along it, steps up onto it, stands on it)
			let onThing = false;
			if ( mover ) {

				placeThings();
				const dy = player.vy * dt, x0 = player.x, z0 = player.z, r = mover.move( player.x, player.y, player.z, { x: mx, y: dy, z: mz }, dt );
				if ( dy > 0 && r.y - player.y < dy * 0.5 ) player.vy = 0; // (her head hit something)
				if ( dy < 0 && r.y - player.y > dy * 0.5 && ! r.onThing ) player.vy = Math.max( player.vy, - 2 ); // (held up, not standing: sliding off a head)
				player.x = THREE.MathUtils.clamp( r.x, - lim, lim ); player.z = THREE.MathUtils.clamp( r.z, - lim, lim ); player.y = r.y;
				// (slid into something: what's left of her speed)
				if ( player.slide ) { const v = player.slide, vx = ( player.x - x0 ) / dt, vz = ( player.z - z0 ) / dt; if ( Math.hypot( vx, vz ) < Math.hypot( v.x, v.z ) * 0.95 ) { v.x = vx; v.z = vz; } }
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
	const climbH = ( x, z ) => Math.max( standAt( x, z ), layout.climbAt( x, z, player.y ) );
	const onBuilt = ( x, z ) => layout.climbAt( x, z, player.y ) > standAt( x, z ) - 0.01;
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
	let blockHeld = false; // (the right button / guard held: moves.block)
	const startClimb = ( sx = player.x, sz = player.z ) => {

		const a = player.act, C = player.climb = { sx, sz, ux: 0, uz: 1, pitch: 0, t: 0, top: null, space: player.keys.has( 'Space' ), stowed: null };
		// (no guard, aim or blow on the wall: dropped as she takes hold)
		a.block = false; a.aim = false; a.at = null; a.punch = - 1; a.strike = - 1;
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
		if ( ! built && onBuilt( sx, sz ) && climbH( sx + dx * 0.3, sz + dz * 0.3 ) < y + 0.9 ) return false; // (in the air by a bench, a crate-high thing: a jump's enough)
		// (a face as wide as she is, not a corner brushed going by — a doorway's post: either side of her too)
		if ( built && [ - 0.25, 0.25 ].some( ( o ) => climbH( sx + dx * 0.3 - dz * o, sz + dz * 0.3 + dx * o ) < y + 1 ) ) return false;
		if ( world.deckAt( sx, sz ) > y - 0.5 ) return false; // (a bridge or deck there, not the slope)
		startClimb( sx, sz );
		return true;

	};
	// ---- over a fence (vault.js): running at it, or pushing on into it a moment, or jumping at it, she hops over. Not
	// down from a balcony unless she jumps
	const roomAt = ( x, z, y, r = 0.3 ) => {

		for ( const p of layout.near( x, z, 3.5 ) ) for ( const b of layout.boxes( p ) ) {

			if ( b.c[ 1 ] - b.h[ 1 ] > y + 1.6 || b.c[ 1 ] + b.h[ 1 ] < y + 0.3 ) continue;
			const [ lx, lz ] = toLocal( b.rot, x - b.c[ 0 ], z - b.c[ 2 ] );
			if ( Math.abs( lx ) < b.h[ 0 ] + r && Math.abs( lz ) < b.h[ 2 ] + r ) return false;

		}
		return ! world.obstacles.inRect( x - 3, z - 3, x + 3, z + 3 ).some( ( [ ox, oz, or ] ) => Math.hypot( ox - x, oz - z ) < or + r );

	};
	let vaultPush = 0; // (s: how long she's pushed into one)
	const startVault = ( dt, mx, mz, amount, run ) => {

		const a = player.act, ml = Math.hypot( mx, mz ), jump = player.keys.has( 'Space' ) || ! player.onGround;
		if ( amount < 0.3 || ml < 1e-5 || player.fly || player.swim || a.roll > 0 || a.crouch || a.stun > 0 || a.down > 0 || a.sit > 0 || a.plunge >= 0 || a.block ) { vaultPush = 0; return false; }
		const V = vaultAt( layout, { x: player.x, y: player.y, z: player.z, dx: mx / ml, dz: mz / ml }, { ground: ( x, z, y ) => groundAt( x, z, y ), clear: roomAt, far: jump } );
		if ( ! V ) { vaultPush = 0; return false; }
		vaultPush += dt;
		if ( ! jump && ! run && vaultPush < 0.16 ) return false;
		vaultPush = 0;
		player.vault = { ...V, t: 0, T: run ? 0.42 : 0.55, at: [ player.x, player.z ] };
		vaultStep( dt );
		return true;

	};
	const vaultStep = ( dt ) => {

		const V = player.vault;
		if ( player.fly || Math.hypot( player.x - V.at[ 0 ], player.z - V.at[ 1 ] ) > 1 ) { player.vault = null; return; } // (moved: a teleport)
		V.t = Math.min( V.T, V.t + dt );
		const u = V.t / V.T, p = vaultPose( V, u );
		player.x = p.x; player.y = p.y; player.z = p.z; V.at = [ p.x, p.z ];
		player.onGround = false; player.airT = 0; player.peakY = null; player.slide = null;
		player.vy = 8 * V.T * ( 1 - 2 * u ); // (what the jump's clip is stretched over: character.js, 2 vy / 16 s)
		if ( u < 1 ) return;
		player.vault = null;
		const g = groundAt( p.x, p.z, p.y + 0.1 );
		if ( p.y - g < 0.45 ) { player.y = g; player.vy = 0; player.onGround = true; }

	};
	const endClimb = ( letGo = false ) => {

		const a = player.act, C = player.climb;
		player.climb = null; a.climb = 0; a.climbPitch = 0; a.climbT = 0;
		if ( C?.stowed ) equip( C.stowed ); // (what she had in hand, back)
		if ( blockHeld ) moves.block( true ); // (the right button still held: the guard (or the aim) up again)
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
	// the dodge roll's time (s); magic's blink instead (an Elden Ring "Bloodhound's Step" sort of dodge): T s, starting at
	// v m/s and easing to half — ~5.5 m (agility: further), untouchable throughout as a roll is, and unseen
	const ROLL_T = 0.62, BLINK = { t: 0.26, v: 28 };
	// (each frame: her hidden while she blinks, its bursts and mist; the others' blinks the same, from their poses)
	const blinkSeen = new Map();
	const blinkStep = () => {

		const one = ( key, obj, on, x, y, z, dx, dz ) => {

			const was = blinkSeen.get( key ) ?? false;
			if ( on !== was ) { skillFx.blink( x, y, z ); blinkSeen.set( key, on ); }
			if ( on ) skillFx.blinkTrail( x, y, z, dx, dz );
			if ( obj ) obj.visible = ! on;

		};
		const a = player.act;
		if ( a.blink && ! ( a.roll > 0 ) ) a.blink = 0;
		if ( hero ) one( 'me', hero.object, !! a.blink, player.x, player.y, player.z, a.rx, a.rz );
		for ( const [ id, av ] of avatars.avatars ) {

			const P = coop?.players.get( id )?.pose;
			if ( ! av.hero || ! P ) continue;
			one( id, av.hero.object, !! ( P.act?.blink && P.act.roll > 0 ), P.x, P.y, P.z, 0, 0 );

		}

	};
	const BLOW = { fists: 1.6, sword: 3.2, greatsword: 4.6, magic: 0 }; // (m/s: how hard a blow knocks you: shove.js; magic's: SPELL)
	const equip = ( w ) => {

		const a = player.act;
		if ( ! WEAPONS.includes( w ) || w === a.weapon ) return;
		a.weapon = w; a.punch = - 1; a.strike = - 1; a.combo = 0; a.plunge = - 1; a.plState = null; a.aim = false; a.at = null; a.skill = ''; a.sat = null;
		wheel.current = w;
		document.querySelector( '#touch .weapon' )?.replaceChildren( { fists: '🗡️', sword: '⚔️', greatsword: '🔮', magic: '✊' }[ w ] ); // (the next one's)

	};
	let boltQueued = 0; // (a click for a bolt while the last was still leaving her hand: when — fired once it has, if soon)
	const boltQueue = () => {

		const a = player.act;
		if ( ! boltQueued ) return;
		if ( performance.now() / 1000 - boltQueued > 0.45 || a.weapon !== 'magic' ) { boltQueued = 0; return; }
		if ( a.punch < 0 || a.punch >= a.strike + 0.05 ) attack();

	};
	const attack = () => {

		const a = player.act;
		if ( orb.on ) { orbOut(); return; } // (in the rolling orb: a click lets her out)
		if ( tk.id !== null ) { tkDrop(); return; } // (telekinesis: a click again sets it down)
		if ( ! hero || player.fly || player.swim || player.climb || a.roll > 0 || a.stun > 0 || a.hit >= 0 && a.hit < 0.4 || a.plunge >= 0 ) return;
		const spell = a.weapon === 'magic'; // (magic: mana, not stamina — the spell picked on the wheel: skills.js)
		if ( a.down > 0 || a.sit > 0 || ( vitals.exhausted && ! spell ) ) return;
		if ( ! player.onGround && player.airT > 0.05 && startPlunge() ) { vitals.use( COST.plunge ); return; } // (in the air: the jumping slash)
		if ( spell && skills.current( 'magic' ) === 'orb' ) { orbIn(); return; }
		if ( spell && skills.current( 'magic' ) === 'telekinesis' ) { if ( a.down <= 0 && a.sit <= 0 ) tkGrab(); return; }
		if ( spell && ( skills.current( 'magic' ) ?? 'bolt' ) !== 'bolt' ) { startSkill( skills.current( 'magic' ) ); return; }
		const now = performance.now() / 1000;
		boltQueued = 0;
		if ( a.punch >= 0 ) {

			// (late in a swing — a bolt: once it's gone — the next one, at once; a bolt asked for sooner: kept till then)
			if ( a.punch < ( spell && ! a.skill ? a.strike + 0.05 : a.punchT * 0.7 ) ) { if ( spell && ! a.skill ) boltQueued = now; return; }
			a.lastAttack = now;

		}
		// (a blade's combo: three blows, the last the harder; magic's bolts: one hand, then the other — the nova is a spell of its own)
		const combo = a.skill ? 0 : now - a.lastAttack < 0.6 ? ( a.combo + 1 ) % ( spell ? 2 : 3 ) : 0;
		if ( spell ? ! vitals.useMana( SKILLS.bolt.mana ) : ! vitals.use( COST[ a.weapon ] ) ) return;
		a.combo = combo; a.skill = ''; a.sat = null;
		const { T, strike } = hero.attackTiming( a.weapon, a.combo );
		a.punch = 0; a.punchT = T; a.strike = strike;
		if ( a.weapon === 'magic' ) windup( 'me', hero, a.combo, strike, () => player );

	};
	// the jumping slash (the greatsword's, attacking in the air): its clip (character.js plungeTiming) up to the
	// wind-up's top (UP s), held there as she falls — a little faster than a plain fall — the chop timed to land with
	// her feet (CHOP s before she touches down, by her fall), the blade driven into the ground there (slam: a wide
	// blow; character.js bows her into it), held a moment, then she rises out of it
	const PLUNGE = { up: 0.3, chop: 0.16, recover: 1, dive: 10, reach: 2.6, at: 1.3, blast: 4.5 };
	const startPlunge = () => {

		const a = player.act, T = a.weapon === 'greatsword' ? hero.plungeTiming( 'greatsword' ) : null;
		if ( ! T ) return false;
		a.plT = T; a.plunge = T.start; a.plState = 'up'; a.punch = - 1; a.strike = - 1; a.skill = ''; a.sat = null;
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
		world.gust( px, pz, 1, 8.5 ); // (the grass blown flat around it)
		if ( a.skill === 'fissure' ) skillCast( 'me', hero, 'fissure', player, null ); // (the Fissure: the slam splits the ground)
		dummies?.punch( player.x, player.z, y, PLUNGE.at + PLUNGE.reach, 0, 3 );
		// (the slimes in the blast: hurt and thrown, most at the middle)
		for ( const v of npcView ) {

			if ( v.st === ST.DEAD || Math.abs( v.y - player.y ) > 2 ) continue;
			const dx = v.x - px, dz = v.z - pz, d = Math.hypot( dx, dz );
			if ( d > PLUNGE.blast + slimes.radius * v.size ) continue;
			const f = 1 - Math.min( 1, d / PLUNGE.blast );
			act( { type: 'hurt', id: v.id, dmg: Math.round( ( 18 + 32 * f ) * pstats.melee ), dir: d > 0.05 ? [ dx / d, dz / d ] : [ fx, fz ], kb: 5 + 6 * f } );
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
	const theirSlam = ( x, z, yaw, P, id = null ) => {

		const px = x + Math.sin( yaw ) * PLUNGE.at, pz = z + Math.cos( yaw ) * PLUNGE.at;
		slamBurst( px, pz );
		world.gust( px, pz, 1, 8.5 );
		if ( P.act?.skill === 'fissure' ) skillCast( id ?? 'them', null, 'fissure', P, null );
		dummies?.punch( x, z, yaw, PLUNGE.at + PLUNGE.reach, 0, 3 );
		const a = player.act;
		let dx = player.x - px, dz = player.z - pz;
		const d = Math.hypot( dx, dz );
		if ( ! pvpOn() || player.fly || a.roll > 0 || d > PLUNGE.blast || Math.abs( player.y - P.y ) > 1.6 ) return;
		dx /= d || 1; dz /= d || 1;
		const my = hero?.yaw ?? player.yaw + Math.PI;
		const blocked = a.block && ( - dx * Math.sin( my ) - dz * Math.cos( my ) ) > 0.4;
		// (in the blade's reach: the full blow, a flinch; further out, in the blast: pushed, less the further)
		const inReach = d <= PLUNGE.reach + 0.3, sp = inReach ? 5.5 : 2 + 2.5 * ( 1 - ( d - PLUNGE.reach ) / ( PLUNGE.blast - PLUNGE.reach ) );
		shoves.hit( dx, dz, sp * ( blocked ? 0.4 : 1 ) );
		if ( ! blocked && inReach ) { a.hit = 0; a.punch = - 1; a.strike = - 1; }
		hurtByPlayer( id, ( 18 + 32 * Math.max( 0, 1 - d / PLUNGE.blast ) ) * powerOf( id, 'pw' ), blocked );

	};

	// blows on the slimes (sim/npcs.js: the authority's word on their hit points; here at once, a flash): those in
	// front of the swinger, within reach and a wide arc, about level — damage, and how hard it knocks them back (m/s)
	const DMG = { fists: 7, sword: 15, greatsword: 26, magic: 0 }, KB = { fists: 3.5, sword: 4.5, greatsword: 7, magic: 0 }; // (magic's: SPELL)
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
			// (a creature defeated that I helped defeat: its experience — progress.js)
			if ( e.kill ) { if ( hitSeen >= 0 && Array.isArray( e.by ) && e.by.includes( myId() ) ) gainXp( xpFor( e.hp ) ); continue; }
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
		if ( a.sleep ) { getUp(); return; }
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
		if ( a.down > 0 || player.fly || shoves.speed > 1.5 ) { if ( a.sleep ) getUp( false ); a.sit = 0; a.sitT = 0; return; }
		// (in bed: kept on it; moving or jumping gets her up, and so does the morning, once she's slept)
		if ( a.sleep ) {

			const B = player.bed;
			if ( ! B || ! layout.pieces?.get( B.id ) ) { getUp( false ); return; } // (the bed taken down under her)
			player.x = B.x; player.z = B.z; player.y = B.y; player.vy = 0; player.onGround = true;
			if ( moving ) getUp();
			else if ( B.slept && ! sleepHours() ) getUp();
			else if ( sleepHours() ) B.slept = B.slept || everyoneAsleep();
			return;

		}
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
	// beds (building.js 'bed'): F by one, at night, lies her down on it; everyone in a bed and it's night, and after a
	// few seconds whoever runs the world makes it morning (sim.js SLEEP), the screen going dark meanwhile. Moving, F
	// or the morning gets her up, beside it. Lying is a kind of sitting (act.sit 2: no moving, blows, guard or rolls;
	// resting heals) with act.sleep set: character.js lays her down (its sleep clip, else the backward death's end)
	// (m: how near to get in; where her root goes — this far toward the foot and to her left, at this height over the
	// bed's foot: the lying pose (the backward death's end) puts her hips 0.83 m behind it, 0.17 m right and 0.1 m up,
	// so they come to the mattress's middle, her head on the pillow)
	const BED = { near: 2.3, foot: 0.73, side: 0.17, top: 0.5 };
	const sleepHours = () => hour >= SLEEP.from || hour < SLEEP.until;
	const bedNear = () => {

		const a = player.act;
		if ( player.climb || player.fly || player.swim || a.sit > 0 || a.down > 0 || ! hero ) return null;
		let best = null, bd = BED.near;
		for ( const p of layout.near( player.x, player.z, 2.5 ) ) {

			if ( p.type !== 'bed' || Math.abs( p.y - player.y ) > 1.2 ) continue;
			const d = Math.hypot( p.x - player.x, p.z - player.z );
			if ( d < bd ) { bd = d; best = p; }

		}
		return best;

	};
	// (everyone in the world in a bed: me and the others as their poses say)
	const inBeds = () => {

		let n = 1, asleep = player.act.sleep ? 1 : 0;
		for ( const [ , p ] of coop?.players ?? [] ) { if ( ! p.pose || p.left ) continue; n ++; if ( p.pose.act?.sleep ) asleep ++; }
		return { n, asleep };

	};
	const everyoneAsleep = () => { const b = inBeds(); return b.asleep === b.n; };
	const goToBed = ( bed ) => {

		const a = player.act;
		if ( ! sleepHours() ) { chat.system( 'You can only sleep at night' ); return; }
		// (the bed's middle, a little toward its foot — she lies back toward the pillow, its local −z — facing the foot)
		const fx = Math.sin( bed.rot ), fz = Math.cos( bed.rot ); // (its local +z: three's rotation.y, building.js; local +x: ( fz, −fx ))
		player.bed = { id: bed.id, x: bed.x + fx * BED.foot + fz * BED.side, z: bed.z + fz * BED.foot - fx * BED.side, y: bed.y + BED.top, yaw: bed.rot, x0: player.x, z0: player.z, slept: false, stowed: null };
		if ( a.weapon !== 'fists' ) { player.bed.stowed = a.weapon; equip( 'fists' ); }
		player.seat = { x0: player.x, z0: player.z, x1: player.bed.x, z1: player.bed.z, yaw: bed.rot };
		a.block = false; a.aim = false; a.at = null; a.crouchToggle = false;
		a.sit = 2; a.sitT = 0; a.sleep = 1;
		if ( home?.id !== bed.id ) ui.toast( 'You\'ll come back to this bed from now on' );
		home = { id: bed.id, x: bed.x, y: bed.y, z: bed.z }; playerDirty = true;
		player.x = player.bed.x; player.z = player.bed.z;
		if ( thirdPerson ) { player.yaw = bed.rot + 0.5; player.pitch = - 0.35; } // (the camera at the foot, a little to one side, looking down at her)

	};
	// (up, beside the bed where she came from)
	function getUp( step = true ) {

		const a = player.act, B = player.bed;
		a.sleep = 0; a.sit = 0; a.sitT = 0;
		if ( B && step ) { const dx = B.x0 - B.x, dz = B.z0 - B.z, l = Math.hypot( dx, dz ) || 1; player.x = B.x + dx / l * 0.95; player.z = B.z + dz / l * 0.95; }
		if ( B?.stowed ) equip( B.stowed );
		player.bed = null;

	}
	// (the screen dark while everyone sleeps — dimming over the wait, sim.js SLEEP — and light again in the morning)
	const sleepDark = Object.assign( document.createElement( 'div' ), { id: 'sleep-dark' } );
	sleepDark.style.cssText = 'position: fixed; inset: 0; background: #05060c; opacity: 0; pointer-events: none; z-index: 5;';
	document.body.append( sleepDark );
	let dark = 0;
	const sleepFade = ( dt ) => {

		const want = player.act.sleep && sleepHours() && everyoneAsleep() ? 1 : 0;
		dark = want ? Math.min( 1, dark + dt / SLEEP.wait ) : Math.max( 0, dark - dt / 1.2 );
		travelStep( dt );
		sleepDark.style.opacity = Math.max( 0.95 * dark, trip?.k ?? 0 ).toFixed( 3 );

	};
	// ---- travel: from the map, to the spawn or a village she's been to (been). The screen dark, there, the ground made,
	// light again
	let trip = null; // { x, z, name, k (how dark), there, ready }
	const travelTo = ( m ) => {

		if ( trip || player.act.down > 0 || orb.on ) { if ( orb.on ) ui.toast( 'Not while rolling' ); return false; }
		trip = { x: m.x, z: m.z, name: m.name ?? 'the spawn', k: 0, there: false, ready: false };
		return true;

	};
	// (a free spot by it: open ground, nothing built, no tree)
	const freeSpot = ( x, z ) => {

		for ( let r = 3; r < 26; r += 1.5 ) for ( let k = 0; k < 12; k ++ ) {

			const px = x + Math.cos( k * 0.524 + r ) * r, pz = z + Math.sin( k * 0.524 + r ) * r, y = world.heightAt( px, pz );
			if ( y > SEA + 0.2 && layout.surfaceAt( px, pz, y + 0.5 ) === - Infinity && roomAt( px, pz, y, 0.6 ) ) return [ px, pz ];

		}
		return [ x + 3, z + 3 ];

	};
	const groundReady = ( T ) => Promise.race( [ world.terrain ? world.terrain.ready( player.x, player.z ) : null, new Promise( ( r ) => setTimeout( r, 5000 ) ) ] ).catch( () => {} ).then( () => { T.ready = true; } );
	const travelStep = ( dt ) => {

		if ( ! trip ) return;
		const T = trip;
		if ( ! T.there ) {

			T.k = Math.min( 1, T.k + dt / 0.35 );
			if ( T.k < 1 ) return;
			if ( player.climb ) endClimb();
			if ( player.act.sleep ) getUp( false );
			if ( tk.id !== null ) tkDrop();
			player.act.sit = 0; player.act.sitT = 0; player.act.roll = 0; player.act.plunge = - 1; player.act.plState = null;
			player.vault = null; player.slide = null; player.fly = false;
			[ player.x, player.z ] = T.name === 'the spawn' ? [ T.x, T.z ] : freeSpot( T.x, T.z );
			player.y = groundAt( player.x, player.z, world.heightAt( player.x, player.z ) + 0.5 ); player.vy = 0; player.peakY = null; player.onGround = true; player.swim = false;
			lockOn.release?.();
			T.there = true; T.at = performance.now(); groundReady( T );

		} else if ( T.ready && performance.now() - T.at > 700 ) { T.k -= dt / 0.6; if ( T.k <= 0 ) { trip = null; playerDirty = true; } }

	};
	const action = () => {

		if ( speech.person ) { speech.next(); return; }
		const v = bv.active ? null : talkNear();
		if ( v ) { talkTo( v ); return; }
		const d = doorNear();
		if ( d ) { act( { type: 'door', id: d.id, open: ! d.open } ); return; }
		if ( player.act.sleep ) { getUp(); return; }
		const b = bedNear();
		if ( b && ! ( nearFire() && canSit() ) ) { goToBed( b ); return; }
		toggleSit();

	};
	const prompt = document.createElement( 'button' );
	prompt.id = 'prompt'; prompt.hidden = true;
	for ( const t of [ 'pointerdown', 'mousedown' ] ) prompt.addEventListener( t, ( e ) => e.stopPropagation() );
	prompt.addEventListener( 'click', ( e ) => { e.stopPropagation(); action(); } );
	document.body.appendChild( prompt );
	let promptText = '';
	const updatePrompt = () => {

		const a = player.act, who = bv.active || a.sleep ? null : talkNear(), door = bv.active || who ? null : doorNear();
		let text = speech.person ? '' : who ? `Talk to ${ who.person.name }` : door ? ( door.open ? 'Close the door' : 'Open the door' ) : a.sleep ? 'Get up' : a.sit === 2 ? 'Stand up' : ! a.sit && canSit() ? 'Sit by the fire' : '';
		if ( ! text && ! bv.active && ! speech.person && bedNear() ) text = sleepHours() ? 'Sleep' : 'Sleep (at night)';
		if ( a.sleep ) { const b = inBeds(); if ( b.n > 1 ) text += ` · ${ b.asleep } / ${ b.n } in bed`; }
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
		if ( a.skill ) {

			// (a skill: skillCast — one aimed at a locked-on target, where it is now)
			if ( a.sat && lockOn.target ) { const t = lockTargets().find( ( x ) => x.key === lockOn.target ); if ( t ) a.sat = skillTarget( a.skill ); }
			skillCast( 'me', hero, a.skill, player, a.sat );
			return;

		}
		if ( w === 'magic' ) { cast( 'me', hero, a.combo, player ); return; } // (a spell: its own way)
		dummies?.punch( player.x, player.z, y, REACH[ w ], 0, w === 'greatsword' ? 2 : 1.4 );
		hitSlimes( player.x, player.y, player.z, y, REACH[ w ], Math.round( DMG[ w ] * ( a.combo === 2 ? 1.3 : 1 ) * pstats.melee ), KB[ w ] ); // (a combo's last blow: harder; strength)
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
	const breakBarrel = ( b, s, w, fx, fz, plane = null ) => {

		const q = new THREE.Quaternion( s[ 3 ], s[ 4 ], s[ 5 ], s[ 6 ] ), inv = q.clone().invert(), c = new THREE.Vector3( s[ 0 ], s[ 1 ], s[ 2 ] );
		const along = blade.tip.clone().sub( blade.base ), swept = blade.tip.clone().sub( blade.prev );
		let n = plane ? plane.clone() : along.clone().cross( swept ); // (plane: a cut along it — the Crescent Wave's)
		if ( ! plane && ( ! blade.ok || n.lengthSq() < 1e-6 ) ) n.set( fz, 0.4, - fx ); // (no swing seen: a slanting cut across her)
		n.normalize().applyQuaternion( inv );
		// (the plane's point: where the blade's line passes nearest the barrel's middle, kept well inside it)
		const o = c.clone();
		if ( ! plane && blade.ok && along.lengthSq() > 1e-6 ) { const d = along.clone().normalize(); o.copy( blade.base ).addScaledVector( d, c.clone().sub( blade.base ).dot( d ) ); }
		o.sub( c ).applyQuaternion( inv );
		o.y = THREE.MathUtils.clamp( o.y, - 0.25, 0.25 ); const rr = Math.hypot( o.x, o.z ); if ( rr > 0.12 ) { o.x *= 0.12 / rr; o.z *= 0.12 / rr; }
		const e = { type: 'break', id: b.id, cut: { n: n.toArray().map( ( v ) => + v.toFixed( 4 ) ), o: o.toArray().map( ( v ) => + v.toFixed( 4 ) ) }, seed: ( Math.random() * 2 ** 31 ) | 0,
			mode: w === 'greatsword' ? 'smash' : 'slice', dir: [ + fx.toFixed( 3 ), + fz.toFixed( 3 ) ] };
		sim.breakHere( { ...e, s: Array.from( s ) } );
		act( e );

	};

	// ---------------------------------------------------------------- magic
	// Its attacks (left click; magic.json's slash1–2 clips): a bolt from the right hand each click, one clip then the
	// other (the nova — the third clip — is a spell of its own: skills.js). Each machine draws everyone's — their circle when their cast starts (avatars.js onPunch), the
	// release at the clip's moment from where they are then — and decides only its own part, as with blades: the
	// caster what the spell does to slimes and crates, each player what reaches them (knocked back and flinching; with
	// the barrier up — blocking — facing it, a nudge). The dummies sway on every screen, from what each sees
	const SPELL = { bolt: { dmg: 12, kb: 4, shove: 3.6, r: 0.3 }, nova: { r: 4.8, dmg: 18, kb: 8, shove: 6.5 } };
	const handPos = new THREE.Vector3(), aimDir = new THREE.Vector3(), aimAt = new THREE.Vector3();
	// (where a caster's spell comes from: their right hand; and the way they aim, as a facing yaw (0: +z): mine, my
	// view's (player.yaw is the camera's, which looks the other way); theirs, the facing their pose carries)
	const handOf = ( h, out, dir, P ) => {

		const f = h?.fists?.();
		if ( f?.length ) out.copy( f[ 1 ] );
		if ( dir && P ) { const y = P === player ? player.yaw + Math.PI : P.yaw ?? 0; dir.set( Math.sin( y ), 0, Math.cos( y ) ); }
		return out;

	};
	const windup = ( key, h, combo, T, poseOf ) => magic.windup( key, 'bolt', T, ( out, dir ) => handOf( h, out, dir, poseOf() ) );
	const cast = ( key, h, combo, P ) => {

		const seek = aimOf( key, h, P );
		const probe = ( p ) => boltProbe( p, key ), onHit = ( hit, b ) => boltHit( hit, b, key );
		const near = nearHit( P, probe );
		if ( near ) { magic.land( magic.bolt( { from: nearPt, dir: aimDir, probe, onHit } ), near ); return; }
		magic.bolt( { from: handPos, dir: aimDir, probe, onHit, seek } );

	};
	// (up close the hand can be in or past what's pressed against her: the way out to it, from her chest — what's
	// there, and where: nearPt — or null)
	const nearHit = ( P, probe ) => {

		const n = Math.ceil( Math.hypot( handPos.x - P.x, handPos.z - P.z ) / 0.15 );
		for ( let i = 0; i < n; i ++ ) {

			// (its own point: boltProbe writes spellPt as it goes)
			const k = i / n; nearPt.set( P.x + ( handPos.x - P.x ) * k, handPos.y, P.z + ( handPos.z - P.z ) * k );
			const hit = probe( nearPt );
			if ( hit && hit.kind !== 'ground' ) return hit;

		}
		return null;

	};
	// (where a spell leaves from and the way it goes: handPos, aimDir; a homing target's, if locked on — the seek)
	const aimOf = ( key, h, P ) => {

		const mine = key === 'me';
		handPos.set( P.x, P.y + 1.3, P.z );
		handOf( h, handPos, aimDir, P );
		// (from the hand toward a point 12 m out on the line she faces, chest high: it closes in on what's in front of
		// her instead of passing a hand's width beside it)
		aimDir.subVectors( aimAt.set( P.x + aimDir.x * 12, P.y + 1.2, P.z + aimDir.z * 12 ), handPos ).normalize();
		// (mine, locked on: straight at the target, up or down to it too)
		// (mine, locked on: straight at the target, up or down to it too, and bending after it if it moves)
		let seek = null;
		// (aiming: to where the crosshair is — mine as it is now, theirs as their pose says)
		const theirs = P.act?.at, at = mine ? ( player.act.aim ? crossAt() : null ) : Array.isArray( theirs ) && theirs.length === 3 && theirs.every( Number.isFinite ) ? theirs : null;
		if ( at ) aimDir.set( at[ 0 ] - handPos.x, at[ 1 ] - handPos.y, at[ 2 ] - handPos.z ).normalize();
		else if ( mine && lockOn.target ) {

			const tk = lockOn.target, t = lockTargets().find( ( x ) => x.key === tk );
			if ( t ) { aimDir.subVectors( aimAt.copy( t.pos ), handPos ).normalize(); seek = () => lockTargets().find( ( x ) => x.key === tk )?.pos ?? null; }

		}
		return seek;

	};
	// what a bolt runs into at p (each step of its way): the ground, what's built, a slime, the dummy, a crate or ball,
	// a player (not its caster)
	const inBox = ( b, p ) => {

		const dx = p.x - b.c[ 0 ], dy = p.y - b.c[ 1 ], dz = p.z - b.c[ 2 ], A = axesOf( b );
		for ( let i = 0; i < 3; i ++ ) if ( Math.abs( dx * A[ i ][ 0 ] + dy * A[ i ][ 1 ] + dz * A[ i ][ 2 ] ) > b.h[ i ] ) return false;
		return true;

	};
	const inBody = ( x, y, z, p, r = 0.4 ) => Math.hypot( p.x - x, p.z - z ) < r + SPELL.bolt.r && p.y > y - 0.1 && p.y < y + 1.8;
	const spellPt = new THREE.Vector3(), nearPt = new THREE.Vector3(), rayPt = new THREE.Vector3(), rayDir = new THREE.Vector3();
	// what the crosshair is on: along the camera's line from just past her, the first thing a bolt would stop at
	// (else as far as a bolt goes); [ x, y, z, what ]
	const crossAt = () => {

		camera.getWorldDirection( rayDir );
		const from = thirdPerson ? camDist + 0.4 : 0.3, to = from + magicBolt.range;
		for ( let t = from; t < to; t += 0.5 ) {

			rayPt.copy( camera.position ).addScaledVector( rayDir, t );
			const hit = boltProbe( rayPt, 'me' );
			if ( hit ) return [ rayPt.x, rayPt.y, rayPt.z, hit.kind ];

		}
		return [ rayPt.x, rayPt.y, rayPt.z, null ];

	};
	const reticle = Object.assign( document.createElement( 'div' ), { id: 'aim-reticle', hidden: true } );
	document.body.append( reticle );
	document.head.append( Object.assign( document.createElement( 'style' ), { textContent: `
#aim-reticle { position: fixed; left: 50%; top: 50%; width: 32px; height: 32px; margin: -16px 0 0 -16px; z-index: 6; pointer-events: none;
	border: 2px solid #fffdf4; border-radius: 50%; box-shadow: 0 0 0 1px rgba(0,0,0,.45), inset 0 0 0 1px rgba(0,0,0,.45); transition: transform .12s, border-color .12s; }
#aim-reticle::after { content: ''; position: absolute; left: 50%; top: 50%; width: 4px; height: 4px; margin: -2px 0 0 -2px; border-radius: 50%; background: #fffdf4; box-shadow: 0 0 0 1px rgba(0,0,0,.5); }
#aim-reticle.on { border-color: #ff7a8a; transform: scale(.8); }
#aim-reticle[hidden] { display: none; }` } ) );
	// (each frame: the crosshair shown while aiming, red on something to hit; where it's on, in my pose for the others)
	const aimCheck = () => {

		const a = player.act;
		if ( a.aim && ( a.weapon !== 'magic' || a.down > 0 || a.sit > 0 || player.climb ) ) { a.aim = false; a.at = null; }
		reticle.hidden = ! a.aim;
		if ( ! a.aim ) return;
		if ( lockOn.target ) lockOn.release(); // (aiming is its own aim)
		const c = crossAt();
		a.at = [ + c[ 0 ].toFixed( 2 ), + c[ 1 ].toFixed( 2 ), + c[ 2 ].toFixed( 2 ) ];
		reticle.classList.toggle( 'on', c[ 3 ] === 'slime' || c[ 3 ] === 'player' || c[ 3 ] === 'dummy' );

	};
	const boltProbe = ( p, owner ) => {

		if ( p.y < standAt( p.x, p.z ) ) return { kind: 'ground' };
		for ( const q of layout.near( p.x, p.z, 4.5 ) ) for ( const b of layout.boxes( q ) ) if ( inBox( b, p ) ) return { kind: 'built' };
		for ( const v of npcView ) {

			if ( v.st === ST.DEAD ) continue;
			if ( slimes.aimPoint( v, spellPt ).distanceTo( p ) < slimes.radius * v.size + SPELL.bolt.r ) return { kind: 'slime', v };

		}
		for ( const d of dummies?.list ?? [] ) if ( inBody( d.x, d.y, d.z, p, 0.3 ) ) return { kind: 'dummy', d };
		for ( const b of sim.bodies.values() ) {

			const s = sim.where( b ), r = b.desc.shape === 'box' ? b.desc.size[ 0 ] * 0.6 : b.desc.size[ 0 ];
			if ( Math.hypot( p.x - s[ 0 ], p.y - s[ 1 ], p.z - s[ 2 ] ) < r + 0.15 ) return { kind: 'body', b, s };

		}
		if ( ! pvpOn() ) return null; // (PvP off: through the players)
		if ( owner !== 'me' && ! ( player.act.down > 0 ) && inBody( player.x, player.y, player.z, p ) ) return { kind: 'me' };
		for ( const [ id, pl ] of coop?.players ?? [] ) {

			if ( id === owner || id === coop.session.me || ! pl.pose ) continue;
			if ( inBody( pl.pose.x, pl.pose.y, pl.pose.z, p ) ) return { kind: 'player', id };

		}
		return null;

	};
	// a spell reaching me (someone else's): knocked away from where it came, flinching; the barrier facing it, a nudge
	const spellOnMe = ( fromX, fromZ, shove, who = null, dmg = 0, power = 'sp' ) => {

		const a = player.act;
		if ( ! pvpOn() || player.fly || a.roll > 0 || a.down > 0 ) return;
		let dx = player.x - fromX, dz = player.z - fromZ;
		const l = Math.hypot( dx, dz ) || 1; dx /= l; dz /= l;
		const my = hero?.yaw ?? player.yaw + Math.PI;
		const blocked = a.block && ( - dx * Math.sin( my ) - dz * Math.cos( my ) ) > 0.4;
		shoves.hit( dx, dz, shove * ( blocked ? 0.3 : 1 ) );
		if ( ! blocked ) { if ( player.climb ) endClimb( true ); a.hit = 0; a.punch = - 1; a.strike = - 1; }
		hurtByPlayer( who, dmg * powerOf( who, power ), blocked );

	};
	const boltHit = ( hit, b, owner ) => {

		const mine = owner === 'me', d = b.dir, yaw = Math.atan2( d.x, d.z );
		if ( hit.kind === 'dummy' ) dummies?.punch( b.p.x - d.x * 0.8, b.p.z - d.z * 0.8, yaw, 1.4, 0, 1.6 );
		else if ( hit.kind === 'me' ) spellOnMe( b.p.x - d.x, b.p.z - d.z, SPELL.bolt.shove, owner, SPELL.bolt.dmg );
		if ( ! mine ) return;
		if ( hit.kind === 'slime' ) {

			const l = Math.hypot( d.x, d.z ) || 1;
			act( { type: 'hurt', id: hit.v.id, dmg: Math.round( SPELL.bolt.dmg * pstats.spell ), dir: [ + ( d.x / l ).toFixed( 3 ), + ( d.z / l ).toFixed( 3 ) ], kb: SPELL.bolt.kb } );
			slimes.flash( hit.v.id );

		} else if ( hit.kind === 'body' ) {

			const m = hit.b.desc.mass ?? 20, k = Math.min( 50, m * 6 );
			act( { type: 'push', id: hit.b.id, impulse: [ d.x * k, Math.min( 20, m * 2 ), d.z * k ], point: [ hit.s[ 0 ] - d.x * 0.2, hit.s[ 1 ], hit.s[ 2 ] - d.z * 0.2 ] } );

		}

	};
	// the nova: everything within its reach knocked outward (the caster's machine: slimes, crates; mine: me)
	const novaAt = ( x, y, z, owner ) => {

		const N = SPELL.nova, mine = owner === 'me';
		magic.nova( x, y, z, [ camera.position.x, camera.position.y, camera.position.z ] );
		for ( const d of dummies?.list ?? [] ) if ( Math.hypot( d.x - x, d.z - z ) < N.r ) dummies.punch( x, z, Math.atan2( d.x - x, d.z - z ), N.r + 0.5, 0, 2.2 );
		if ( ! mine ) { if ( Math.hypot( player.x - x, player.z - z ) < N.r && Math.abs( player.y - y ) < 2.5 ) spellOnMe( x, z, N.shove, owner, N.dmg ); return; }
		for ( const v of npcView ) {

			if ( v.st === ST.DEAD || Math.abs( v.y - y ) > 2.5 ) continue;
			const dx = v.x - x, dz = v.z - z, l = Math.hypot( dx, dz );
			if ( l > N.r + slimes.radius * v.size ) continue;
			act( { type: 'hurt', id: v.id, dmg: Math.round( N.dmg * pstats.spell ), dir: l > 0.05 ? [ + ( dx / l ).toFixed( 3 ), + ( dz / l ).toFixed( 3 ) ] : [ 0, 1 ], kb: N.kb } );
			slimes.flash( v.id );

		}
		for ( const b of [ ...sim.bodies.values() ] ) {

			const s = sim.where( b ), dx = s[ 0 ] - x, dz = s[ 2 ] - z, l = Math.hypot( dx, dz );
			if ( l > N.r || Math.abs( s[ 1 ] - y ) > 2.5 ) continue;
			const m = b.desc.mass ?? 20, k = Math.min( 70, m * 8 ) * ( 1 - 0.5 * l / N.r ) / ( l || 1 );
			act( { type: 'push', id: b.id, impulse: [ dx * k, Math.min( 30, m * 4 ), dz * k ], point: [ s[ 0 ], s[ 1 ] - 0.1, s[ 2 ] ] } );

		}

	};

	// ---------------------------------------------------------------- skills (skills.js; how they look: skillfx.js)
	// Magic's spells (a click: the one picked on the wheel) and the greatsword's arts (F), paid in mana. Each plays one
	// of the weapon's attack clips (SKILLS[ id ].clip); its wind-up shows at once, it's released at the clip's moment
	// (myBlow → skillCast). The others see it as they see a swing: my pose carries the skill (act.skill) and, for one
	// aimed at a place, where (act.sat) — avatars.js; theirBlow replays it. As with blows and bolts, each machine
	// decides only its own part: the caster what it does to creatures and crates, each player what reaches them.
	const SKILL = {
		lances: { n: 5, spread: 0.14, dmg: 9, kb: 2.5, shove: 2.2, speed: 30, range: 18 },
		thunder: { r: 2.8, dmg: 34, kb: 6, shove: 5.5, reach: 24, ahead: 9 },
		fissure: { len: 10, dmg: 30, kb: 7, shove: 6 },
		crescent: { dmg: 24, kb: 5, shove: 4.5 }
	};
	const validAt = ( at ) => ( Array.isArray( at ) && at.length === 3 && at.every( Number.isFinite ) ? at : null );
	const facingOf = ( h, P ) => ( P === player ? hero?.yaw ?? player.yaw + Math.PI : P.yaw ?? h?.yaw ?? 0 );
	// (where a spell aimed at a place lands: the crosshair's point while aiming, a locked-on target, else ahead of her
	// on the ground — no further than SKILL.thunder.reach)
	const skillTarget = ( id ) => {

		if ( id !== 'thunder' ) return null;
		const T = SKILL.thunder, a = player.act, r2 = ( v ) => + v.toFixed( 2 );
		let p = null;
		if ( a.aim ) { const c = crossAt(); p = [ c[ 0 ], c[ 1 ], c[ 2 ] ]; }
		else if ( lockOn.target ) { const t = lockTargets().find( ( x ) => x.key === lockOn.target ); if ( t ) p = [ t.pos.x, t.pos.y, t.pos.z ]; }
		if ( p ) {

			const dx = p[ 0 ] - player.x, dz = p[ 2 ] - player.z, d = Math.hypot( dx, dz );
			if ( d > T.reach ) { p[ 0 ] = player.x + dx / d * T.reach; p[ 2 ] = player.z + dz / d * T.reach; p[ 1 ] = standAt( p[ 0 ], p[ 2 ] ); }
			else p[ 1 ] = Math.max( standAt( p[ 0 ], p[ 2 ] ), Math.min( p[ 1 ], standAt( p[ 0 ], p[ 2 ] ) + 4 ) );

		} else {

			const y = player.yaw + Math.PI, x = player.x + Math.sin( y ) * T.ahead, z = player.z + Math.cos( y ) * T.ahead; // (where the camera looks: she turns to it as she casts)
			p = [ x, standAt( x, z ), z ];

		}
		return p.map( r2 );

	};
	// (mine: a skill begun — if she's free to, it's ready and there's the mana)
	const startSkill = ( id ) => {

		const a = player.act, S = SKILLS[ id ];
		if ( ! S || S.weapon !== a.weapon || ! hero || S.clip == null ) return false;
		if ( player.fly || player.swim || player.climb || a.roll > 0 || a.stun > 0 || a.plunge >= 0 || a.down > 0 || a.sit > 0 || ( a.hit >= 0 && a.hit < 0.4 ) ) return false;
		if ( a.punch >= 0 && a.punch < a.punchT * ( id === 'fissure' ? 0.6 : 0.85 ) ) return false; // (mid-swing)
		if ( id === 'fissure' && ! hero.plungeTiming( 'greatsword' ) ) return false;
		if ( ! skills.ready( id ) || ! vitals.useMana( S.mana ) ) return false;
		skills.used( id );
		if ( id === 'fissure' ) {

			// (the jumping slash's slam, from a hop: up, the blade raised, driven down as she lands — slam() splits the
			// ground; the others see it as a jumping slash, and their copy of the slam does the same: theirSlam)
			const T = hero.plungeTiming( 'greatsword' );
			a.skill = id; a.sat = null; a.block = false; a.plT = T; a.plunge = T.start; a.plState = 'up'; a.punch = - 1; a.strike = - 1;
			if ( player.onGround ) { player.vy = 5.2; player.onGround = false; } else player.vy = Math.max( player.vy, 3 );
			return true;

		}
		a.combo = S.clip; a.skill = id; a.sat = skillTarget( id ); a.block = false; a.lastAttack = - 9;
		const { T, strike } = hero.attackTiming( a.weapon, a.combo );
		a.punch = 0; a.punchT = T; a.strike = strike;
		skillWindup( 'me', hero, id, strike, () => player, a.sat );
		return true;

	};
	const skillWindup = ( key, h, id, T, poseOf, at ) => {

		if ( id === 'lances' ) magic.windup( key, 'bolt', T, ( out, dir ) => handOf( h, out, dir, poseOf() ) );
		else if ( id === 'nova' ) { const P = poseOf(); if ( P ) magic.windup( key, 'nova', T, ( out ) => out.set( P.x, P.y, P.z ) ); }
		else if ( id === 'thunder' && at ) magic.windup( key, 'nova', T, ( out ) => out.set( at[ 0 ], at[ 1 ], at[ 2 ] ), SKILL.thunder.r );

	};
	const camAt = () => [ camera.position.x, camera.position.y, camera.position.z ];
	// (a skill's blow on a creature: mine only)
	const hurtSlime = ( v, dmg, dx, dz, kb ) => {

		const l = Math.hypot( dx, dz ) || 1;
		act( { type: 'hurt', id: v.id, dmg: Math.round( dmg ), dir: [ + ( dx / l ).toFixed( 3 ), + ( dz / l ).toFixed( 3 ) ], kb } );
		slimes.flash( v.id );

	};
	const pushBody = ( b, s, dx, dz, k, up ) => {

		const l = Math.hypot( dx, dz ) || 1, m = b.desc.mass ?? 20, kk = Math.min( k * 10, m * k / 6 );
		act( { type: 'push', id: b.id, impulse: [ dx / l * kk, Math.min( 30, m * up ), dz / l * kk ], point: [ s[ 0 ], s[ 1 ] - 0.1, s[ 2 ] ] } );

	};
	const builtAt = ( p ) => { for ( const q of layout.near( p.x, p.z, 4.5 ) ) for ( const b of layout.boxes( q ) ) if ( inBox( b, p ) ) return true; return false; };
	const skillCast = ( key, h, id, P, at ) => {

		const mine = key === 'me', y = facingOf( h, P ), fx = Math.sin( y ), fz = Math.cos( y );
		if ( id === 'nova' ) { novaAt( P.x, P.y, P.z, key ); return; }

		if ( id === 'lances' ) {

			// five shards in a fan about the way she aims (each its own bolt: magic.js, kind 'ice')
			const L = SKILL.lances, dir = new THREE.Vector3(), probe = ( p ) => boltProbe( p, key );
			aimOf( key, h, P );
			const base = aimDir.clone(), near = nearHit( P, probe ), from = ( near ? nearPt : handPos ).clone();
			for ( let i = 0; i < L.n; i ++ ) {

				dir.copy( base ).applyAxisAngle( THREE.Object3D.DEFAULT_UP, ( i - ( L.n - 1 ) / 2 ) * L.spread );
				const b = magic.bolt( { from, dir, kind: 'ice', speed: L.speed, range: L.range, quiet: i > 0, probe, onHit: ( hit, b ) => {

					const d = b.dir, yaw = Math.atan2( d.x, d.z );
					if ( hit.kind === 'dummy' ) dummies?.punch( b.p.x - d.x * 0.8, b.p.z - d.z * 0.8, yaw, 1.4, 0, 1 );
					else if ( hit.kind === 'me' ) spellOnMe( b.p.x - d.x, b.p.z - d.z, L.shove, key, L.dmg );
					if ( ! mine ) return;
					if ( hit.kind === 'slime' ) hurtSlime( hit.v, L.dmg * pstats.spell, d.x, d.z, L.kb );
					else if ( hit.kind === 'body' ) pushBody( hit.b, hit.s, d.x, d.z, 3, 1.5 );

				} } );
				if ( near ) magic.land( b, near ); // (point-blank: every shard into what's pressed against her)

			}
			return;

		}
		if ( id === 'thunder' ) {

			if ( ! at ) return;
			const T = SKILL.thunder, [ x, ty, z ] = at;
			skillFx.thunder( x, ty, z, camAt() );
			for ( const d of dummies?.list ?? [] ) if ( Math.hypot( d.x - x, d.z - z ) < T.r ) dummies.punch( x, z, Math.atan2( d.x - x, d.z - z ), T.r + 0.5, 0, 2 );
			if ( ! mine ) { if ( Math.hypot( player.x - x, player.z - z ) < T.r && Math.abs( player.y - ty ) < 3 ) spellOnMe( x, z, T.shove, key, T.dmg ); return; }
			for ( const v of npcView ) {

				if ( v.st === ST.DEAD || Math.abs( v.y - ty ) > 3 ) continue;
				const dx = v.x - x, dz = v.z - z, l = Math.hypot( dx, dz );
				if ( l < T.r + slimes.radius * v.size ) hurtSlime( v, T.dmg * pstats.spell * ( 1 - 0.35 * Math.min( 1, l / T.r ) ), l > 0.05 ? dx : fx, l > 0.05 ? dz : fz, T.kb );

			}
			for ( const b of [ ...sim.bodies.values() ] ) { const s = sim.where( b ), dx = s[ 0 ] - x, dz = s[ 2 ] - z; if ( Math.hypot( dx, dz ) < T.r && Math.abs( s[ 1 ] - ty ) < 3 ) pushBody( b, s, dx, dz, 5, 4 ); }
			return;

		}
		if ( id === 'fissure' ) {

			// the ground split ahead of her: what's within reach of its line, as its front gets there
			const F = SKILL.fissure, ox = P.x + fx * 0.9, oz = P.z + fz * 0.9, nx = - fz, nz = fx;
			skillFx.fissure( ox, oz, fx, fz, F.len, camAt() );
			const along = ( px, pz ) => { const rx = px - ox, rz = pz - oz, s = rx * fx + rz * fz, side = rx * nx + rz * nz; return { s, side }; };
			const inLine = ( px, pz, r = 0 ) => { const q = along( px, pz ); return q.s > - 0.5 - r && q.s < F.len + r && Math.abs( q.side ) < FISSURE.reach + r ? q : null; };
			const when = ( q ) => Math.max( 0, q.s ) / FISSURE.speed;
			for ( const d of dummies?.list ?? [] ) { const q = inLine( d.x, d.z, 0.3 ); if ( q ) dummies.punch( d.x - nx * Math.sign( q.side || 1 ), d.z - nz * Math.sign( q.side || 1 ), Math.atan2( nx * Math.sign( q.side || 1 ), nz * Math.sign( q.side || 1 ) ), 2, when( q ), 2 ); }
			if ( ! mine ) {

				const q = inLine( player.x, player.z, 0.3 );
				if ( q && Math.abs( player.y - standAt( player.x, player.z ) ) < 1.5 ) pendingHits.push( { t: when( q ), f: () => spellOnMe( player.x - nx * Math.sign( q.side || 1 ), player.z - nz * Math.sign( q.side || 1 ), F.shove, key, F.dmg, 'pw' ) } );
				return;

			}
			// (a rock along it: broken at once — its stone mine)
			for ( const n of harvest.near( ox + fx * F.len / 2, oz + fz * F.len / 2, F.len / 2 + FISSURE.reach + 1 ) ) {

				const q = n.kind === 'rock' && ! ws.cut.has( n.key ) ? inLine( n.x, n.z, n.r ) : null;
				if ( q ) pendingHits.push( { t: when( q ), f: () => { if ( ! ws.cut.has( n.key ) ) breakNode( n, fx, fz, n.y + n.s * 0.4 ); } } );

			}
			for ( const v of npcView ) {

				if ( v.st === ST.DEAD ) continue;
				const q = inLine( v.x, v.z, slimes.radius * v.size );
				if ( ! q || Math.abs( v.y - standAt( v.x, v.z ) ) > 1.8 ) continue;
				const sd = Math.sign( q.side || 1 );
				pendingHits.push( { t: when( q ), f: () => hurtSlime( v, F.dmg * pstats.melee, nx * sd + fx * 0.3, nz * sd + fz * 0.3, F.kb ) } );

			}
			// (what's loose along it: heaved up into the air, tumbling, a little out to its side — the heavier, the less)
			for ( const b of [ ...sim.bodies.values() ] ) {

				const s0 = sim.where( b ), q = inLine( s0[ 0 ], s0[ 2 ], 0.5 );
				if ( ! q || s0[ 1 ] - standAt( s0[ 0 ], s0[ 2 ] ) > 2.5 ) continue;
				const sd = Math.sign( q.side || ( Math.random() - 0.5 ) );
				pendingHits.push( { t: when( q ), f: () => {

					if ( ! sim.bodies.has( b.id ) ) return;
					const s = sim.where( b ), m = b.desc.mass ?? 20, heavy = 1 / ( 1 + m / 120 ), up = ( 8.5 + 3 * Math.random() ) * heavy * m, out = ( 2 + 1.5 * Math.random() ) * heavy * m;
					act( { type: 'push', id: b.id, impulse: [ nx * sd * out, up, nz * sd * out ], point: [ s[ 0 ] - nx * sd * 0.2 + fx * 0.15, s[ 1 ] - 0.2, s[ 2 ] - nz * sd * 0.2 + fz * 0.15 ] } );

				} } );

			}
			return;

		}
		if ( id === 'crescent' ) {

			// a blade of light from the swing, flat, along the way she faces (to a locked-on target, if any): each
			// creature, crate or player it passes through cut once; a wall stops it
			const C = SKILL.crescent, from = new THREE.Vector3( P.x + fx * 0.8, P.y + 1, P.z + fz * 0.8 ), dir = new THREE.Vector3( fx, 0, fz );
			if ( mine && lockOn.target ) { const t = lockTargets().find( ( x ) => x.key === lockOn.target ); if ( t ) { dir.set( t.pos.x - P.x, 0, t.pos.z - P.z ); if ( dir.lengthSq() < 1e-4 ) dir.set( fx, 0, fz ); dir.normalize(); } }
			const hit = new Set(), half = CRESCENT.w / 2;
			const through = ( p, d, x, z, r ) => { const rx = x - p.x, rz = z - p.z, al = rx * d.x + rz * d.z, lat = Math.abs( rx * d.z - rz * d.x ); return Math.abs( al ) < 0.7 + r && lat < half + r; };
			skillFx.crescent( { from, dir, roll: 0.22, onMove: ( p, c ) => {

				if ( builtAt( p ) ) return true;
				for ( const d of dummies?.list ?? [] ) if ( ! hit.has( d ) && through( p, c.dir, d.x, d.z, 0.3 ) && Math.abs( d.y + 1 - p.y ) < 1.5 ) { hit.add( d ); dummies.punch( p.x - c.dir.x, p.z - c.dir.z, Math.atan2( c.dir.x, c.dir.z ), 1.6, 0, 1.6 ); }
				if ( ! mine ) {

					if ( ! hit.has( 'me' ) && through( p, c.dir, player.x, player.z, 0.3 ) && Math.abs( player.y + 1 - p.y ) < 1.5 ) { hit.add( 'me' ); spellOnMe( p.x - c.dir.x, p.z - c.dir.z, C.shove, key, C.dmg, 'pw' ); }
					return false;

				}
				for ( const v of npcView ) {

					if ( v.st === ST.DEAD || hit.has( v.id ) || Math.abs( v.y + 0.4 - p.y ) > 1.6 || ! through( p, c.dir, v.x, v.z, slimes.radius * v.size ) ) continue;
					hit.add( v.id ); hurtSlime( v, C.dmg * pstats.melee, c.dir.x, c.dir.z, C.kb );

				}
				// (crates and balls knocked on; a barrel cut through along the crescent's plane, as a sword cuts it)
				for ( const b of [ ...sim.bodies.values() ] ) {

					if ( hit.has( b.id ) ) continue;
					const s = sim.where( b );
					if ( ! through( p, c.dir, s[ 0 ], s[ 2 ], 0.3 ) || Math.abs( s[ 1 ] - p.y ) > 1.5 ) continue;
					hit.add( b.id );
					if ( b.desc.kind === 'barrel' ) breakBarrel( b, s, 'sword', c.dir.x, c.dir.z, c.n );
					else pushBody( b, s, c.dir.x, c.dir.z, 4, 2 );

				}
				// (a tree in its way: cut through at once, felled the way it flies — its logs mine)
				for ( const n of harvest.near( p.x, p.z, half + 0.5 ) ) {

					if ( n.kind !== 'tree' || hit.has( n.key ) || ws.cut.has( n.key ) || ! through( p, c.dir, n.x, n.z, n.r ) || p.y < n.y - 0.5 || p.y > n.y + 3 ) continue;
					hit.add( n.key );
					breakNode( n, c.dir.x, c.dir.z, p.y );

				}
				return false;

			} } );

		}

	};
	// F with a blade: its skill (none on the wheel: nothing — F's action, then); true if F was taken for it
	// ---------------------------------------------------------------- the rolling orb (a magic spell: skills.js)
	// As a monkey ball: a ball of glass round her (skillfx.js orb), rolling over the ground under its own weight —
	// downhill as fast as the hill takes it (to ORB.top) — and the keys steering it, the way the camera looks; it
	// bounces on hard landings and off what stands (trees, rocks, what's built, players: mover.js roll), knocks
	// crates, dummies and creatures about (hurt by how fast it hits them), and skims over water. She runs inside it,
	// upright; no fall hurts her while she's in it. Space bounces it, Z (her dodge) boosts it; a click lets her out
	// (from there, she falls as usual). Its ball is drawn for everyone from her pose (orb), turned by how it moved
	const ORB = { r: 0.95, g: 20, drive: 15, driveTop: 14, air: 0.25, top: 50, e: 0.6, eMin: 2.5, wall: 0.75, jump: 9.5, coyote: 0.18, dash: 12, drag: 0.12, water: 1.2 };
	const orb = { on: false, c: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(), w: new THREE.Vector3(), space: false, contact: false, n: new THREE.Vector3( 0, 1, 0 ), knocked: new Map(), seen: new Map(), air: 0, jumpT: 0 };
	const oN = new THREE.Vector3(), oT = new THREE.Vector3(), oD = new THREE.Vector3(), oQ = new THREE.Quaternion(), UP = new THREE.Vector3( 0, 1, 0 );
	// Z, the boost (a spin dash): at once to BOOST.speed (or faster, if it was going faster) the way the keys steer it
	// (else the way it rolls, else the way she faces), its top speed raised for a moment and eased back; locked onto
	// something (Q) within BOOST.range, a homing dash instead — straight at it, through the air, unhurt by its weight,
	// and off it with a bounce up, the blow landing as a hit at that speed. BOOST.cool between them; stamina, as a dodge.
	// Going fast leaves afterimages (orbtrail.js: anyone's orb, by its speed)
	const BOOST = { speed: 40, time: 0.7, top: 62, cool: 0.45, home: 46, homeTime: 0.9, range: 32, bounce: 10, reach: 1.1 };
	Object.assign( orb, { boostT: 0, cool: 0, home: null, wx: 0, wz: 0 } );
	const orbTrail = createOrbTrail( scene );
	// (its floor: the ground as she'd stand on it — the water's top where it's deep — and which way that faces)
	const orbFloor = ( x, z, y, n ) => {

		const g = groundAt( x, z, y ), t = world.heightAt( x, z ), wet = SEA - t > SWIM_DEPTH;
		if ( wet && g < SEA ) { n.set( 0, 1, 0 ); return SEA - 0.15; }
		if ( Math.abs( g - t ) > 0.05 ) { n.set( 0, 1, 0 ); return g; } // (a deck, a floor: flat)
		const e = 0.35;
		n.set( standAt( x - e, z ) - standAt( x + e, z ), 2 * e, standAt( x, z - e ) - standAt( x, z + e ) ).normalize();
		return g;

	};
	const orbIn = () => {

		const a = player.act;
		if ( orb.on || player.fly || player.swim || player.climb || a.sit > 0 || a.down > 0 || a.stun > 0 ) return;
		if ( ! skills.ready( 'orb' ) || ! vitals.useMana( SKILLS.orb.mana ) ) return;
		skills.used( 'orb' ); tkDrop();
		orb.on = true; a.orb = 1; a.block = false; a.aim = false; a.punch = - 1; a.strike = - 1; a.roll = 0; a.plunge = - 1; a.plState = null;
		orb.c.set( player.x, player.y + ORB.r + 0.02, player.z ); orb.v.set( 0, Math.max( player.vy, 0 ), 0 ); orb.w.set( 0, 0, 0 );
		orb.space = player.keys.has( 'Space' );
		skillFx.blink( player.x, player.y, player.z );

	};
	const orbOut = () => {

		if ( ! orb.on ) return;
		orb.on = false; player.act.orb = 0;
		player.y = Math.max( orb.c.y - ORB.r, groundAt( orb.c.x, orb.c.z, orb.c.y ) );
		player.vy = orb.v.y; player.onGround = false; player.airT = 0; player.peakY = player.y; // (a fall from here on counts)
		skillFx.blink( player.x, player.y, player.z );

	};
	const orbDash = () => {

		if ( orb.cool > 0 || ! vitals.use( COST.roll ) ) return;
		orb.cool = BOOST.cool;
		// (locked on, in reach: the homing dash)
		const t = lockOn.target ? lockTargets().find( ( x ) => x.key === lockOn.target ) : null;
		if ( t && t.pos.distanceTo( orb.c ) < BOOST.range ) {

			orb.home = { key: t.key, t: BOOST.homeTime };
			orb.v.copy( t.pos ).sub( orb.c ).setLength( BOOST.home * pstats.roll );
			orb.boostT = 0;
			skillFx.blinkTrail( orb.c.x, orb.c.y - ORB.r, orb.c.z, orb.v.x / BOOST.home, orb.v.z / BOOST.home );
			return;

		}
		const h = Math.hypot( orb.v.x, orb.v.z ), y = player.yaw + Math.PI, wl = Math.hypot( orb.wx, orb.wz );
		const dx = wl > 0.1 ? orb.wx / wl : h > 1 ? orb.v.x / h : Math.sin( y ), dz = wl > 0.1 ? orb.wz / wl : h > 1 ? orb.v.z / h : Math.cos( y );
		const sp = Math.max( BOOST.speed * pstats.roll, h + ORB.dash * pstats.roll );
		orb.v.x = dx * sp; orb.v.z = dz * sp;
		orb.boostT = BOOST.time;
		skillFx.blinkTrail( orb.c.x, orb.c.y - ORB.r, orb.c.z, dx, dz );

	};
	const orbStep = ( dt, wx, wz ) => {

		const a = player.act, R = ORB.r, lim = world.half - 4;
		if ( a.down > 0 || player.fly || a.weapon !== 'magic' || ! vitals.useMana( SKILLS.orb.drain * dt ) ) { orbOut(); return; }
		const amount = Math.min( 1, Math.hypot( wx, wz ) );
		if ( mover ) placeThings();
		// (Space: a jump — up, leaning off what it's on — if it's touched down in the last moment; held, the next as it lands)
		const space = player.keys.has( 'Space' );
		orb.air = orb.contact ? 0 : orb.air + dt;
		if ( space && ( ! orb.space || orb.contact ) && orb.air < ORB.coyote && orb.jumpT <= 0 ) {

			oT.copy( orb.n ).multiplyScalar( 0.35 ).add( UP ).normalize();
			const vn = orb.v.dot( oT );
			orb.v.addScaledVector( oT, Math.max( 0, ORB.jump * Math.sqrt( pstats.jump ) - Math.max( vn, 0 ) ) - Math.min( vn, 0 ) );
			orb.air = ORB.coyote; orb.jumpT = 0.25; orb.contact = false;

		}
		orb.jumpT -= dt;
		orb.space = space;
		// (the boost's moment, the homing dash's target: where it is now, or gone — out of time, or no longer there)
		orb.wx = wx; orb.wz = wz; orb.cool -= dt; orb.boostT = Math.max( 0, orb.boostT - dt );
		let homeTo = null;
		if ( orb.home ) { orb.home.t -= dt; const t = orb.home.t > 0 ? lockTargets().find( ( x ) => x.key === orb.home.key ) : null; if ( t ) homeTo = t.pos; else orb.home = null; }
		const top = ORB.top + ( BOOST.top - ORB.top ) * Math.min( 1, 1.6 * orb.boostT / BOOST.time ); // (held, then eased back)
		const n = Math.max( 1, Math.ceil( dt * 120 ) ), h = dt / n;
		let contact = false;
		const held = orbHeld();
		for ( let i = 0; i < n; i ++ ) {

			const v = orb.v, c = orb.c;
			if ( held ) {

				// (held by someone's telekinesis: drawn toward where they hold it, its own weight not felt)
				oT.set( held[ 0 ] - c.x, held[ 1 ] - c.y, held[ 2 ] - c.z ).multiplyScalar( 9 );
				if ( oT.length() > 16 ) oT.setLength( 16 );
				v.lerp( oT, 1 - Math.exp( - 25 * h ) );

			} else if ( homeTo ) {

				// (homing: steered hard at the target, through the air)
				oT.copy( homeTo ).sub( c ).setLength( BOOST.home * pstats.roll );
				v.lerp( oT, 1 - Math.exp( - 30 * h ) );

			} else v.y -= ORB.g * h;
			// (pushed the way the keys say, along what it's on; a little in the air)
			let gy = orbFloor( c.x, c.z, c.y, oN );
			const touching = ( c.y - gy ) * oN.y <= R + 0.06;
			if ( amount > 0 && ! held && ! homeTo ) {

				oT.set( wx, 0, wz ); if ( touching ) oT.addScaledVector( oN, - oT.dot( oN ) );
				const l = oT.length();
				if ( l > 1e-4 && v.dot( oT ) / l < ORB.driveTop * pstats.speed ) v.addScaledVector( oT, ORB.drive * ( touching ? 1 : ORB.air ) * h / l * amount );

			} else if ( touching ) { const k = Math.exp( - ORB.drag * h ), vn = v.dot( oN ); oT.copy( v ).addScaledVector( oN, - vn ).multiplyScalar( 1 - k ); v.sub( oT ); } // (rolling to a stop, slowly)
			if ( v.length() > top ) v.setLength( top );
			// (its step, through what stands: off it if it hits)
			oD.copy( v ).multiplyScalar( h );
			const hit = mover ? mover.roll( c.x, c.y, c.z, oD, R, i === 0 ) : null;
			if ( hit && hit.t < 1 ) {

				c.addScaledVector( oD, Math.max( 0, hit.t - 0.02 ) );
				const vn = v.x * hit.n.x + v.y * hit.n.y + v.z * hit.n.z;
				if ( vn < 0 ) { v.x -= ( 1 + ORB.wall ) * vn * hit.n.x; v.y -= ( 1 + ORB.wall ) * vn * hit.n.y; v.z -= ( 1 + ORB.wall ) * vn * hit.n.z; }
				if ( hit.t < 0.02 ) c.x += hit.n.x * 0.01, c.y += hit.n.y * 0.01, c.z += hit.n.z * 0.01; // (touching already: eased off it)
				if ( - vn > 4 && i === 0 ) skillFx.blinkTrail( c.x - hit.n.x * R, c.y - hit.n.y * R - 0.8, c.z - hit.n.z * R, 0, 0 ); // (a hard knock: motes off it)

			} else c.add( oD );
			c.x = THREE.MathUtils.clamp( c.x, - lim, lim ); c.z = THREE.MathUtils.clamp( c.z, - lim, lim );
			// (the ground: kept out of it; landing hard, it bounces; on water, slowed)
			gy = orbFloor( c.x, c.z, c.y, oN );
			const pen = R - ( c.y - gy ) * oN.y;
			if ( pen > - 0.02 ) {

				contact = true;
				if ( pen > 0 ) c.addScaledVector( oN, pen );
				const vn = v.dot( oN );
				if ( vn < 0 ) v.addScaledVector( oN, - ( 1 + ( - vn > ORB.eMin ? ORB.e : 0 ) ) * vn );
				if ( SEA - world.heightAt( c.x, c.z ) > SWIM_DEPTH && ! ground.iceAt( c.x, c.z ) ) v.multiplyScalar( Math.exp( - ORB.water * h ) );

			}

		}
		orb.contact = contact; orb.n.copy( oN );
		// (its turn: rolling — about the line across the way it goes — and in the air, spinning on as it was)
		if ( contact ) { orb.w.crossVectors( oN, orb.v ).divideScalar( R ); }
		const ang = orb.w.length() * dt;
		if ( ang > 1e-6 ) orb.q.premultiply( oQ.setFromAxisAngle( oD.copy( orb.w ).normalize(), ang ) );
		// (what it rolls into: knocked away; a creature hurt, by how fast)
		const sp = orb.v.length(), now = performance.now() / 1000;
		for ( const b of sim.bodies.values() ) {

			const p = sim.where( b ), dx = p[ 0 ] - orb.c.x, dy = p[ 1 ] - orb.c.y, dz = p[ 2 ] - orb.c.z, d = Math.hypot( dx, dy, dz );
			if ( d > R + radiusOf( b ) + 0.1 || sp < 2 || now - ( orb.knocked.get( b.id ) ?? - 9 ) < 0.4 ) continue;
			const into = ( orb.v.x * dx + orb.v.y * dy + orb.v.z * dz ) / ( d || 1 );
			if ( into < 1 ) continue;
			orb.knocked.set( b.id, now );
			const m = b.desc.mass ?? 20, k = Math.min( 30, into * 1.3 ) * m;
			act( { type: 'push', id: b.id, impulse: [ dx / d * k, m * Math.min( 6, 1 + into * 0.25 ), dz / d * k ], point: [ p[ 0 ], p[ 1 ], p[ 2 ] ] } );
			orb.v.multiplyScalar( 1 - Math.min( 0.35, m / 300 ) ); // (a heavy one slows it)

		}
		for ( const v of npcView ) {

			if ( v.st === ST.DEAD ) continue;
			const dx = v.x - orb.c.x, dz = v.z - orb.c.z, d = Math.hypot( dx, dz );
			if ( d > R + slimes.radius * v.size || Math.abs( v.y + slimes.radius * v.size - orb.c.y ) > R + 0.8 || sp < 5 || now - ( orb.knocked.get( 'n' + v.id ) ?? - 9 ) < 0.7 ) continue;
			orb.knocked.set( 'n' + v.id, now );
			hurtSlime( v, ( 4 + sp * 1.1 ) * pstats.melee, dx, dz, Math.min( 14, 3 + sp * 0.4 ) );
			orb.v.multiplyScalar( 0.8 );

		}
		for ( const d of dummies?.list ?? [] ) {

			const dx = d.x - orb.c.x, dz = d.z - orb.c.z;
			if ( Math.hypot( dx, dz ) < R + 0.4 && sp > 3 && now - ( orb.knocked.get( 'd' + d.x ) ?? - 9 ) > 0.6 ) { orb.knocked.set( 'd' + d.x, now ); dummies.punch( orb.c.x, orb.c.z, Math.atan2( dx, dz ), R + 1, 0, Math.min( 3, sp / 6 ) ); }

		}
		// (the homing dash's end: at the target — a blow, if the rolling into it above didn't land one just now — and
		// off it, back and up)
		if ( homeTo && orb.c.distanceTo( homeTo ) < R + BOOST.reach ) {

			const key = orb.home.key, dx = homeTo.x - orb.c.x, dz = homeTo.z - orb.c.z, l = Math.hypot( dx, dz ) || 1, hs = BOOST.home * pstats.roll;
			if ( key.startsWith( 'slime-' ) ) {

				const v = npcView.find( ( n ) => 'slime-' + n.id === key && n.st !== ST.DEAD );
				if ( v && now - ( orb.knocked.get( 'n' + v.id ) ?? - 9 ) > 0.3 ) { orb.knocked.set( 'n' + v.id, now ); hurtSlime( v, ( 4 + hs * 1.1 ) * pstats.melee, dx, dz, Math.min( 14, 3 + hs * 0.4 ) ); }

			} else if ( key.startsWith( 'dummy-' ) ) {

				const d = dummies?.list.find( ( x ) => x.key === key );
				if ( d && now - ( orb.knocked.get( 'd' + d.x ) ?? - 9 ) > 0.3 ) { orb.knocked.set( 'd' + d.x, now ); dummies.punch( orb.c.x, orb.c.z, Math.atan2( dx, dz ), R + 1.5, 0, 3 ); }

			}
			orb.v.set( - dx / l * 3, BOOST.bounce, - dz / l * 3 );
			orb.home = null; orb.contact = false; orb.air = ORB.coyote;

		}
		// (her: upright inside it, on its floor)
		player.x = orb.c.x; player.z = orb.c.z; player.y = orb.c.y - R + 0.06;
		player.vy = 0; player.onGround = true; player.airT = 0; player.peakY = null; player.swim = false;

	};
	// a player held (me, in my orb: someone's telekinesis — tk 'p:' + mine in their pose): where they hold me (tkTo),
	// steered there on my machine, as I move myself; thrown (their tkFn counted on, tkFid mine): their throw's
	// velocity, mine at once
	const orbHeld = () => {

		const me = coop?.session.me;
		if ( ! me ) return null;
		for ( const pl of coop.players.values() ) {

			const A = pl.pose?.act, to = A?.tkTo;
			if ( A?.tk === 'p:' + me && Array.isArray( to ) && to.length === 3 && to.every( Number.isFinite ) ) return to;

		}
		return null;

	};
	const flingsSeen = new Map();
	const orbFlings = () => {

		const me = coop?.session.me;
		if ( ! me ) return;
		for ( const [ pid, pl ] of coop.players ) {

			const A = pl.pose?.act;
			if ( ! A ) continue;
			const was = flingsSeen.get( pid );
			flingsSeen.set( pid, A.tkFn );
			if ( was === undefined || was === A.tkFn || A.tkFid !== me || ! orb.on ) continue;
			const v = A.tkFv;
			if ( ! Array.isArray( v ) || v.length !== 3 || ! v.every( Number.isFinite ) ) continue;
			orb.v.set( ...v ); if ( orb.v.length() > TK.speed + 4 ) orb.v.setLength( TK.speed + 4 );
			skillFx.blinkTrail( orb.c.x, orb.c.y - ORB.r, orb.c.z, 0, 0 );

		}

	};
	// (each frame: my ball, and the others' — theirs turned by how far they've rolled since)
	const orbDraw = () => {

		orbFlings();

		if ( orb.on ) { skillFx.orb( 'me', orb.c.x, orb.c.y, orb.c.z, orb.q, ORB.r ); orbTrail.at( 'me', orb.c.x, orb.c.y, orb.c.z, ORB.r, frameDt, orb.q ); }
		for ( const [ id ] of avatars.avatars ) {

			const P = coop?.players.get( id )?.pose;
			if ( ! P?.act?.orb ) { orb.seen.delete( id ); continue; }
			let o = orb.seen.get( id );
			if ( ! o ) orb.seen.set( id, o = { q: new THREE.Quaternion(), x: P.x, z: P.z } );
			const dx = P.x - o.x, dz = P.z - o.z, d = Math.hypot( dx, dz );
			if ( d > 1e-4 && d < 5 ) o.q.premultiply( oQ.setFromAxisAngle( oD.set( dz / d, 0, - dx / d ), d / ORB.r ) );
			o.x = P.x; o.z = P.z;
			skillFx.orb( id, P.x, P.y + ORB.r - 0.06, P.z, o.q, ORB.r );
			orbTrail.at( id, P.x, P.y + ORB.r - 0.06, P.z, ORB.r, frameDt, o.q );

		}
		orbTrail.update( frameDt );

	};

	// ---------------------------------------------------------------- telekinesis (a magic spell: skills.js)
	// As a physics gun: a click takes hold of the crate, ball or barrel under the crosshair (within TK.reach), a beam
	// from her hand to it; it's held where she aims, as far out as it was (from her — the wheel: nearer, further), and
	// follows; a click sets it down, F throws it the way she looks (hard enough to hurt a creature it hits). Mana: a
	// little to take hold, more each second held, more to throw. The world (whoever runs it: sim.js 'hold') does the
	// moving, renewed TK.send times a second; everyone draws the beam from the holder's pose (tk: the body's id)
	const TK = { reach: 18, min: 1.6, max: 14, step: 0.8, send: 1 / 15, speed: 24, thrownT: 1.6, hurtV: 6 };
	const tk = { id: null, dist: 5, sendT: 0, to: new THREE.Vector3(), end: new THREE.Vector3(), thrown: [] };
	const tkDir = new THREE.Vector3(), tkO = new THREE.Vector3(), tkHand = new THREE.Vector3(), tkPose = new Float64Array( 7 ), tkV = new THREE.Vector3();
	const radiusOf = ( b ) => ( b.desc.shape === 'box' ? b.desc.size[ 0 ] * 0.6 : b.desc.shape === 'tree' ? b.desc.size[ 0 ] + 0.3 : b.desc.size[ 0 ] );
	// (where along a body the crosshair's line comes nearest: a felled tree, anywhere along its trunk; else its middle)
	const tkAxis = new THREE.Vector3(), tkQ = new THREE.Quaternion(), tkP = new THREE.Vector3();
	const rayTo = ( b, s, o, dir ) => {

		const at = ( px, py, pz ) => { tkV.set( px - o.x, py - o.y, pz - o.z ); const t = tkV.dot( dir ); return [ t, tkV.addScaledVector( dir, - t ).length() ]; };
		if ( b.desc.shape !== 'tree' ) return at( s[ 0 ], s[ 1 ], s[ 2 ] );
		tkAxis.set( 0, 1, 0 ).applyQuaternion( tkQ.set( s[ 3 ], s[ 4 ], s[ 5 ], s[ 6 ] ) );
		let best = null;
		for ( let k = - 2; k <= 3; k ++ ) { tkP.set( s[ 0 ], s[ 1 ], s[ 2 ] ).addScaledVector( tkAxis, b.desc.size[ 1 ] * k / 6 ); const r = at( tkP.x, tkP.y, tkP.z ); if ( ! best || r[ 1 ] < best[ 1 ] ) best = r; }
		return best;

	};
	// (how far out along the view the player is: what's held is that much further than its distance from her)
	const tkB = new THREE.Vector3();
	const tkBase = () => Math.max( 0, tkB.set( player.x - camera.position.x, player.y + 1.2 - camera.position.y, player.z - camera.position.z ).dot( tkDir ) );
	// (a player in their rolling orb can be held too: id 'p:' + theirs — see "a player held", below)
	const playerOf = ( id ) => ( typeof id === 'string' && id.startsWith( 'p:' ) ? id.slice( 2 ) : null );
	const orbPoseAt = ( pid, out ) => {

		if ( pid === coop?.session.me ) return orb.on ? out.copy( orb.c ) : null;
		const P = coop?.players.get( pid )?.pose;
		return P?.act?.orb ? out.set( P.x, P.y + ORB.r - 0.06, P.z ) : null;

	};
	const drawnAt = ( id, out ) => { const pid = playerOf( id ); if ( pid ) return orbPoseAt( pid, out ); if ( ! sim.pose( id, tkPose ) ) { const b = sim.bodies.get( id ); if ( ! b ) return null; const s = sim.where( b ); return out.set( s[ 0 ], s[ 1 ], s[ 2 ] ); } return out.set( tkPose[ 0 ], tkPose[ 1 ], tkPose[ 2 ] ); };
	const heldByOthers = () => { const s = new Set(); for ( const pl of coop?.players.values() ?? [] ) if ( pl.pose?.act?.tk ) s.add( pl.pose.act.tk ); return s; };
	const tkGrab = () => {

		camera.getWorldDirection( tkDir ); tkO.copy( camera.position );
		const taken = heldByOthers(), base = tkBase();
		let best = null, bt = Infinity;
		for ( const b of sim.bodies.values() ) {

			if ( taken.has( b.id ) ) continue;
			const [ t, off ] = rayTo( b, sim.where( b ), tkO, tkDir );
			if ( t < 0.5 || t > TK.reach + base ) continue;
			if ( off < radiusOf( b ) + 0.4 + t * 0.035 && t < bt ) { bt = t; best = b; }

		}
		// (the others in their orbs)
		for ( const [ pid, pl ] of coop?.players ?? [] ) {

			const key = 'p:' + pid;
			if ( pid === coop.session.me || taken.has( key ) || ! orbPoseAt( pid, tkO.clone() ) ) continue;
			const P = pl.pose;
			tkV.set( P.x - tkO.x, P.y + ORB.r - 0.06 - tkO.y, P.z - tkO.z );
			const t = tkV.dot( tkDir );
			if ( t < 0.5 || t > TK.reach + base ) continue;
			const off = tkV.addScaledVector( tkDir, - t ).length();
			if ( off < ORB.r + 0.4 + t * 0.035 && t < bt ) { bt = t; best = { id: key }; }

		}
		if ( ! best || ! vitals.useMana( SKILLS.telekinesis.mana ) ) return;
		tk.id = best.id; tk.dist = THREE.MathUtils.clamp( bt - base, TK.min, TK.max ); tk.sendT = 0;
		player.act.tk = best.id;
		drawnAt( best.id, tk.end );

	};
	const tkDrop = ( fling = null ) => {

		if ( tk.id === null ) return;
		const a = player.act, pid = playerOf( tk.id );
		if ( pid ) { a.tkTo = null; if ( fling ) { a.tkFn = ( a.tkFn + 1 ) % 1000; a.tkFid = pid; a.tkFv = fling; } } // (a player: let go, or thrown — they see it in my pose)
		else {

			act( { type: 'hold', id: tk.id, to: null, ...( fling ? { fling } : {} ) } );
			if ( fling ) tk.thrown.push( { id: tk.id, t: TK.thrownT, last: null, hit: new Set() } );

		}
		tk.id = null; a.tk = 0;

	};
	const tkThrow = () => {

		if ( tk.id === null || ! vitals.useMana( SKILLS.telekinesis.throw ) ) return;
		camera.getWorldDirection( tkDir );
		tkDrop( [ tkDir.x * TK.speed, tkDir.y * TK.speed + 2, tkDir.z * TK.speed ].map( ( v ) => + v.toFixed( 2 ) ) );

	};
	const tkStep = ( dt ) => {

		const a = player.act;
		if ( tk.id !== null && ( ! ( playerOf( tk.id ) ? orbPoseAt( playerOf( tk.id ), tkO ) : sim.bodies.has( tk.id ) ) || a.weapon !== 'magic' || a.down > 0 || a.sit > 0 || player.swim || player.climb || ! vitals.useMana( SKILLS.telekinesis.drain * dt ) ) ) tkDrop();
		if ( tk.id !== null ) {

			camera.getWorldDirection( tkDir );
			tk.to.copy( camera.position ).addScaledVector( tkDir, tkBase() + tk.dist );
			tk.to.y = Math.max( tk.to.y, standAt( tk.to.x, tk.to.z ) + 0.4 );
			if ( playerOf( tk.id ) ) a.tkTo = [ + tk.to.x.toFixed( 2 ), + tk.to.y.toFixed( 2 ), + tk.to.z.toFixed( 2 ) ]; // (a player: where they're held, in my pose)
			else if ( ( tk.sendT -= dt ) <= 0 ) { tk.sendT = TK.send; act( { type: 'hold', id: tk.id, to: [ + tk.to.x.toFixed( 2 ), + tk.to.y.toFixed( 2 ), + tk.to.z.toFixed( 2 ) ] } ); }
			drawnAt( tk.id, tk.end );
			const f = hero?.fists?.();
			if ( f?.length ) skillFx.beam( 'me', tkHand.copy( f[ 1 ] ), tkDir, tk.end );

		}
		// (the others' beams: from their hand, the way they face, into what they hold)
		for ( const [ id, av ] of avatars.avatars ) {

			const P = coop?.players.get( id )?.pose, f = av.hero?.fists?.();
			if ( ! P?.act?.tk || ! f?.length || ! drawnAt( P.act.tk, tkO ) ) continue;
			tkHand.copy( f[ 1 ] );
			tkV.set( Math.sin( P.yaw ?? 0 ), 0, Math.cos( P.yaw ?? 0 ) ).lerp( tkDir.subVectors( tkO, tkHand ).normalize(), 0.5 );
			skillFx.beam( id, tkHand, tkV, tkO );

		}
		// (what I threw: a creature it flies into hurt, by how fast — mine to decide, as my blows)
		for ( let i = tk.thrown.length - 1; i >= 0; i -- ) {

			const T = tk.thrown[ i ], b = sim.bodies.get( T.id );
			if ( ( T.t -= dt ) <= 0 || ! b ) { tk.thrown.splice( i, 1 ); continue; }
			const s = sim.where( b );
			if ( T.last && dt > 0 ) {

				const v = Math.hypot( s[ 0 ] - T.last[ 0 ], s[ 1 ] - T.last[ 1 ], s[ 2 ] - T.last[ 2 ] ) / dt;
				if ( v > TK.hurtV ) for ( const n of npcView ) {

					if ( n.st === ST.DEAD || T.hit.has( n.id ) ) continue;
					if ( Math.hypot( n.x - s[ 0 ], n.z - s[ 2 ] ) < slimes.radius * n.size + radiusOf( b ) + 0.2 && Math.abs( ( n.y ?? s[ 1 ] ) - s[ 1 ] ) < 1.5 ) {

						T.hit.add( n.id );
						hurtSlime( n, ( 6 + v * 1.1 ) * pstats.spell, s[ 0 ] - T.last[ 0 ], s[ 2 ] - T.last[ 2 ], 6 );

					}

				}

			}
			T.last = [ s[ 0 ], s[ 1 ], s[ 2 ] ];

		}

	};
	const tkReachOf = ( P ) => ( P?.act?.tk ? drawnAt( P.act.tk, new THREE.Vector3() ) : null );
	const skillKey = () => {

		const w = player.act.weapon;
		if ( w === 'magic' ) { if ( tk.id === null ) return false; tkThrow(); return true; } // (telekinesis: F throws what's held)
		const id = skills.current( w );
		if ( ! id ) return false;
		startSkill( id );
		return true;

	};

	// ---- experience (progress.js): a "+n XP" by the bars; a level up's banner
	const xpEl = Object.assign( document.createElement( 'div' ), { id: 'xp-pop' } ), lvEl = Object.assign( document.createElement( 'div' ), { id: 'levelup' } );
	document.body.append( xpEl, lvEl );
	document.head.append( Object.assign( document.createElement( 'style' ), { textContent: `
#xp-pop { position: fixed; left: calc(16px + env(safe-area-inset-left)); top: calc(86px + env(safe-area-inset-top)); z-index: 5; pointer-events: none; font: 700 13px system-ui, sans-serif;
	color: #d9c4ff; text-shadow: 0 1px 3px #000; opacity: 0; transition: opacity .4s; }
#xp-pop.on { opacity: 1; transition: none; }
#levelup { position: fixed; left: 50%; top: 22%; transform: translate(-50%, -50%) scale(.9); z-index: 6; pointer-events: none; text-align: center; color: #ffd25a;
	font: 800 38px system-ui, sans-serif; text-shadow: 0 2px 10px rgba(0,0,0,.8), 0 0 24px rgba(255, 190, 60, .5); opacity: 0; transition: opacity .6s, transform .6s; }
#levelup small { display: block; font: 600 15px system-ui, sans-serif; color: #fffdf4; margin-top: 4px; }
#levelup.on { opacity: 1; transform: translate(-50%, -50%) scale(1); transition: opacity .2s, transform .3s cubic-bezier(.3, 1.6, .5, 1); }` } ) );
	let xpSum = 0, xpTimer = 0, lvTimer = 0;
	const gainXp = ( n ) => {

		const up = progress.gain( n );
		xpSum += n; xpEl.textContent = `+${ xpSum } XP`; xpEl.classList.add( 'on' );
		clearTimeout( xpTimer ); xpTimer = setTimeout( () => { xpEl.classList.remove( 'on' ); xpSum = 0; }, 1800 );
		if ( up ) {

			lvEl.innerHTML = `Level ${ progress.level }!<small>+${ up * 3 } attribute points · ${ touch ? 'the bag' : 'I' } → Character</small>`;
			const fresh = Object.values( SKILLS ).filter( ( S ) => S.level > progress.level - up && S.level <= progress.level );
			if ( fresh.length ) lvEl.querySelector( 'small' ).append( ` · new skill: ${ fresh.map( ( S ) => S.icon + ' ' + S.name ).join( ', ' ) }` );
			lvEl.classList.add( 'on' );
			clearTimeout( lvTimer ); lvTimer = setTimeout( () => lvEl.classList.remove( 'on' ), 3200 );

		}

	};

	// someone else's swing starting (avatars.js): the dummies take it on my screen too; a weapon's blow, when it lands,
	// knocks me (blocking it, facing them: only a nudge)
	const blows = [];
	const theirBlow = ( x, z, yaw, A, h, id ) => {

		const w = A.weapon ?? 'fists';
		if ( w === 'fists' ) { dummies?.punch( x, z, yaw ); if ( pvpOn() ) blows.push( { t: 0.12, id, w, combo: 0 } ); return; }
		const { strike } = h.attackTiming( w, A.combo ?? 0 );
		const t = Math.max( 0, strike - Math.max( 0, A.punch ) );
		if ( typeof A.skill === 'string' && SKILLS[ A.skill ]?.weapon === w ) {

			// a skill of theirs: its wind-up now, what it does at the clip's moment (skillCast: what reaches me)
			const pose = () => coop?.players.get( id )?.pose, at = validAt( A.sat );
			skillWindup( id, h, A.skill, t, pose, at );
			pendingHits.push( { t, f: () => { const P = pose(); if ( P ) skillCast( id, h, A.skill, P, validAt( P.act?.sat ) ?? at ); } } ); // (where it's aimed by then)
			return;

		}
		if ( w === 'magic' ) {

			// a spell of theirs: its circle now, its release at the clip's moment, from where they are then
			const pose = () => coop?.players.get( id )?.pose;
			windup( id, h, A.combo ?? 0, t, pose );
			pendingHits.push( { t, f: () => { const P = pose(); if ( P ) cast( id, h, A.combo ?? 0, P ); } } );
			return;

		}
		dummies?.punch( x, z, yaw, REACH[ w ], t, w === 'greatsword' ? 2 : 1.4 );
		blows.push( { t, id, w, combo: A.combo ?? 0 } );

	};
	const blowsLand = ( dt ) => {

		for ( let i = blows.length - 1; i >= 0; i -- ) {

			const b = blows[ i ];
			if ( ( b.t -= dt ) > 0 ) continue;
			blows.splice( i, 1 );
			const P = coop?.players.get( b.id )?.pose, a = player.act;
			if ( ! pvpOn() || ! P || player.fly || a.roll > 0 || ! inReach( P.x, P.y, P.z, P.yaw, b.w, player.x, player.y, player.z ) ) continue;
			let dx = player.x - P.x, dz = player.z - P.z;
			const l = Math.hypot( dx, dz ) || 1; dx /= l; dz /= l;
			const my = hero?.yaw ?? player.yaw + Math.PI;
			const blocked = a.block && ( - dx * Math.sin( my ) - dz * Math.cos( my ) ) > 0.4;
			shoves.hit( dx, dz, BLOW[ b.w ] * ( blocked ? 0.35 : 1 ) );
			if ( ! blocked ) { a.hit = 0; a.punch = - 1; a.strike = - 1; if ( player.climb ) endClimb( true ); }
			hurtByPlayer( b.id, DMG[ b.w ] * ( b.combo === 2 ? 1.3 : 1 ) * powerOf( b.id, 'pw' ), blocked );

		}

	};

	// the moves' starts
	const moves = {
		punch: () => {

			const a = player.act;
			if ( a.weapon !== 'fists' ) { attack(); return; }
			if ( player.fly || player.swim || player.climb || a.roll > 0 || a.stun > 0 || a.sit > 0 || ( a.punch >= 0 && a.punch < a.punchT * 0.6 ) || ! vitals.use( COST.punch ) ) return;
			a.punch = 0; a.side = - a.side; a.punchT = 0.36;
			// a crate or ball in front of her, within reach: knocked away (whoever runs the world does it)
			const y = hero?.yaw ?? player.yaw + Math.PI, fx = Math.sin( y ), fz = Math.cos( y );
			dummies?.punch( player.x, player.z, y );
			{ const x = player.x, z = player.z, py = player.y; pendingHits.push( { t: 0.12, f: () => { hitSlimes( x, py, z, y, REACH.fists, Math.round( DMG.fists * pstats.melee ), KB.fists ); hitNode( x, py, z, y, 'fists' ); } } ); } // (as the fist lands)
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

			if ( orb.on ) { orbDash(); return; } // (in the rolling orb: a dash)
			const a = player.act;
			if ( player.fly || player.swim || player.climb || ! player.onGround || a.roll > 0 || a.stun > 0 || a.plunge >= 0 || a.sit > 0 || ! vitals.use( COST.roll ) ) return;
			// (magic: a blink — gone in a burst of light, a quick step as a mist of motes, back: BLINK)
			a.blink = a.weapon === 'magic' ? 1 : 0;
			a.rollT = a.blink ? BLINK.t : ROLL_T;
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
		// (right button / the touch guard: magic aims — over her shoulder, a crosshair, bolts to where it points; the
		// rest block)
		// (held while she climbs: no guard on the wall; it goes up once she's off, if still held — climbStep's end)
		block: ( on ) => {

			const a = player.act, can = on && ! ( a.stun > 0 ) && ! ( a.down > 0 ) && ! ( a.sit > 0 ) && ! player.climb;
			blockHeld = on;
			if ( a.weapon === 'magic' ) { a.block = false; if ( can && ! a.aim ) lockOn.release(); a.aim = can; if ( ! can ) a.at = null; return; }
			a.block = can; a.aim = false;

		},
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
		if ( pvpShown !== null && !! session?.config.pvp !== pvpShown ) chat.system( session?.config.pvp ? 'PvP is on: players can hurt each other' : 'PvP is off' );
		pvpShown = !! session?.config.pvp;
		const v = session?.config.voice ?? 'none';
		if ( voiceShown !== null && v !== voiceShown ) chat.system( v === 'none' ? 'Voice chat is off' : `Voice chat: ${ v }${ micInput === 'ptt' ? ' — hold T to talk' : '' }` );
		voiceShown = v;
		updateVoiceHud();

	};
	// ---------------------------------------------------------------- PvP (the host's to allow; off unless they do)
	// Off: the others' blows, spells and skills pass me by — no harm, no knockback, bolts fly through players. On: each
	// machine decides what reaches its own player, as with everything else — knocked back, flinching, and hurt
	// (PVP of the blow's or spell's damage, by the attacker's strength or mana: their pose's pw, sp); a guard facing it
	// takes it on stamina, as with slimes
	const PVP = 0.75;
	const pvpOn = () => !! session?.config.pvp;
	const setPvp = ( on ) => { if ( session?.isOwner ) session.setConfig( { pvp: !! on } ); };
	const powerOf = ( who, k ) => { const v = Number( coop?.players.get( who )?.pose?.act?.[ k ] ); return Number.isFinite( v ) ? Math.min( 2.6, Math.max( 1, v ) ) : 1; };
	const hurtByPlayer = ( who, dmg, blocked = false ) => {

		if ( ! pvpOn() || ! ( dmg > 0 ) || player.act.down > 0 ) return;
		let n = dmg * PVP;
		if ( blocked ) n *= vitals.spend( n * COST.blockPerDmg );
		if ( n < 0.5 ) return;
		vitals.damage( Math.round( n ) );
		if ( vitals.down > 0 ) chat.system( `${ session?.member( who )?.name ?? 'Someone' } defeated you` );

	};
	let pvpShown = session?.config.pvp ?? null;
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
		[ 'pvp', 'on | off', 'players can hurt each other (the host)' ],
		[ 'slimes', 'on | off | here', 'creatures on or off (everyone\'s); here: one in front of you' ],
		[ 'heal', '', 'full hit points and stamina' ],
		[ 'pos', '', 'where you are, the day and the time' ],
		[ 'fly', '', 'fly or land (Space up, C down, Shift fast)' ],
		[ 'tp', 'x z | village', 'go to a place, or the nearest village (again: the next)' ],
		[ 'time', 'HH:MM | dawn | noon | sunset | night…', 'the time of day' ],
		[ 'timespeed', 'stop | normal | fast', 'how fast the day goes' ],
		[ 'day', '+n | -n', 'days on or back (the moon follows)' ],
		[ 'moon', 'new | crescent | first | gibbous | full | last', 'the next night with that moon' ],
		[ 'fog', FOG_NAMES.join( ' | ' ) + ' | auto', 'auto: morning fog as it comes' ],
		[ 'weather', WEATHERS.join( ' | ' ), 'the weather (auto: as it comes)' ],
		[ 'give', 'wood | stone [amount] [player ID]', 'into your inventory, or that player\'s (IDs: the Players page); 1 if no amount' ],
		[ 'xp', 'amount', 'experience (levels as it adds up)' ],
		[ 'respec', '', 'every attribute point back, to spend again' ],
		[ 'save', '', 'save now (the world: the host\'s; what you carry: yours)' ]
	];
	const tpSeen = new Set(); // (!tp village: those been to)
	const CHEAT_FREE = new Set( [ 'help', 'cheats', 'pvp', 'pos', 'save' ] );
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
			case 'pvp':
				if ( ! session ) { say( 'PvP is for games with friends (open this one to them: the menu, Players)' ); break; }
				if ( args[ 0 ] !== 'on' && args[ 0 ] !== 'off' || ! session.isOwner ) { say( `PvP is ${ pvpOn() ? 'on' : 'off' }${ session.isOwner ? ': !pvp on, !pvp off' : ' (the host decides)' }` ); break; }
				setPvp( args[ 0 ] === 'on' );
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
			case 'xp': {

				const n = Math.round( Number( args[ 0 ] ) );
				if ( ! ( n > 0 ) ) { say( `!xp amount (level ${ progress.level }, ${ progress.xp } / ${ progress.need } XP)` ); break; }
				gainXp( Math.min( n, 1e7 ) );
				say( `+${ n } XP: level ${ progress.level }, ${ progress.points } points to spend` );
				break;

			}
			case 'respec':
				progress.respec();
				say( `${ progress.points } attribute points to spend (I → Character)` );
				break;
			case 'fly':
				player.fly = ! player.fly; player.vy = 0;
				say( player.fly ? 'Flying: Space up, C down, Shift fast; !fly again to land' : 'Landing' );
				break;
			case 'tp': {

				let [ x, z ] = args.map( Number );
				const lim = world.size / 2 - 10;
				if ( args[ 0 ] === 'village' ) {

					const v = villagesHere().filter( ( o ) => o !== villageAt( villages, player.x, player.z, 25 ) && ! tpSeen.has( o ) ).sort( ( a, b ) => Math.hypot( a.x - player.x, a.z - player.z ) - Math.hypot( b.x - player.x, b.z - player.z ) )[ 0 ];
					if ( ! v ) { say( villagesHere().length ? 'That was the last one; again starts over' : 'No villages in this world' ); tpSeen.clear(); break; }
					tpSeen.add( v );
					x = v.x + 3; z = v.z + 3;

				}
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
		{ label: 'Shadow distance', options: [ '70 m', '300 m' ], values: [ '0', '3' ], ...saved( 'csm', touch ? '0' : '3' ), hint: 'far: trees shade the hills (~3 ms of CPU a frame: 3 shadow cascades, the far two taking turns)' },
		{ label: 'Shadow updates', options: [ 'every frame', 'every 2nd' ], hint: 'every 2nd: about half the shadow CPU (2–3 ms a frame)', get: () => shadowEvery - 1, set: ( i ) => { shadowEvery = i + 1; saveSetting( 'shadowEvery', shadowEvery ); } },
		{ heading: 'nature' },
		{ label: 'Grass', options: [ 'full', 'low', 'off' ], values: [ 'full', 'low', 'off' ], ...saved( 'grass', touch ? 'low' : 'full' ) },
		{ label: 'Grass sway', options: onOff, values: [ '0', '1' ], ...saved( 'wind', '1' ) },
		{ label: 'Distant trees', options: [ 'full', 'simplified' ], values: [ '0', '1' ], ...saved( 'impostors', touch ? '1' : '0' ) },
		{ heading: 'effects' },
		{ label: 'Ambient occlusion', options: onOff, get: () => ( aoMode ? 1 : 0 ), set: ( i ) => { aoMode = i; saveSetting( 'ao', i ); } },
		{ label: 'Outlines', options: onOff, get: () => uOutlines.value, set: ( i ) => { uOutlines.value = i; saveSetting( 'outlines', i ); } },
		{ label: 'Sun shafts', options: onOff, get: () => ( godrays.enabled ? 1 : 0 ), set: ( i ) => { godrays.enabled = i === 1; saveSetting( 'godrays', i ); } },
		{ label: 'Lens flare', options: onOff, get: () => ( flareOn ? 1 : 0 ), set: ( i ) => { flareOn = i === 1; saveSetting( 'flare', i ); } },
		{ label: 'Speed effects', options: onOff, get: () => ( speedFx.enabled ? 1 : 0 ), set: ( i ) => { speedFx.enabled = i === 1; saveSetting( 'speedfx', i ); }, hint: 'going fast (flying, the orb, a long fall): a wider view, blurred edges, speed lines, a slight tremble' },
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
		[ 'W A S D', 'move' ], [ 'Shift', 'run' ], [ 'Space', 'jump' ], [ 'C', 'crouch (hold)' ], [ 'Z', 'dodge roll (magic: a blink)' ], [ 'left click', 'punch / attack (in the air with the greatsword: a jumping slash; magic: the spell picked; Telekinesis: grab / set down, F throws, the wheel nearer / further; Rolling Orb: in / out, Space jumps, Z dashes)' ], [ 'mouse wheel', 'pick a skill of the weapon held (magic: its spells; greatsword: its arts)' ],
		[ 'right click', 'block (hold; magic: aim — bolts go to the crosshair)' ], [ 'E', 'weapon wheel (hold, point, let go; a tap: the next one)' ], [ '1 2 3 4', 'fists, sword & shield, greatsword, magic' ], [ 'Q', 'lock on (Q again: let go; a flick of the mouse: the next target)' ], [ 'V', 'third / first person' ], [ 'F', 'action: open or close a door, sit by the fire / stand up, sleep in a bed (at night; everyone in bed: morning); nothing here, with the greatsword: its skill' ], [ 'B', 'build: the build menu (then click: place, R: turn, wheel: piece, G: wood / stone, F: make the piece looked at of that, X held: take down, B: the menu, right click: stop)' ], [ 'I', 'inventory: items, equipment, skills, character (level, attributes)' ], [ 'K', 'skills book' ], [ 'M', 'the map' ], [ 'T', 'push to talk (hold)' ], [ 'Enter', 'chat' ], [ 'Tab', 'players' ], [ 'Esc', 'this menu' ]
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
	const layerOf = ( grid, dim, trees, ice ) => ( { image: paintMap( grid, SEA, dim, trees, ice ), x0: grid.x0, z0: grid.z0, spacing: grid.spacing, cols: grid.cols } );
	const mapT0 = performance.now();
	const mapLayers = [ layerOf( world.maps.coarse, 0.62 ), layerOf( world.maps.fine, 1, world.trees, world.iceAt ) ];
	const mapMs = performance.now() - mapT0;
	let waypoint = null;
	const mapMarkers = () => {

		const list = [ { kind: 'spawn', x: world.spawn.x, z: world.spawn.z, been: true }, ...villagesHere().map( ( v ) => ( { kind: 'village', x: v.x, z: v.z, name: v.name, been: been.has( v.name ), color: '#f4e3b8' } ) ) ];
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
	const fullMap = createFullMap( { layers: mapLayers, half: world.size / 2, markers: mapMarkers, me: () => player, onWaypoint: ( w ) => { waypoint = w; }, onTravel: ( m ) => { if ( travelTo( m ) ) menu.close(); } } );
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
				{ label: 'PvP', options: onOff, get: () => ( pvpOn() ? 1 : 0 ), set: ( i ) => setPvp( i === 1 ), disabled: () => ! session?.isOwner, show: () => !! session,
					hint: 'players can hurt each other with blows, spells and skills' + ( session?.isOwner ? '' : ' — the host decides' ) },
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
			cheatsOn() ? 'Cheats allowed (!help in the chat)' : '',
			pvpOn() ? 'PvP on' : ''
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
		canvas.addEventListener( 'click', () => { if ( inv.open ) { inv.toggle( false ); return; } if ( ! menu.isOpen ) lock(); } );
		document.addEventListener( 'pointerlockchange', () => {

			const locked = document.pointerLockElement === canvas;
			start.classList.toggle( 'hidden', locked || menu.isOpen || chat.typing || inv.open || q.get( 'overlay' ) === '0' );
			if ( wasLocked && ! locked && ! chat.typing && ! creator?.open && ! menu.isOpen && ! bv.menuOpen && ! inv.open && ! benching ) openMenu();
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
		// (the book open: Esc, I or K close it or turn its page; nothing else)
		if ( inv.open ) { if ( ! e.repeat ) { if ( e.code === 'Escape' ) inv.toggle( false ); else if ( e.code === 'KeyI' ) book( 'items' ); else if ( e.code === 'KeyK' ) book( 'skills' ); } return; }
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
			case 'KeyI': if ( ! e.repeat ) book( 'items' ); break;
			case 'KeyK': if ( ! e.repeat ) book( 'skills' ); break;
			case 'KeyR': if ( bv.active ) bv.turn(); break;
			case 'Digit4': if ( bv.active ) bv.select( PIECE_TYPES.findIndex( ( t ) => PIECES[ t ].key === '4' ) ); else equip( WEAPONS[ 3 ] ); break;
			case 'Digit5': case 'Digit6': case 'Digit7': case 'Digit8': case 'Digit9': case 'Digit0': if ( bv.active ) bv.select( PIECE_TYPES.findIndex( ( t ) => PIECES[ t ].key === e.code.slice( 5 ) ) ); break;
			case 'KeyG': if ( bv.active && ! e.repeat ) bv.nextMat(); break;
			case 'KeyZ': if ( ! e.repeat ) moves.roll(); break;
			case 'KeyQ': if ( ! e.repeat ) toggleLock(); break;
			case 'KeyE': if ( ! e.repeat && ! bv.active ) wheel.show(); break;
			case 'Digit1': case 'Digit2': case 'Digit3': if ( speech.person?.shop && e.code !== 'Digit3' ) speech.deal( + e.code.slice( 5 ) - 1 ); else if ( bv.active ) bv.select( PIECE_TYPES.findIndex( ( t ) => PIECES[ t ].key === e.code.slice( 5 ) ) ); else equip( WEAPONS[ + e.code.slice( 5 ) - 1 ] ); break;
			case 'KeyV': setView( ! thirdPerson ); break;
			case 'KeyF': if ( ! e.repeat ) { if ( bv.active ) restylePiece(); else if ( tk.id !== null ) skillKey(); else if ( promptText || speech.person || ! skillKey() ) action(); } break; // (a blade's skill, unless there's something to do here)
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
	window.addEventListener( 'wheel', ( e ) => {

		if ( document.pointerLockElement !== canvas || ! e.deltaY ) return;
		if ( bv.active ) bv.select( Math.sign( e.deltaY ), true );
		else if ( tk.id !== null ) tk.dist = THREE.MathUtils.clamp( tk.dist - Math.sign( e.deltaY ) * TK.step, TK.min, TK.max ); // (telekinesis: what's held, nearer or further)
		else if ( ! wheel.open ) skills.scroll( player.act.weapon, Math.sign( e.deltaY ) ); // (the skill picked: skills.js)

	}, { passive: true } );
	// the book (inventory.js): I its items, K its skills — the mouse freed for it while it's open
	const book = ( tab ) => inv.toggle( ! ( inv.open && inv.tab === tab ), tab );
	inv.onToggle = ( open ) => { if ( open ) { player.keys.clear(); moves.block( false ); if ( document.pointerLockElement ) document.exitPointerLock(); } else if ( ! menu.isOpen && ! touch ) lock(); };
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
			// (aiming magic: in closer, over her right shoulder)
			camAim += ( ( player.act.aim ? 1 : 0 ) - camAim ) * ( 1 - Math.exp( - 8 * frameDt ) );
			// (rolling fast in the orb: back and up a little, a wider view (speedFx) — its afterimages pass under the view of
			// her, not across it)
			camRush += ( ( orb.on ? speedFx.rush : 0 ) - camRush ) * ( 1 - Math.exp( - 6 * frameDt ) );
			const want = CAM_DIST - 1.5 * camClose - 1.3 * camIn - 1.5 * camAim + 1.6 * camRush;
			// (locked on: over her right shoulder, so she doesn't stand in front of the target)
			camShoulder += ( ( player.act.aim || player.act.tk ? 0.7 : lockOn.target ? 0.65 : 0 ) - camShoulder ) * ( 1 - Math.exp( - ( player.act.aim ? 8 : 5 ) * frameDt ) );
			const tx = player.x + Math.cos( player.yaw ) * camShoulder, tz = player.z - Math.sin( player.yaw ) * camShoulder;
			const ty = Math.min( player.y + CAM_HEIGHT - 0.45 * player.crouchK + camLift - 0.6 * camClose * ( hero?.eyeHeight ?? 1.5 ) / 1.5 - 0.25 * camIn + 0.9 * camRush, ceil - 0.35 );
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
		magic.shakeCamera( camera ); skillFx.shakeCamera( camera ); // (a nova, a skill nearby)
		speedFx.update( frameDt, player.x, player.y, player.z, orb.on ? 22 : 12 ); speedFx.shakeCamera( camera ); // (going fast: speedfx.js; wider in the orb)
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
		// (cascades staggered, csmStagger=0 to turn off: the nearest every time, the further ones each once in
		// csmFarEvery= (default 4) updates, spread out so at most one a frame: each shadow pass walks the whole scene,
		// ~2 ms of CPU, and the far ones' texels are big enough that a few frames' age doesn't show. A map left alone
		// keeps its own matrix, so it stays right where it was drawn. Tried 2026-12-21: the far cascades seeing only
		// the big things (a camera layer) — no faster than this, and with layers and a period over 2 the meshlet
		// pipeline slowed every frame 4×, cause not found)
		if ( shadowN % shadowEvery === 0 ) {

			placeSun( camera.position ); sun.shadow.needsUpdate = true;
			if ( csm ) {

				const nf = csm.lights.length - 1, P = Math.max( nf, csmFarEvery ), k = ( shadowN / shadowEvery ) % P;
				csm.lights.forEach( ( l, i ) => { if ( ! csmStagger || i === 0 || k === Math.floor( ( i - 1 ) * P / nf ) ) l.shadow.needsUpdate = true; } );

			}

		}
		shadowN ++;
		mark( 'frame: camera, sun' );
		world.updateTerrainShadow( renderer );
		mark( 'frame: terrain shadow' );
		world.update( camera.position );
		// (the ground's grid round the other players too, each second: whoever runs the world steps their physics and paths)
		if ( ( frameNo = ( frameNo + 1 ) % 60 ) === 0 ) for ( const [ , p ] of coop?.players ?? [] ) if ( p.pose && ! p.left ) world.prefetchAround( p.pose.x, p.pose.z );
		mark( 'frame: world.update (tiles, trees)' );

		if ( heroLight && hero ) heroLight.update( hero.object.getWorldPosition( tmp ).setY( hero.object.position.y + hero.eyeHeight * 0.55 ) );
		updateCardLod( camera, sceneRT.height, pipeline.isMeshletDrawingPipeline ? pipeline : null );
		renderer.setRenderTarget( sceneRT );
		renderer.setMRT( sceneMRT );
		mark( 'frame: hero light, card lod' );
		renderer.render( scene, camera );
		mark( 'frame: scene render (+ shadow passes)' );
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
	// prof=1: the frame's CPU by part (window.__prof: ms summed since the last reset; .n frames)
	// (and .slow: the parts of each frame over 25 ms, the last 200)
	const prof = q.get( 'prof' ) === '1' ? ( window.__prof = { n: 0, ms: {}, slow: [] } ) : null;
	let markT = 0, frameT = 0, parts = {};
	const mark = ( name ) => {

		if ( ! prof ) return;
		const t = performance.now();
		if ( name === null ) {

			if ( frameT && t - frameT > 25 ) { prof.slow.push( { ms: t - frameT, parts } ); if ( prof.slow.length > 200 ) prof.slow.shift(); }
			prof.n ++; frameT = t; parts = {};

		} else { prof.ms[ name ] = ( prof.ms[ name ] ?? 0 ) + t - markT; parts[ name ] = t - markT; }
		markT = t;

	};
	const gpuText = () => ( gpuTimed ? `   GPU ${ gpuMs.toFixed( 1 ) } ms` : '   GPU –' );
	let frameNo = 0;
	const loop = () => {

		if ( window.__pauseLoop ) { requestAnimationFrame( loop ); return; } // (tests drive frame() themselves)

		const now = performance.now(), dt = Math.min( 0.05, ( now - last ) / 1000 );
		last = now;
		mark( null );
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
		mark( 'player' );
		frameDt = dt;
		// facing her aim: blocking, punching, or locked on (unless running, flying or swimming: then the way she goes)
		const running = player.keys.has( 'ShiftLeft' ) || player.keys.has( 'ShiftRight' ) || !! player.stick?.run;
		const locked = !! lockT && ! ( running && ! player.act.block ) && ! player.fly && ! player.swim;
		// (shoved, and not steering: she keeps facing where she was and stumbles aside or back)
		const shoved = shoves.speed > 0.5 && ! [ 'KeyW', 'KeyA', 'KeyS', 'KeyD' ].some( ( c ) => player.keys.has( c ) ) && ! ( player.stick && Math.hypot( player.stick.x, player.stick.y ) > 0.12 );
		// (first person: always the way I look — her body under the camera, not turned toward where she steps)
		const aim = player.act.block || player.act.aim || !! player.act.tk || player.act.punch >= 0 || player.act.plunge >= 0 || locked || ( shoved && !! hero ) || ( ! thirdPerson && !! hero ) || !! player.climb || player.act.sit > 0;
		const faceYaw = player.climb ? Math.atan2( player.climb.ux, player.climb.uz ) : player.act.sit > 0 ? player.seat.yaw : locked ? Math.atan2( lockT.pos.x - player.x, lockT.pos.z - player.z ) : shoved && hero && ! player.act.block && player.act.punch < 0 ? hero.yaw : player.yaw + Math.PI;
		hero?.update( dt, player, { face: thirdPerson && ! aim ? null : faceYaw, aim, reach: tk.id !== null ? tk.end : null } );
		// (the blade, as it moves: the plane of its swing cuts the barrels: myBlow)
		if ( hero && player.act.weapon !== 'fists' ) { blade.prev.copy( blade.tip ); blade.ok = !! hero.bladeAt( blade.tip, blade.base ); }
		dummies?.update( dt );
		camp.update( dt, sim.clock.hour < 6 || sim.clock.hour > 19, camera );
		// the creatures as drawn (between the authority's snapshots, or as stepped here)
		mark( 'hero, dummies, camp' );
		npcView = sim.npcs.view( sim.drawTick( now ), sim.running );
		slimes.update( dt, npcView, camera );
		mark( 'slimes (drawn)' );
		people.update( dt, { T: day * 24 + hour, x: player.x, y: player.y, z: player.z, camera } );
		talkStep();
		mark( 'villagers' );
		// hit points and stamina; down long enough: back up at the spawn, whole
		const wasDown = vitals.down > 0;
		vitals.update( dt, { blocking: player.act.block, resting: player.act.sit === 2 } );
		aimCheck();
		skills.update( player.act.weapon, vitals.mp, ! bv.active && ! creator?.open && ! ( player.act.down > 0 ) );
		sleepFade( dt );
		updatePrompt();
		if ( wasDown && vitals.down <= 0 ) {

			vitals.revive();
			const bed = bedOf( home, ws.pieces );
			if ( home && ! bed ) { home = null; playerDirty = true; ui.toast( 'Your bed is gone: back at the spawn' ); }
			if ( bed ) [ player.x, player.y, player.z ] = besideBed( bed, { ground: groundAt, room: roomAt } );
			else { player.x = world.spawn.x + 1.4 * ( session?.member( session.me )?.order ?? 0 ); player.z = world.spawn.z; player.y = groundAt( player.x, player.z ); }
			player.vy = 0; player.peakY = null; player.act.down = 0; player.vault = null; player.slide = null;
			trip = { k: 1, there: true, ready: false, at: performance.now() }; groundReady( trip ); // (dark till the ground there is made)
			lockOn.release?.();

		}
		// the shared world: stepped here if I run it (else its snapshots came in); my pose out, the others' in
		const me = poseOf( player, hero, aim, pstats );
		if ( waypoint ) me.wp = waypoint; // (the others draw it on their maps)
		mark( 'vitals, skills, prompt' );
		if ( sim.running && sim.physics && ( townT += dt ) > 0.12 ) { townT = 0; townThings.step( [ player, ...[ ...coop?.players.values() ?? [] ].filter( ( p ) => p.pose && ! p.left ).map( ( p ) => p.pose ) ] ); }
		if ( coop ) coop.frame( dt, now, me ); else { sim.setPlayer( 'me', me.x, me.y, me.z, { sleep: !! player.act.sleep } ); sim.update( dt, now ); }
		mark( 'sim (physics, creatures)' );
		avatars.update( dt, coop?.players ?? new Map(), camera, innerWidth, innerHeight );
		// everyone's fists move everyone else's hair, clothes and chest (character.js setHits): on my screen, as I see them
		{

			const chars = [ hero, ...[ ...avatars.avatars.values() ].map( ( a ) => a.hero ) ].filter( Boolean );
			const fists = chars.map( ( h ) => [ ...h.fists() ].map( ( v ) => v.clone() ) );
			chars.forEach( ( h, i ) => h.setHits( fists.filter( ( f, j ) => j !== i ).flat() ) );

		}
		mark( 'avatars, hits' );
		bodiesView.update( now );
		// buildings, trees and rocks as the shared state has them; the ghost where I look; taking a piece down (X held)
		harvest.sync();
		piecesChanged( bv.sync() );
		{ const n = lampNight(); bv.setGlow( n ); lamps.update( dt, { layout, x: player.x, y: player.y, z: player.z, night: n } ); }
		arrive();
		takeRefunds();
		harvest.update( dt );
		warmCutting();
		if ( bv.active && ( player.fly || player.swim || player.act.down > 0 ) ) bv.toggle( false ); // (climbing: still building — up a wall to put a floor or a roof on)
		bv.update( dt, { camera, player, heightAt: world.heightAt } );
		{ const id = bv.dismantle( dt, player.keys.has( 'KeyX' ) ); if ( id !== null ) act( { type: 'unbuild', id } ); }
		mark( 'harvest, building' );
		saveTick( dt );
		debris.update( dt );
		slamFx.update( dt );
		blinkStep(); tkStep( dt ); boltQueue(); orbDraw();
		magic.update( dt, camera ); skillFx.update( dt, camera );
		fireflies.update( dt, firefliesAt( hour ) * ( 1 - THREE.MathUtils.smoothstep( shown.rain, 0.03, 0.2 ) ), camera ); // (none in the rain)
		chilly += ( snowsAt( camera.position.x, camera.position.z ) - chilly ) * Math.min( 1, dt * 0.8 );
		rain.update( dt, Math.max( shown.rain, 0.3 * chilly * THREE.MathUtils.smoothstep( shown.clouds, 0.45, 0.8 ) ), camera, [ 0, 0 ], 0.3 + 0.7 * uSkyDay.value * ( 1 - 0.4 * uDark.value ) + 2 * uFlash.value, chilly );
		meteors.update( uNight.value > 0.7 );
		voice?.update( camera );
		if ( n % 6 === 0 ) updateVoiceHud();
		if ( n % 10 === 0 ) skybar.update( { moonAge: moonAge(), phase: phaseName( moonAge() ), weather: env.weather === 'rain' && chilly > 0.5 ? 'snow' : env.weather, night: env.isNight, foggy: env.foggy, time: fmtHour( hour ) } );
		mark( 'effects, rain, voice' );
		if ( n % 2 === 0 ) minimap.draw( { x: player.x, z: player.z, heading: - player.yaw, markers: mapMarkers(), waypoint: waypoint && Math.hypot( waypoint[ 0 ] - player.x, waypoint[ 1 ] - player.z ) } );
		world.time.value += dt;
		// the clock is the shared one; the weather follows it (the same sky for everyone: ~310 s of weather a game hour)
		hour = sim.clock.hour; day = sim.clock.day; speed = speedOf( sim.clock.rate );
		fogIndex = sim.clock.fog ?? 0; // (null: the mornings' own fog, updateWeather)
		updateWeather( dt );
		updateEnvironment();

		applySun( dt ); // every frame: the hills hide the sun or moon as the player moves
		mark( 'hud, weather, sun' );

		const c0 = performance.now();
		frame();
		cpuMs = cpuMs * 0.9 + ( performance.now() - c0 ) * 0.1;
		mark( 'frame: grade, godrays' );
		readGpu();
		n ++; fpsN ++;
		if ( now - fpsT > 500 ) { fps = fpsN * 1000 / ( now - fpsT ); fpsT = now; fpsN = 0; }
		if ( n % 15 === 0 ) {

			// the readout (top left, Settings → Performance → Show): fps and CPU / GPU time, or everything; just under the
			// health, stamina and mana bars while they're shown (they'd cover it)
			const info = pipeline.isMeshletDrawingPipeline ? pipeline.info : null;
			if ( showStats ) { const vb = document.getElementById( 'vitals' ); const r = vb && ! vb.hidden ? vb.getBoundingClientRect() : null; hud.style.top = r && r.height ? `${ Math.ceil( r.bottom + 8 ) }px` : ''; }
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
	setTimeout( () => { bv.rest(); bv.makeThumbs( device ); }, 4000 ); // (the build menu's pictures: a few seconds in, one a frame)

	frame();
	window.__game = { get home() { return home; }, been, travelTo, townThings, villages, people, speech, villageMs, lamps, speedFx, orbTrail, orb, orbIn, orbOut, tk, tkGrab, get TK() { return TK; }, setPvp, get pvp() { return pvpOn(); }, ws, layout, bv, inv, progress, skills, skillFx, magic, startSkill, harvest, saves, saveNow, pf, toggleBuild, act, hitNode, get vitals() { return vitals; }, get slimes() { return slimes; }, get npcView() { return npcView; }, lockOn, groundAt, moves, equip, wheel, get debris() { return debris; }, get slamFx() { return slamFx; }, fireflies, meteors, get mover() { return mover; }, get dummies() { return dummies; }, get voice() { return voice; }, speech, camera, minimap, fullMap, mapMs, mapMarkers, get waypoint() { return waypoint; }, get creator() { return creator; }, openCreator: () => toggleCreator( true ), menu, openMenu, command, get cheats() { return cheatsOn(); }, setCheats, chat, sim, get session() { return session; }, get coop() { return coop; }, avatars, bodiesView, ui, openToFriends, player, get hero() { return hero; } };
	window.__forest = { csm, get gpu() { return { render: gpuRender, compute: gpuCompute }; }, setCharacter, get hero() { return hero; }, renderer, world, player, camera, godrays, pipeline, frame, sceneRT, gradedRT, get hour() { return hour; }, set hour( h ) { timeAct( { hour: h } ); sim.clock.hour = hour = h; applySun(); }, get sunVis() { return sunVis; }, get moonDir() { return uMoonDir.value; }, get day() { return day; }, set day( d ) { timeAct( { dayStep: d - day } ); sim.clock.day = day = d; applySun(); }, get moonAge() { return moonAge(); }, get moonVis() { return moonVis; }, get keyBody() { return keyBody; }, linearTexture: () => renderer.backend.get( godrays.active ? godrays.output : gradedRT.texture ).texture };
	window.renderer = renderer; // tools/page-eval.mjs waits for it
	requestAnimationFrame( loop );

}


