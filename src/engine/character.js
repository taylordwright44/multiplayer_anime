// The player's character: a VRM avatar (models/player.vrm, MToon toon materials through three-vrm's WebGPU
// MToonNodeMaterial), animated on its normalized humanoid bones by animation clips (moves.js; public/anims/<set>.json,
// made from Mixamo downloads by tools/anims/build.sh): idle; walk, run and sprint by speed, stepping aside or back
// while fighting (strafes, a backward run), the feet kept on the ground; jumps (standing and running) stretched over
// the time in the air, a fall loop, a hard landing after a long fall; a crouch and a crouched walk; a dodge roll;
// punches and a guard to block (one jab, mirrored for the other fist); swimming and treading water; flying. Without a
// clip set (or a clip) the old procedural moves stand in. Hair and skirt by the model's spring bones; she blinks now
// and then.
//
// Normalized VRM 1.0 bones rest at identity, axes aligned with the model, which faces +Z (+X is her left). Signs below:
// a thigh or upper arm swings forward with a negative x rotation; a knee bends with a positive one; the spine leans
// forward with a positive one; the upper arms come down from the T-pose with −z (left) / +z (right).
// A VRM 0.x model faces −Z, its normalized bones too: three-vrm turns its scene half a turn (rotateVRM0), and
// its bone rotations about x and z flip sign (as three-vrm's Mixamo retargeting example does) — so any VRM, 0.x or
// 1.0, takes the same poses.

import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { DECODERS } from './paths.js';
import { enhanceShading } from './toonshade.js';
import { HERO_LAYER, HERO_SHADOW_LAYER } from './herolight.js';
import { uniform, positionWorld, mrt, vec4, normalView } from 'three/tsl';
import { VRMLoaderPlugin, MToonMaterialLoaderPlugin, VRMUtils, VRMSpringBoneJoint, VRMSpringBoneCollider, VRMSpringBoneColliderShapeSphere } from '@pixiv/three-vrm';
import { MToonNodeMaterial } from '@pixiv/three-vrm/nodes';
import { loadMoves, newPose, sample, blend, blendSplit, mirrored, upperBody, over } from './moves.js';
import { makeWeapon, weaponMaterials, WEAPONS } from './weapons.js';

// Physics: the model's spring bones (VRMC_springBone: chains of bones in the hair and clothes, each tip a verlet
// particle pulled back to its rest direction (stiffness), slowed by drag, pulled down by gravity, pushed out of
// the body's collider spheres and capsules), retuned:
// - simulated relative to a frame that follows her across the ground (the joints' `center`): walking no longer
//   drags everything back as if into a headwind (the drag acts on world velocity); her turning, steps, jumps and
//   landings still swing it all
// - gravity on the hair (the model's is ~0: it streamed out level) and the shirt
// - her chest bones (J_Sec_*_Bust1/2, in the model but without springs) get springs: a damped bounce
// - the other characters' fists (setHits: game.js gives them each frame) are colliders for all of it: a punch through
//   her hair, clothes or chest pushes them aside, and they swing back
export const PHYSICS = {
	hair: { gravityPower: 0.45, dragForce: 0.32 },
	clothes: { gravityPower: 0.2 },
	chest: { stiffness: 3.2, dragForce: 0.45, gravityPower: 0.04 }
};

// the game's gravity (game.js: vy −= 16 a second): how long a jump stays up, for the jump clip's timing
const GRAVITY = 16;
// in the air longer than this (s): she lands hard (the hard landing clip, where the set has one)
export const HARD_FALL = 1.5;
// sitting on the ground (act.sit, game.js): the stand-up clip's part with the motion in it (s), played backwards to
// sit down (down × its speed) and forwards to stand (up ×); the sitting idle between
export const SIT = { from: 0.6, to: 4.25, down: 1.6, up: 1.4 };

const damp = ( a, b, rate, dt ) => a + ( b - a ) * ( 1 - Math.exp( - rate * dt ) );
const angleDamp = ( a, b, rate, dt ) => { const d = Math.atan2( Math.sin( b - a ), Math.cos( b - a ) ); return a + d * ( 1 - Math.exp( - rate * dt ) ); };

// KTX2 textures (KHR_texture_basisu: the shipped character's, models/README.md) are transcoded to the GPU's
// compressed format; one transcoder for every character loaded
let ktx2 = null;

async function loadVRM( url, renderer ) {

	const loader = new GLTFLoader();
	if ( renderer ) loader.setKTX2Loader( ktx2 ??= new KTX2Loader().setTranscoderPath( DECODERS + 'basis/' ).detectSupport( renderer ) );
	loader.register( ( parser ) => new VRMLoaderPlugin( parser, { mtoonMaterialPlugin: new MToonMaterialLoaderPlugin( parser, { materialType: MToonNodeMaterial } ) } ) );
	const gltf = await loader.loadAsync( url );
	const vrm = gltf.userData.vrm;
	VRMUtils.removeUnnecessaryVertices( gltf.scene );
	VRMUtils.combineSkeletons( gltf.scene );
	VRMUtils.rotateVRM0( vrm ); // (a VRM 0.x faces −Z: turned to +Z like a 1.0)
	return vrm;

}

// VRoid's hair mesh (material Hair_NN_HAIR; not HairBack, the scalp cap on the body)
const HAIR = /(^|_)Hair_\d+_HAIR/;

/**
 * Another VRoid model's hair onto this one (a hair part: `donor`, a VRM URL). VRoid characters share bone names, so
 * the hair is bound to this model's bones by name; its own bones (J_Sec_Hair…) are added under this head. The bones'
 * own axes may differ between the files (a model that went through Blender has them turned), so everything is placed
 * by world rest transforms: the hair stands as it stood on the donor, moved by the difference of the heads' positions
 * (both stand upright in the rest pose). Its springs come along, with the colliders they hit (on the same-named
 * bones here). The model's own hair meshes are removed (the scalp cap stays).
 */
async function graftHair( vrm, donorUrl, renderer ) {

	const donor = await loadVRM( donorUrl, renderer );
	if ( ( donor.meta?.metaVersion === '0' ) !== ( vrm.meta?.metaVersion === '0' ) ) { console.warn( 'hair: VRM 0.x and 1.0 mixed, skipped' ); return; }
	const isHair = ( o ) => o.isSkinnedMesh && HAIR.test( [].concat( o.material )[ 0 ].name );
	const hairs = [], own = [];
	donor.scene.traverse( ( o ) => { if ( isHair( o ) ) hairs.push( o ); } );
	vrm.scene.traverse( ( o ) => { if ( isHair( o ) ) own.push( o ); } );
	for ( const o of own ) o.removeFromParent();
	donor.scene.updateMatrixWorld( true );
	vrm.scene.updateMatrixWorld( true );

	// donor world → this model's world: the heads' offset
	const head = ( r ) => r.scene.getObjectByName( 'J_Bip_C_Head' ) ?? r.humanoid.getRawBoneNode( 'head' );
	const hd = head( donor ), hv = head( vrm );
	if ( ! hd || ! hv ) { console.warn( 'hair: no head bone' ); return; }
	const T = new THREE.Matrix4().makeTranslation( hv.getWorldPosition( new THREE.Vector3() ).sub( hd.getWorldPosition( new THREE.Vector3() ) ) );
	// a donor object's world rest transform here
	const restHere = ( o ) => T.clone().multiply( o.matrixWorld );
	// o (an Object3D) placed under `parent` at world transform W
	const placeAt = ( o, parent, W ) => {

		parent.add( o );
		new THREE.Matrix4().copy( parent.matrixWorld ).invert().multiply( W ).decompose( o.position, o.quaternion, o.scale );
		o.updateMatrixWorld( true );

	};

	const map = new Map(); // donor bone → this model's
	const mapBone = ( b ) => {

		if ( ! b || b === donor.scene ) return vrm.scene;
		if ( map.has( b ) ) return map.get( b );
		let m = vrm.scene.getObjectByName( b.name );
		if ( ! m ) {

			m = new THREE.Bone();
			m.name = b.name;
			placeAt( m, mapBone( b.parent ), restHere( b ) );

		}

		map.set( b, m );
		return m;

	};

	for ( const h of hairs ) {

		// only the bones the hair is weighted to (and their parents): not the donor's clothes'
		const idx = h.geometry.attributes.skinIndex, w = h.geometry.attributes.skinWeight, used = new Set();
		for ( let i = 0; i < idx.count; i ++ ) for ( let k = 0; k < 4; k ++ ) if ( w.getComponent( i, k ) > 0 ) used.add( idx.getComponent( i, k ) );
		const bones = [], inverses = [];
		h.skeleton.bones.forEach( ( b, i ) => {

			if ( ! used.has( i ) ) { bones.push( new THREE.Bone() ); inverses.push( new THREE.Matrix4() ); return; }
			const m = mapBone( b );
			bones.push( m );
			// at rest: m's world × this = T × (the donor's rest skinning for this bone)
			inverses.push( new THREE.Matrix4().copy( m.matrixWorld ).invert().multiply( restHere( b ) ).multiply( h.skeleton.boneInverses[ i ] ) );

		} );
		h.removeFromParent();
		vrm.scene.add( h );
		h.bind( new THREE.Skeleton( bones, inverses ), h.bindMatrix.clone() );

	}

	// the springs whose bones came along; their colliders onto the same-named bones here
	const sbm = vrm.springBoneManager, dsbm = donor.springBoneManager;
	if ( ! sbm || ! dsbm ) return;
	const groups = new Map();
	const mapGroup = ( g ) => {

		if ( ! groups.has( g ) ) groups.set( g, { name: g.name, colliders: g.colliders.map( ( c ) => {

			const W = restHere( c );
			placeAt( c, mapBone( c.parent ), W ); // (the collider itself: an Object3D with its shape)
			return c;

		} ) } );
		return groups.get( g );

	};
	for ( const j of dsbm.joints ) {

		if ( ! map.has( j.bone ) || ! /hair/i.test( j.bone.name ) ) continue;
		sbm.addJoint( new VRMSpringBoneJoint( map.get( j.bone ), j.child ? mapBone( j.child ) : null, { ...j.settings }, j.colliderGroups.map( mapGroup ) ) );

	}

}

export async function loadCharacter( url, renderer, { light = null, lightsNode = null, toon = true, hair = null, chest = true, moves = null } = {} ) {

	const [ vrm, set ] = await Promise.all( [ loadVRM( url, renderer ), moves ? loadMoves( moves ).catch( ( e ) => { console.warn( e ); return null; } ) : null ] );
	if ( hair ) await graftHair( vrm, hair, renderer );
	// no shadow of herself on herself: the shadow map's texels (~3.4 cm) are coarse next to her arms, hair and body, so
	// they'd shade her in blotches. Her materials look the shadow up half a metre toward the light (`light`, the sun
	// or the moon): along the light's direction, so the same texel, only the depth compared — what's nearer than
	// that (herself) no longer shadows her; trees, bridges, cliffs still do. She still casts her shadow on the world
	const toLight = uniform( new THREE.Vector3( 0, 1, 0 ) ), SELF = 0.5;
	const shadowAt = positionWorld.add( toLight.mul( SELF ) );
	// With `lightsNode` (herolight.js: her own key light, whose shadow map holds only the world) none of that is
	// needed: she's lit by it alone and kept on her own layer, out of its shadow map
	vrm.scene.traverse( ( o ) => {

		if ( lightsNode ) o.layers.set( HERO_LAYER );
		if ( ! o.isMesh ) return;
		o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
		for ( const m of [].concat( o.material ) ) {

			if ( lightsNode ) m.lightsNode = lightsNode; else m.receivedShadowPositionNode = shadowAt;

		}

	} );

	// the face's clean shadow edge, and the occlusion bias on the shadow line (toonshade.js): in the rest pose
	// VRoid 2.x exports the face skin with its shading shift far up (0.71: the face all but never in shadow, so it
	// reads flat and pale next to the body); the first character's had the body's (−0.05). The body's it is
	const mats = [];
	vrm.scene.traverse( ( o ) => { if ( o.isMesh ) mats.push( ...[].concat( o.material ) ); } );
	const bodySkin = mats.find( ( m ) => /Body_00_SKIN/.test( m.name ) && 'shadingShiftFactor' in m );
	if ( bodySkin ) for ( const m of mats ) if ( /Face_00_SKIN/.test( m.name ) && m.shadingShiftFactor > bodySkin.shadingShiftFactor ) m.shadingShiftFactor = bodySkin.shadingShiftFactor;
	// one toon look over every part (VRoid 2.x varies it: hair 0.8, body 0.95, face 0.91; and adds a matcap sheen
	// and a faint rim on the skin, a glossy 3D look against flat cel shading): a hard, even shadow edge, no sheen.
	// The skin's normal map goes too: its fine bumps, cut by a hard shadow edge, broke the light into cloudy islands
	// over the chest and arms (cel skin is smooth: the shapes come from the normals, toonshade.js)
	if ( toon ) for ( const m of mats ) {

		if ( ! ( 'shadingToonyFactor' in m ) ) continue;
		if ( /SKIN/.test( m.name ) ) m.normalMap = null;
		m.shadingToonyFactor = 0.95;
		m.matcapFactor?.setRGB( 0, 0, 0 );
		m.parametricRimColorFactor?.setRGB( 0, 0, 0 );

	}
	if ( toon ) enhanceShading( vrm );
	// the face's decals (eyes, lashes, eye lines, brows: see-through cards just over the skin). The normal target
	// isn't blended, so a card wrote its own normal over its whole rectangle, the empty part too: the outline pass's
	// crease test drew the card edges as lines round and under the eyes, and (with normal.w = 1 alone) the AO read
	// the cards as a dent round the eyes. So the empty part is cut (alphaTest) and the painted part kept out of the
	// outlines (main.js: normal.w = 1)
	vrm.scene.traverse( ( o ) => {

		if ( ! o.isMesh ) return;
		for ( const m of [].concat( o.material ) ) {

			if ( ! m.isNodeMaterial || ! m.transparent || ! /Eye|FaceBrow/.test( m.name ) || / \(Outline\)/.test( m.name ) ) continue;
			m.alphaTest = Math.max( m.alphaTest, 0.1 );
			m.mrtNode = mrt( { normal: vec4( normalView, 1 ) } );
			m.needsUpdate = true;

		}

	} );

	// physics (above): tune the model's springs, add the chest's, all in a frame that follows her over the ground
	const physicsFrame = new THREE.Object3D();
	const sbm = vrm.springBoneManager;
	const hitGroup = { name: 'hits', colliders: [] }; // (others' fists: setHits)
	const FIST_R = 0.08;
	if ( sbm ) {

		for ( const j of sbm.joints ) {

			const n = j.bone.name;
			if ( /hair/i.test( n ) ) { j.settings.gravityPower = Math.max( j.settings.gravityPower, PHYSICS.hair.gravityPower ); j.settings.dragForce = PHYSICS.hair.dragForce; }
			else if ( /tops|bottoms|skirt|coat|cloth/i.test( n ) ) j.settings.gravityPower = Math.max( j.settings.gravityPower, PHYSICS.clothes.gravityPower );

		}
		const has = ( b ) => [ ...sbm.joints ].some( ( j ) => j.bone === b );
		for ( const side of chest ? [ 'L', 'R' ] : [] ) { // (chest: false — no bounce, e.g. the boy, whose model has the bones too)

			const b1 = vrm.scene.getObjectByName( `J_Sec_${ side }_Bust1` ), b2 = vrm.scene.getObjectByName( `J_Sec_${ side }_Bust2` );
			if ( ! b1 || ! b2 || has( b1 ) ) continue;
			// (hitRadius: what reaches the chest's tips, which sit inside it — a fist at the skin moves them)
			sbm.addJoint( new VRMSpringBoneJoint( b1, b2, { ...PHYSICS.chest, hitRadius: 0.05 } ) );
			sbm.addJoint( new VRMSpringBoneJoint( b2, null, { ...PHYSICS.chest, hitRadius: 0.05 } ) );

		}
		for ( const j of sbm.joints ) { j.center = physicsFrame; j.colliderGroups = [ ...j.colliderGroups, hitGroup ]; }
		sbm.setInitState(); // (the rest pose: as loaded, before any posing)

	}

	const bone = ( name ) => vrm.humanoid.getNormalizedBoneNode( name );
	const B = {};
	for ( const n of [ 'hips', 'spine', 'chest', 'upperChest', 'neck', 'head', 'leftUpperArm', 'rightUpperArm', 'leftLowerArm', 'rightLowerArm', 'leftHand', 'rightHand', 'leftUpperLeg', 'rightUpperLeg', 'leftLowerLeg', 'rightLowerLeg', 'leftFoot', 'rightFoot' ] ) B[ n ] = bone( n );
	const hipsY = B.hips.position.y;
	// the fingers (where the model has them): curled into fists to fight
	const fingers = [];
	for ( const side of [ 'left', 'right' ] ) for ( const f of [ 'Index', 'Middle', 'Ring', 'Little' ] ) for ( const j of [ 'Proximal', 'Intermediate', 'Distal' ] ) {

		const b = bone( side + f + j );
		if ( b ) fingers.push( [ b, side === 'left' ? - 1 : 1 ] );

	}
	const thumbs = [];
	for ( const side of [ 'left', 'right' ] ) for ( const j of [ 'Proximal', 'Distal' ] ) { const b = bone( side + 'Thumb' + j ); if ( b ) thumbs.push( [ b, side === 'left' ? - 1 : 1 ] ); }

	// the pose state, eased between frames
	const s = { phase: 0, gait: 0, run: 0, air: 0, fly: 0, yaw: 0, breath: 0, blinkT: 2, blink: 0, lastX: null, lastZ: null,
		swim: 0, stroke: 0, swimMove: 0, flyMove: 0, crouch: 0, fight: 0, block: 0,
		spd: 0, u: 0, idleT: 0, airT: null, airDur: 1, fallT: 0, fallW: 0, landT: null, landClip: null, airTotal: 0, swimT: 0, wasGround: true, vy: 0,
		jumpClip: null, uc: 0, flyT: 0, lx: 0, lz: 1, xf: 0, lastPunch: - 1, lastRoll: 0, rec: null, fist: 0, lastK: null,
		armed: null, drawT: 9, fightKey: '', climbW: 0, cuT: 0, cdT: 0, cDown: 0, downW: 0 };

	// the clips (moves.js; `moves`: a clip set's URL): idle, walk, run (and sprint) by speed, the feet on the ground;
	// a jump and a fall in the air, the jump's landing after. Without them (or flying) the procedural moves below
	const clipBones = set ? set.bones.map( ( n ) => bone( n ) ?? null ) : null;
	const pose = set && newPose( set ), tmp = set && newPose( set ), part = set && newPose( set ), proc = set && newPose( set ), side = set && newPose( set );
	const side2 = set && newPose( set ), back2 = set && newPose( set );
	// the pose last put on the bones, and one held to fade out of (a move starting: the punch, the roll)
	const last = set && newPose( set ), from = set && newPose( set ), meas = set && newPose( set );
	const XFADE = 0.12; // (s)
	const crossfade = () => { from.q.set( last.q ); from.h.set( last.h ); s.xf = 1; };
	// the clips in use: the body's own, or with a weapon in hand its set's over them (its idle, walk, run, strafes,
	// attacks, block…; the body's for the rest: jumps, swimming…)
	const baseC = set?.clips ?? {};
	let C = baseC, gaits = [];
	const gaitsOf = new Map();
	const useClips = ( clips ) => {

		C = clips;
		// (by speed: their clips' own speeds rise in that order. A weapon's: its own walk and run only — the body's
		// sprint pumps the arms across her, the blade through her: game.js keeps her to a run holding one)
		if ( ! gaitsOf.has( clips ) ) gaitsOf.set( clips, ( clips === baseC ? [ clips.walk, clips.run, clips.sprint ] : [ clips.walk, clips.run ] ).filter( Boolean ) );
		gaits = gaitsOf.get( clips );

	};
	useClips( baseC );
	// a weapon's clips (public/anims/<weapon>.json, by the body's set), fetched the first time it's held
	const weaponSets = new Map(); // name → clips (merged over the body's), or null while loading
	const weaponClips = ( w ) => {

		if ( ! set || ! moves || ! w || w === 'fists' ) return null;
		if ( ! weaponSets.has( w ) ) {

			weaponSets.set( w, null );
			loadMoves( moves.replace( /[^/]+\.json$/, w + '.json' ) ).then( ( ws ) => weaponSets.set( w, over( ws, set ) ), ( e ) => console.warn( e ) );

		}
		return weaponSets.get( w );

	};
	for ( const w of WEAPONS ) weaponClips( w ); // (fetched now, while she loads: not the first time she takes one up)
	// an attack's timing: the clip from a little before its swing to a little after, quicker than made
	const ATTACK_RATE = 1.25;
	const attackClip = ( W, combo ) => W[ 'slash' + ( ( ( combo % 3 ) + 3 ) % 3 + 1 ) ] ?? W.slash1;
	const attackSpan = ( K ) => { const t0 = Math.max( 0, K.start - 0.3 ); return { t0, T: ( Math.min( K.duration, K.end + 0.35 ) - t0 ) / ATTACK_RATE, strike: ( K.strike - t0 ) / ATTACK_RATE }; };
	// (s: the slam held, then rising out of it. Its moment: a little after the clip's fastest — there the blade's
	// still across her; at SLAM_AT on, it points straight ahead, ready to be driven down: slamPose)
	const SLAM_HOLD = 0.35, SLAM_RISE = 0.5, SLAM_AT = 0.07;
	/** the jumping slash with `weapon` (its set's slashJump clip): { start, top, strike, duration } (clip s), or null */
	const plungeTiming = ( weapon ) => {

		const J = weaponClips( weapon )?.slashJump;
		return J ? { start: Math.max( 0, J.top - 0.4 ), top: J.top, strike: J.strike + SLAM_AT, hold: SLAM_HOLD, duration: J.strike + SLAM_AT + SLAM_HOLD + SLAM_RISE } : null;

	};
	/** an attack with `weapon` (the combo'th): how long it lasts and when its blow lands (s) */
	const attackTiming = ( weapon, combo = 0 ) => {

		const W = weaponClips( weapon );
		if ( ! W?.slash1 ) return { T: 0.7, strike: 0.3 };
		const sp = attackSpan( attackClip( W, combo ) );
		return { T: sp.T, strike: sp.strike };

	};
	const restHips = B.hips.position.clone();
	const upper = set && upperBody( set );
	const iHips = set ? set.bones.indexOf( 'hips' ) : - 1, iSpine = set ? set.bones.indexOf( 'spine' ) : - 1;
	// a turn R (in her own frame: x her left, y up, z ahead) at a bone's joint, onto a pose: the bone's rotation
	// becomes (parents' rotation)⁻¹ × R × (parents' rotation) × its own — what's below it turns with it, rigidly
	const chainTo = { spine: [ 'hips' ], leftUpperArm: [ 'hips', 'spine', 'chest', 'upperChest', 'leftShoulder' ], rightUpperArm: [ 'hips', 'spine', 'chest', 'upperChest', 'rightShoulder' ] };
	const qw = new THREE.Quaternion(), qj = new THREE.Quaternion(), qr = new THREE.Quaternion();
	const turnAt = ( P, name, R ) => {

		const i = set.bones.indexOf( name );
		if ( i < 0 ) return;
		qw.identity();
		for ( const n of chainTo[ name ] ) { const j = set.bones.indexOf( n ); if ( j >= 0 ) qw.multiply( qj.fromArray( P.q, j * 4 ) ); }
		qr.copy( qw ).invert().multiply( R ).multiply( qw );
		qj.fromArray( P.q, i * 4 ).premultiply( qr ).normalize().toArray( P.q, i * 4 );

	};
	const X_AXIS = new THREE.Vector3( 1, 0, 0 ), qs = new THREE.Quaternion();
	/** the greatsword's slam, onto a pose, by k (0–1): bowed forward from the spine (bend), turned (yaw), both arms
	 * swung down about the shoulders' line (arm) — the blade driven down into the ground ahead (radians) */
	// (measured: the tip in the ground ~1.2 m ahead of her, in line with her; her left hand still on the grip)
	// climbing: the wall clips' hips raised by this (hips heights) — the clips start with the feet on the ground below
const CLIMB_HIPS = 0;
const SLAM = { bend: 0.6, yaw: - 0.3, arm: 0.45, drop: 0.12 };
	const slamPose = ( P, k ) => {

		if ( k <= 1e-3 ) return;
		const o = SLAM;
		turnAt( P, 'spine', qs.setFromAxisAngle( Y_AXIS, o.yaw * k ) );
		turnAt( P, 'spine', qs.setFromAxisAngle( X_AXIS, o.bend * k ) );
		turnAt( P, 'leftUpperArm', qs.setFromAxisAngle( X_AXIS, o.arm * k ) );
		turnAt( P, 'rightUpperArm', qs.setFromAxisAngle( X_AXIS, o.arm * k ) );
		P.h[ 1 ] -= o.drop * k; // (and down into the legs)

	};
	const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), qc = new THREE.Quaternion(), Y_AXIS = new THREE.Vector3( 0, 1, 0 ), qd = new THREE.Quaternion();
	const v0 = vrm.meta?.metaVersion === '0', flip = v0 ? - 1 : 1, yaw0 = v0 ? Math.PI : 0;
	const R = ( b, x = 0, y = 0, z = 0 ) => { if ( b ) b.rotation.set( x * flip, y, z * flip ); };
	// toward a pose by w (0: as posed so far, 1: the pose): the moves are layered over the walk, run and the rest
	const P = ( b, w, x = 0, y = 0, z = 0 ) => {

		if ( ! b || w <= 1e-3 ) return;
		b.rotation.x += ( x * flip - b.rotation.x ) * w; b.rotation.y += ( y - b.rotation.y ) * w; b.rotation.z += ( z * flip - b.rotation.z ) * w;

	};
	const sstep = ( a, b, x ) => THREE.MathUtils.smoothstep( x, a, b );
	let thighL = 0.42, shinL = 0.42; // (measured from the model below)
	let height = 1; // (the whole model's scale: appearance.js)
	const pivot = new THREE.Vector3();

	// a punch's pose at time t (K: the clip, or the clip mirrored for the other fist: the whole body, so it stays
	// one body — the feet shift to the other stance, faded over like any change of move)
	const punchPose = ( out, K, mirror, t ) => sample( out, K, t, false );
	// on THIS model (bodies and arms differ from the clip's; measured once each, posing the model), as yaws (0: straight
	// ahead): where a punch's fist points at its strike (upper arm → hand), and where the chest faces in the guard
	// (square to the shoulders' line)
	const aims = new Map();
	const fistYaw = ( K, mirror ) => measure( K, mirror, 'fist' );
	const guardYaw = ( K, mirror ) => measure( K, mirror, 'guard' );
	const measure = ( K, mirror, what ) => {

		const key = what + ( mirror ? 'm' : 'o' );
		if ( aims.has( key ) ) return aims.get( key );
		applyPose( punchPose( meas, K, mirror, what === 'fist' ? K.strike : 0 ) );
		const rot = vrm.scene.rotation.clone(), pos = vrm.scene.position.clone(), sc = vrm.scene.scale.clone();
		vrm.scene.rotation.set( 0, yaw0, 0 ); vrm.scene.position.set( 0, 0, 0 ); vrm.scene.scale.setScalar( 1 );
		vrm.humanoid.update(); vrm.scene.updateMatrixWorld( true );
		const hand = K.hand, raw = ( n ) => vrm.humanoid.getRawBoneNode( n ).getWorldPosition( new THREE.Vector3() );
		let y;
		if ( what === 'fist' ) { const d = raw( hand + 'Hand' ).sub( raw( hand + 'UpperArm' ) ); y = Math.atan2( d.x, d.z ); }
		else { const d = raw( 'rightShoulder' ).sub( raw( 'leftShoulder' ) ); y = Math.atan2( d.z, - d.x ); }
		vrm.scene.rotation.copy( rot ); vrm.scene.position.copy( pos ); vrm.scene.scale.copy( sc );
		aims.set( key, y );
		return y;

	};
	// a pose onto the bones (a VRM 0.x: x and z flipped)
	const applyPose = ( P ) => {

		for ( let b = 0; b < clipBones.length; b ++ ) {

			const n = clipBones[ b ];
			if ( n ) n.quaternion.set( P.q[ b * 4 ] * flip, P.q[ b * 4 + 1 ], P.q[ b * 4 + 2 ] * flip, P.q[ b * 4 + 3 ] );

		}
		B.hips.position.set( restHips.x + P.h[ 0 ] * hipsY * flip, P.h[ 1 ] * hipsY, restHips.z + P.h[ 2 ] * hipsY * flip );

	};

	// the clips' pose for this frame, onto the bones (over the procedural one while flying, by s.fly)
	const poseFromClips = ( dt, p, ground, swim, speed, dist ) => {

		const H = hipsY * height; // (her hips' height in the world: strides scale with it)
		s.spd = damp( s.spd, ground ? speed : 0, 8, dt );

		// on the ground: walk / run / sprint by speed. Each gait's own speed: its stride over its loop; between two,
		// blended by where the speed falls. One phase u for all (lined up on the left foot's step), moved on by the
		// distance travelled over the blended stride: the feet stay put — unless that'd step over 1.6 × a gait's own
		// pace, then the stride stretches (faster than the clips were made for: the feet slide a little)
		// …and which way, relative to where she faces (facing her aim while fighting, she can step aside or back): the
		// sideways part by the strafe clips, backwards by the backward run, mixed by direction (sin² sideways)
		let loco = null;
		if ( gaits.length ) {

			const v = gaits.map( ( c ) => c.stride * H / c.duration );
			let i = 0;
			while ( i < gaits.length - 1 && s.spd > v[ i + 1 ] ) i ++;
			const j = Math.min( i + 1, gaits.length - 1 );
			const w = i === j ? 0 : THREE.MathUtils.clamp( ( s.spd - v[ i ] ) / ( v[ j ] - v[ i ] ), 0, 1 );
			const A = gaits[ i ], Bc = gaits[ j ];
			// (backwards and sideways: a walking and a running clip where the set has both — a weapon's does — by speed)
			const pair = ( a, b ) => {

				if ( ! a ) return null;
				if ( ! b ) return { a, b: a, w: 0, stride: a.stride * H, pace: 1 / a.duration };
				const va = a.stride * H / a.duration, vb = b.stride * H / b.duration, k = THREE.MathUtils.clamp( ( s.spd - va ) / ( vb - va ), 0, 1 );
				return { a, b, w: k, stride: ( a.stride * ( 1 - k ) + b.stride * k ) * H, pace: ( 1 - k ) / a.duration + k / b.duration };

			};
			const back = s.lz < 0 ? pair( C.back, C.backRun ) : null;
			const lat = s.lx > 0 ? pair( C.strafeL, C.strafeRunL ) : pair( C.strafeR, C.strafeRunR );
			const wl = lat ? s.lx * s.lx / ( s.lx * s.lx + s.lz * s.lz ) : 0;
			let stride = back ? back.stride : ( A.stride * ( 1 - w ) + Bc.stride * w ) * H;
			let pace = back ? back.pace : ( 1 - w ) / A.duration + w / Bc.duration; // (loops a second)
			if ( wl > 1e-3 ) { stride += ( lat.stride - stride ) * wl; pace += ( lat.pace - pace ) * wl; }
			s.u = ( s.u + dist / Math.max( stride, s.spd / ( 1.6 * pace ) ) ) % 1;
			const at = ( c ) => ( ( s.u + c.phase ) % 1 ) * c.duration;
			const both = ( out, pr, spare ) => { sample( out, pr.a, at( pr.a ) ); if ( pr.w > 1e-3 ) blend( out, sample( spare, pr.b, at( pr.b ) ), pr.w ); return out; };
			if ( back ) loco = both( pose, back, back2 );
			else {

				loco = sample( pose, A, at( A ) );
				if ( w > 1e-3 ) blend( loco, sample( part, Bc, at( Bc ) ), w );

			}
			if ( wl > 1e-3 ) blend( loco, both( side, lat, side2 ), wl );

		}
		const g = ground ? THREE.MathUtils.smoothstep( s.spd, 0.1, 0.9 ) : 0;
		s.idleT += dt;
		const idle = C.idle ? sample( tmp, C.idle, s.idleT ) : null;
		let out;
		if ( idle && loco ) out = blend( idle, loco, g );
		else out = idle ?? loco ?? newPose( set );

		// a landing, from where its feet come down: the jump's own end, or after a long fall (HARD_FALL) the hard
		// landing (standing still: moving on, the gait takes over)
		if ( ground && ! s.wasGround && s.air > 0.3 ) {

			s.landClip = s.airTotal > HARD_FALL && C.hardLand && ! ( p.act?.plunge >= 0 ) ? C.hardLand : s.jumpClip ?? C.jump ?? null; // (a jumping slash lands as its own)
			s.landT = s.landClip ? s.landClip.land : null;

		}
		if ( s.landT !== null ) {

			s.landT += dt;
			const L = s.landClip, w = ( 1 - g ) * ( 1 - THREE.MathUtils.smoothstep( s.landT, L.duration - 0.3, L.duration ) );
			if ( s.landT >= L.duration || ! ground ) s.landT = null;
			else blend( out, sample( part, L, s.landT, false ), w );

		}
		if ( out !== tmp ) { tmp.q.set( out.q ); tmp.h.set( out.h ); }

		// crouching: the crouching idle, the crouched walk moving (its own phase, by distance like the gaits)
		if ( s.crouch > 1e-3 && C.crouchIdle ) {

			const cp = sample( part, C.crouchIdle, s.idleT ), W = C.crouchWalk;
			if ( W ) {

				s.uc = ( s.uc + dist / Math.max( W.stride * H, s.spd * W.duration / 1.6 ) ) % 1;
				const gc = THREE.MathUtils.smoothstep( s.spd, 0.1, 0.6 );
				if ( gc > 1e-3 ) blend( cp, sample( pose, W, s.uc * W.duration ), gc );

			}
			blend( tmp, cp, s.crouch );

		}

		// in the air: the jump clip's own flight (from where its feet leave the ground to just before they come down),
		// stretched over the jump's time up (from the take-off speed: up and down again to the same height); a fall
		// longer than that (off a ledge after the jump; walking off one: at once) goes to the fall loop
		const inAir = ! ground && ! swim && ! p.fly;
		if ( inAir ) {

			if ( s.wasGround ) {

				s.jumpClip = s.spd > 4 && C.runJump ? C.runJump : C.jump ?? null; // (running: the running jump)
				s.airT = s.jumpClip && s.vy > 1 ? 0 : null;
				s.airDur = Math.max( 0.2, 2 * s.vy / GRAVITY );
				s.fallW = s.airT === null ? 1 : 0; s.fallT = 0; s.airTotal = 0;

			}
			s.fallT += dt; s.airTotal += dt;
			let airPose = null;
			if ( s.airT !== null ) {

				s.airT += dt;
				const J = s.jumpClip, k = Math.min( s.airT / s.airDur, 1 );
				airPose = sample( part, J, J.takeoff + ( J.land - 1 / J.fps - J.takeoff ) * k, false );
				if ( s.airT > s.airDur + 0.1 ) s.fallW = damp( s.fallW, 1, 6, dt );

			}
			const fall = C.fall ?? null;
			if ( fall ) {

				if ( airPose ) { if ( s.fallW > 1e-3 ) blend( airPose, sample( pose, fall, s.fallT ), s.fallW ); } else airPose = sample( part, fall, s.fallT );

			}
			if ( airPose ) blend( tmp, airPose, s.air );

		} else if ( s.air > 1e-3 && ( C.fall || C.jump ) ) {

			// just landed: the air pose easing out as it was at touch-down (the jump's last flight frame and/or the fall)
			const J = s.jumpClip ?? C.jump, fw = s.airT === null || ! J ? 1 : C.fall ? s.fallW : 0;
			const airPose = J && fw < 1 ? sample( part, J, J.land - 1 / J.fps, false ) : sample( part, C.fall, s.fallT );
			if ( J && C.fall && fw > 1e-3 && fw < 1 ) blend( airPose, sample( pose, C.fall, s.fallT ), fw );
			blend( tmp, airPose, s.air );

		}
		s.wasGround = ground;

		// swimming: treading water still, the crawl moving (a bit quicker swimming fast: the clip is slow), the hips held
		// where her back (crawling) or her shoulders (treading) are at the surface (swimming, her feet are SWIM_DEPTH
		// under it: game.js)
		if ( s.swim > 1e-3 && ( C.swim || C.tread ) ) {

			const m = C.swim && C.tread ? s.swimMove : C.swim ? 1 : 0;
			s.swimT += dt * ( 1 + 0.8 * m );
			const sp = C.tread ? sample( part, C.tread, s.idleT ) : sample( part, C.swim, s.swimT );
			if ( C.swim && C.tread && m > 1e-3 ) blend( sp, sample( pose, C.swim, s.swimT ), m );
			sp.h[ 1 ] = ( 1.05 + 0.15 * m ) / ( hipsY * height );
			blend( tmp, sp, s.swim );

		}

		// climbing (act.climb 1: on the slope, game.js; 2: pulling up over the top): the wall clips, the body pitched
		// against the slope below (update). Up or down by the way she goes, each clip's time run by the distance
		// climbed (held still when she is); over the top, its clip at act.climbT, its hips' rise and step taken out (the
		// game moves her up over the top along the same curve: climbTop.progress)
		if ( s.climbW > 1e-3 && C.climbUp ) {

			const ca = p.act ?? {};
			let cp;
			if ( ca.climb === 2 && C.climbTop ) {

				const T = C.climbTop;
				cp = sample( part, T, ca.climbT ?? 0, false );
				const h0 = sample( side, T, 0, false ).h;
				cp.h[ 1 ] -= ( cp.h[ 1 ] - h0[ 1 ] ) * 1; cp.h[ 2 ] = h0[ 2 ];

			} else {

				cp = sample( part, C.climbUp, s.cuT );
				if ( C.climbDown && s.cDown > 1e-3 ) blend( cp, sample( pose, C.climbDown, s.cdT ), s.cDown );

			}
			cp.h[ 1 ] += CLIMB_HIPS;
			blend( tmp, cp, s.climbW );

		}

		// a weapon in hand: an attack plays its slash (the combo'th of the set's, in turn), blocking holds its block;
		// the upper body always, the legs and hips too standing still (moving, the gait keeps them: the attack's hips
		// turn goes to the spine). Each change (an attack starting, ending, blocking or not) fades over
		const act = p.act ?? {};
		if ( s.armed && C.slash1 ) {

			let fp = null, key = '';
			if ( act.plunge >= 0 && C.slashJump ) {

				// the jumping slash (game.js runs its clip time: up to the wind-up's top, held there falling, the chop
				// as she lands, the recovery): the whole body, in place (the clip's own leap forward taken out)
				// past its blow: held there (the impact), then rising out of it to her stance (the clip's own sweep after it
				// left out); the slam (slamPose) through the end of the chop and the hold
				const J = C.slashJump, t = act.plunge;
				const hit = J.strike + SLAM_AT;
				fp = sample( pose, J, Math.min( t, hit ), false );
				fp.h[ 0 ] = 0; fp.h[ 2 ] = 0;
				slamPose( fp, THREE.MathUtils.smoothstep( t, hit - 0.16, hit ) );
				const out = THREE.MathUtils.smoothstep( t, hit + SLAM_HOLD, hit + SLAM_HOLD + SLAM_RISE );
				key = 'plunge';
				if ( key !== s.fightKey ) { crossfade(); s.fightKey = key; }
				blend( tmp, fp, ( 1 - s.swim ) * ( 1 - out ) );
				fp = null;

			} else if ( act.punch >= 0 ) {

				const K = attackClip( C, act.combo ?? 0 ), sp = attackSpan( K );
				fp = sample( pose, K, Math.min( sp.t0 + act.punch * ATTACK_RATE, K.duration ), false );
				key = 'attack' + ( act.combo ?? 0 );

			} else if ( act.block && ( C.blockIdle || C.block ) ) {

				fp = C.blockIdle ? sample( pose, C.blockIdle, s.idleT ) : sample( pose, C.block, C.block.duration, false );
				key = 'block';

			}
			if ( key !== s.fightKey ) { crossfade(); s.fightKey = key; }
			if ( fp ) {

				const f = 1 - s.swim, fLow = f * ( 1 - g ) * ( ground ? 1 : 0 );
				if ( fLow < 1 - 1e-3 && iHips >= 0 && iSpine >= 0 ) {

					qb.fromArray( fp.q, iHips * 4 );
					qc.fromArray( tmp.q, iHips * 4 ).slerp( qb, fLow );
					qd.fromArray( fp.q, iSpine * 4 ).premultiply( qb ).premultiply( qc.invert() ).toArray( fp.q, iSpine * 4 );

				}
				blendSplit( tmp, fp, upper, f, fLow );

			}

		}

		// taking a weapon out: its draw on the upper body
		if ( s.armed && C.draw && s.drawT < C.draw.duration ) {

			const D = C.draw, w = THREE.MathUtils.smoothstep( s.drawT, 0, 0.08 ) * ( 1 - THREE.MathUtils.smoothstep( s.drawT, D.duration - 0.15, D.duration ) );
			blendSplit( tmp, sample( part, D, s.drawT, false ), upper, w * ( 1 - s.swim ), 0 );

		}
		s.drawT += dt;

		// hit (a sword's blow, game.js: act.hit s ago): the set's flinch on the upper body
		if ( C.impact && act.hit >= 0 && act.hit < C.impact.duration ) {

			const I = C.impact, w = THREE.MathUtils.smoothstep( act.hit, 0, 0.06 ) * ( 1 - THREE.MathUtils.smoothstep( act.hit, I.duration - 0.2, I.duration ) );
			blendSplit( tmp, sample( part, I, act.hit, false ), upper, w * ( 1 - s.swim ), 0 );

		}

		// fighting: the punch clip's guard (its first frame) to block and between punches; a punch plays its fist's
		// way out (the clip, or mirrored for the other fist) in the first third of the move, back to the guard after.
		// The upper body always; the legs and hips too standing still (moving, the gait keeps them)
		if ( ! s.armed && C.punch && s.fight > 1e-3 ) {

			// the clip punches with one fist (K0.hand); the other's punch is it mirrored. The guard (blocking, between
			// punches) is always the clip's own; a change of clip fades over
			const a = p.act ?? {}, fist = a.side < 0 ? 'left' : 'right', K0 = C.punch;
			const active = a.punch >= 0 || s.rec !== null, mirror = active && fist !== K0.hand;
			const K = mirror ? mirrored( set, K0 ) : K0;
			if ( K !== s.lastK ) { if ( s.lastK ) crossfade(); s.lastK = K; if ( a.punch < 0 ) s.rec = null; }
			// the fist goes out a little quicker than the clip (in the first 35 % of the punch's time), comes back at the
			// clip's own pace; what's left of the way back when the punch is over plays on after it (s.rec)
			let t = 0;
			if ( a.punch >= 0 ) {

				const u = Math.min( a.punch / a.punchT, 1 ), tp = a.punchT;
				t = u < 0.35 ? K.start + ( K.strike - K.start ) * ( u / 0.35 ) : Math.min( K.duration, K.strike + ( u - 0.35 ) * tp );
				s.rec = t;

			} else if ( s.rec !== null ) {

				s.rec += dt;
				if ( s.rec >= K.duration ) s.rec = null; else t = s.rec;

			}
			const fp = punchPose( pose, K, mirror, t );
			// turned so the guard faces straight ahead (its chest: guardYaw) and the fist lands straight ahead (fistYaw),
			// easing from one to the other toward the strike and back
			const e = t <= K.strike ? THREE.MathUtils.smoothstep( t, K.start, K.strike ) : 1 - THREE.MathUtils.smoothstep( t, K.strike, K.duration );
			if ( iHips >= 0 ) {

				const c = - ( fistYaw( K, mirror ) * e + guardYaw( K, mirror ) * ( 1 - e ) ), cs = Math.cos( c ), sn = Math.sin( c );
				qa.setFromAxisAngle( Y_AXIS, c ); qb.fromArray( fp.q, iHips * 4 ).premultiply( qa ).toArray( fp.q, iHips * 4 );
				const hx = fp.h[ 0 ], hz = fp.h[ 2 ];
				fp.h[ 0 ] = hx * cs + hz * sn; fp.h[ 2 ] = - hx * sn + hz * cs;

			}
			if ( a.punch >= 0 && ( s.lastPunch < 0 || a.punch < s.lastPunch ) ) crossfade(); // (a new punch)
			const f = s.fight * ( 1 - s.swim ), fLow = f * ( 1 - g ) * ( ground ? 1 : 0 );
			// moving, the hips stay the gait's (or partly): the punch's hips turn (into the strike, and the facing
			// corrections above) goes to the spine instead, so the upper body is where the standing punch has it —
			// spine' = hips_actual⁻¹ × hips_punch × spine_punch
			if ( fLow < 1 - 1e-3 && iHips >= 0 && iSpine >= 0 ) {

				qb.fromArray( fp.q, iHips * 4 );
				qc.fromArray( tmp.q, iHips * 4 ).slerp( qb, fLow ); // (the hips as they'll be)
				qd.fromArray( fp.q, iSpine * 4 ).premultiply( qb ).premultiply( qc.invert() ).toArray( fp.q, iSpine * 4 );

			}
			blendSplit( tmp, fp, upper, f, fLow );

		}

		// the dodge roll: the rolling clip from where the hips go down to where they're back up, over the roll's time
		const a = p.act ?? {};
		if ( C.roll && a.roll > 0 && ! ( s.lastRoll > 0 ) ) crossfade();
		s.lastPunch = a.punch ?? - 1; s.lastRoll = a.roll ?? 0;
		if ( C.roll && a.roll > 0 ) {

			const R = C.roll, t = 1 - a.roll / a.rollT;
			const k = THREE.MathUtils.smoothstep( t, 0, 0.12 ) * ( 1 - THREE.MathUtils.smoothstep( t, 0.88, 1 ) );
			blend( tmp, sample( pose, R, R.start + ( R.end - R.start ) * t, false ), k );

		}

		// flying: the flying clip moving, hovering the idle
		if ( s.fly > 1e-3 && C.fly ) {

			s.flyT += dt;
			blend( tmp, sample( pose, C.fly, s.flyT ), s.fly * s.flyMove );

		} else if ( s.fly > 1e-3 ) { // (no flying clip: toward the procedural pose, already on the bones)

			for ( let b = 0; b < clipBones.length; b ++ ) {

				const n = clipBones[ b ];
				if ( n ) proc.q[ b * 4 ] = n.quaternion.x * flip, proc.q[ b * 4 + 1 ] = n.quaternion.y, proc.q[ b * 4 + 2 ] = n.quaternion.z * flip, proc.q[ b * 4 + 3 ] = n.quaternion.w;
				else proc.q.set( tmp.q.subarray( b * 4, b * 4 + 4 ), b * 4 );

			}
			proc.h[ 0 ] = 0; proc.h[ 1 ] = B.hips.position.y / hipsY; proc.h[ 2 ] = 0;
			blend( tmp, proc, s.fly );

		}

		// sitting (act.sit: 1 sitting down — the stand-up clip backwards, 2 sitting — its idle, 3 standing up — the
		// clip forwards; act.sitT s into each), over the whole body; each change fades over
		// lying in bed (act.sleep, game.js: a kind of sitting): the set's sleep clip, else its backward death held at its
		// end — on her back — faded into and out of
		if ( a.sleep && ( C.sleep || C.die ) ) {

			if ( ! s.sleepWas ) { crossfade(); s.sleepWas = true; s.sleepT = 0; }
			s.sleepT += dt;
			blend( tmp, C.sleep ? sample( pose, C.sleep, s.sleepT ) : sample( pose, C.die, C.die.duration - 1e-3, false ), 1 );

		} else if ( s.sleepWas ) { crossfade(); s.sleepWas = false; s.sitWas = 0; }
		if ( ! a.sleep && a.sit > 0 && C.standUp && C.sitIdle ) { // (lying: not sitting too)

			if ( a.sit !== s.sitWas ) { crossfade(); s.sitWas = a.sit; s.sitIdleT = 0; }
			const U = C.standUp, t0 = SIT.from, t1 = Math.min( SIT.to, U.duration - 1e-3 ), t = a.sitT ?? 0;
			let sp;
			if ( a.sit === 1 ) sp = sample( pose, U, Math.max( t0, t1 - t * SIT.down ), false );
			else if ( a.sit === 3 ) sp = sample( pose, U, Math.min( t1, t0 + t * SIT.up ), false );
			else { s.sitIdleT += dt; sp = sample( pose, C.sitIdle, s.sitIdleT ); }
			blend( tmp, sp, 1 );

		} else if ( s.sitWas ) { crossfade(); s.sitWas = 0; }

		// dying (act.down: out of hit points, game.js): the set's death — a weapon's own, one of its two (act.dieV) — at
		// act.downT s since she fell, held on its last frame; over everything else
		const D = a.down > 0 ? ( a.dieV && C.die2 ? C.die2 : C.die ) : null;
		if ( D ) {

			if ( ! s.dying ) { crossfade(); s.dying = true; }
			blend( tmp, sample( pose, D, Math.min( a.downT ?? 0, D.duration - 1e-3 ), false ), 1 );

		} else s.dying = false;

		// fading out of where she was when a move started
		if ( s.xf > 0 ) { blend( tmp, from, s.xf ); s.xf = Math.max( 0, s.xf - dt / XFADE ); }
		last.q.set( tmp.q ); last.h.set( tmp.h );

		applyPose( tmp );

	};

	/**
	 * Poses and places her. `p`: the player ({ x, y, z, vy, onGround, fly, swim, act }); act (main.js): { crouch,
	 * roll (s left), rollT, punch (s since it began, or < 0), punchT, side (±1: which fist), block }. `face`: the yaw
	 * to face when standing still (first person: where the camera looks), else she turns toward where she moves;
	 * `aim`: face it even moving (fighting).
	 */
	const update = ( dt, p, { face = null, aim = false, reach = null } = {} ) => {

		dt = Math.max( dt, 1e-4 );
		const first = s.lastX === null || Math.hypot( p.x - s.lastX, p.z - s.lastZ ) > 5 || Math.abs( p.y - ( s.lastY ?? p.y ) ) > 5;
		const dyF = p.y - ( s.lastY ?? p.y ); // (this frame's rise: climbing)
		s.vy = p.vy ?? dyF / dt; // (another player's: from their height, frame to frame)
		s.lastY = p.y;
		// (on ice, act.ice: her feet go as she steps — m/s, x and z — not as she slides)
		const slide = ! first && p.act?.ice;
		const dx = slide ? slide[ 0 ] * dt : s.lastX === null ? 0 : p.x - s.lastX, dz = slide ? slide[ 1 ] * dt : s.lastZ === null ? 0 : p.z - s.lastZ;
		s.lastX = p.x; s.lastZ = p.z;
		let dist = Math.hypot( dx, dz );
		if ( dist > 5 ) dist = 0; // (a teleport)
		const speed = dist / dt;

		// facing: toward the motion, or the given yaw
		const a = p.act ?? {};
		// the weapon in hand (act.weapon): its clips (once loaded) and its models
		const W = weaponClips( a.weapon );
		const armed = W ? a.weapon : null;
		if ( armed !== s.armed ) { s.armed = armed; s.drawT = 0; s.fightKey = ''; if ( set ) crossfade(); }
		useClips( W ?? baseC );
		hold( a.weapon && a.weapon !== 'fists' ? a.weapon : 'fists' );
		for ( const g of held.parts ) g.children[ 0 ]?.userData.tick?.( dt, a ); // (what moves of itself: magic's orb)
		const rolling = a.roll > 0;
		if ( aim && face !== null && ! rolling ) s.yaw = angleDamp( s.yaw, face, 16, dt );
		else if ( dist > 1e-4 && speed > 0.3 ) s.yaw = angleDamp( s.yaw, Math.atan2( dx, dz ), rolling ? 30 : 12, dt );
		else if ( face !== null ) s.yaw = angleDamp( s.yaw, face, 12, dt );

		const swim = !! p.swim && ! p.fly;
		const ground = p.onGround && ! p.fly && ! swim;
		// the way she moves, in her own frame (x: to her left, z: ahead), eased
		if ( dist > 1e-4 && speed > 0.3 ) { const r = Math.atan2( dx, dz ) - s.yaw; s.lx = damp( s.lx, Math.sin( r ), 10, dt ); s.lz = damp( s.lz, Math.cos( r ), 10, dt ); }
		else { s.lx = damp( s.lx, 0, 10, dt ); s.lz = damp( s.lz, 1, 10, dt ); }
		s.gait = damp( s.gait, ground ? THREE.MathUtils.smoothstep( speed, 0.2, 2.5 ) : 0, 10, dt );
		s.run = damp( s.run, THREE.MathUtils.smoothstep( speed, 5, 9 ), 6, dt );
		s.air = damp( s.air, ! ground && ! p.fly && ! swim ? 1 : 0, 12, dt );
		s.swim = damp( s.swim, swim ? 1 : 0, 5, dt );
		s.swimMove = damp( s.swimMove, swim ? sstep( 0.3, 1.8, speed ) : 0, 4, dt );
		s.stroke += dt * ( 2.2 + s.swimMove * 2.4 );
		s.crouch = damp( s.crouch, a.crouch ? 1 : 0, 12, dt );
		// climbing: the clips' time by the way climbed (along the slope: up, down; across it: the up clip)
		s.climbW = damp( s.climbW, a.climb ? 1 : 0, a.climb ? 14 : 7, dt ); // (taking hold quickly: grabbed at once)
		s.downW = damp( s.downW, a.down > 0 && ! C.die ? 1 : 0, 4, dt ); // (no death clip: tipped over instead)
		if ( a.climb === 1 && C.climbUp && Math.abs( dyF ) < 2 ) {

			const m = dist > 2 ? 0 : Math.hypot( dist, dyF ), H = hipsY * height;
			if ( m / dt > 0.05 ) {

				const down = dyF < - 0.3 * m;
				s.cDown = damp( s.cDown, down ? 1 : 0, 8, dt );
				const up = C.climbUp, dn = C.climbDown ?? up;
				if ( down ) s.cdT += m / ( Math.abs( dn.rise ?? 1 ) * H ) * dn.duration; else s.cuT += m / ( Math.abs( up.rise ?? 1 ) * H ) * up.duration;

			}

		}
		const punching = a.punch >= 0;
		// (a punch: at once — the punch itself fades in from where she was, poseFromClips' crossfade; blocking eases in)
		s.fight = punching && C.punch ? 1 : damp( s.fight, punching || a.block || s.rec !== null ? 1 : 0, punching ? 14 : 8, dt );
		s.block = damp( s.block, a.block ? 1 : 0, 18, dt );
		s.fly = damp( s.fly, p.fly ? 1 : 0, 6, dt );
		// (how much of the flying clip over the hovering idle: by her speed, up and down too — not this frame's alone,
		// eased over ~½ s, so starting, stopping and rising don't snap her between flying and standing)
		const flySpeed = first ? 0 : Math.hypot( dist, Math.abs( dyF ) > 5 ? 0 : dyF ) / dt;
		s.flyMove = damp( s.flyMove, p.fly ? THREE.MathUtils.smoothstep( flySpeed, 1, 8 ) : 0, 4, dt );
		// stride: one full cycle (two steps) per ~1.5 m walking, ~2.6 m running
		s.phase += dist / ( 1.5 + s.run * 1.1 ) * Math.PI * 2;
		s.breath += dt * ( 1.6 + s.run * 2 );

		const ph = s.phase, g = s.gait, run = s.run, air = s.air, fly = s.fly;
		const sw = Math.sin( ph ), cw = Math.cos( ph );
		const breathe = Math.sin( s.breath ) * ( 1 - g );

		// the procedural base (no clips; flying)
		if ( ! set || ( fly > 1e-3 && ! C.fly ) ) {

			// legs: thighs swing (more running); the knee bends as the leg comes forward, the foot keeps flat
			const thigh = ( 0.45 + run * 0.35 ) * g;
			const legL = - sw * thigh, legR = sw * thigh;
			const kneeL = g * ( 0.15 + run * 0.5 + Math.max( 0, cw ) * ( 0.55 + run * 0.7 ) ), kneeR = g * ( 0.15 + run * 0.5 + Math.max( 0, - cw ) * ( 0.55 + run * 0.7 ) );
			// in the air: one knee up, the other back; flying: legs together, trailing
			const aL = - 0.7 * air - 0.15 * fly, aR = 0.25 * air - 0.1 * fly;
			R( B.leftUpperLeg, legL * ( 1 - air ) + aL, 0, 0 );
			R( B.rightUpperLeg, legR * ( 1 - air ) + aR, 0, 0 );
			R( B.leftLowerLeg, kneeL * ( 1 - air ) + 1.1 * air + 0.2 * fly, 0, 0 );
			R( B.rightLowerLeg, kneeR * ( 1 - air ) + 0.5 * air + 0.25 * fly, 0, 0 );
			R( B.leftFoot, - 0.25 * g * Math.max( 0, - cw ) - 0.2 * air + 0.4 * fly, 0, 0 );
			R( B.rightFoot, - 0.25 * g * Math.max( 0, cw ) - 0.2 * air + 0.4 * fly, 0, 0 );

			// arms: down from the T-pose; swing opposite the legs; elbows bent more running; up in the air; out flying
			const down = 1.2 - 0.35 * air - 0.9 * fly;
			const arm = ( 0.35 + run * 0.45 ) * g;
			R( B.leftUpperArm, sw * arm - 0.1 * fly, 0, - down + breathe * 0.02 );
			R( B.rightUpperArm, - sw * arm - 0.1 * fly, 0, down - breathe * 0.02 );
			const elbow = 0.25 + g * ( 0.25 + run * 0.9 ) + air * 0.6;
			R( B.leftLowerArm, 0, - elbow, 0 );
			R( B.rightLowerArm, 0, elbow, 0 );
			R( B.leftHand, 0, 0, - 0.1 ); R( B.rightHand, 0, 0, 0.1 );

			// body: lean into a run, a little twist against the stride, breathing, a slight idle sway; flying: horizontal-ish
			const lean = 0.06 * g + 0.22 * run * g + 0.1 * air + 1.1 * fly;
			R( B.spine, lean * 0.5 + breathe * 0.015, sw * 0.12 * g, Math.sin( s.breath * 0.5 ) * 0.015 * ( 1 - g ) );
			R( B.chest, lean * 0.3 + breathe * 0.02, sw * 0.08 * g, 0 );
			R( B.neck, - lean * 0.35 - 0.4 * fly * 0.5, - sw * 0.1 * g, 0 );
			R( B.head, - lean * 0.2 - 0.3 * fly * 0.5, - sw * 0.06 * g, 0 );
			R( B.hips, lean * 0.2, - sw * 0.1 * g, 0 );
			// the hips bob twice a cycle, lower when running
			B.hips.position.y = hipsY - ( 0.03 + 0.07 * run ) * g + Math.abs( cw ) * ( 0.03 + 0.04 * run ) * g + breathe * 0.004 - 0.05 * air;

		}
		if ( set ) poseFromClips( dt, p, ground, swim, speed, dist );

		// ---- the moves, layered over the above
		// crouch: thighs forward, knees bent so the feet stay under her; the hips drop by what the bent legs lose
		const c = s.crouch;
		if ( c > 1e-3 && ! ( set && C.crouchIdle ) ) {

			const t1 = 0.85 * c, t2 = 1.6 * c;
			for ( const [ up, lo, ft ] of [ [ B.leftUpperLeg, B.leftLowerLeg, B.leftFoot ], [ B.rightUpperLeg, B.rightLowerLeg, B.rightFoot ] ] ) {

				if ( up ) up.rotation.x -= t1 * flip;
				if ( lo ) lo.rotation.x += t2 * flip;
				if ( ft ) ft.rotation.x -= ( t2 - t1 ) * 0.9 * flip;

			}

			B.hips.position.y -= ( thighL * ( 1 - Math.cos( t1 ) ) + shinL * ( 1 - Math.cos( t2 - t1 ) ) );
			if ( B.spine ) B.spine.rotation.x += 0.45 * c * flip;
			if ( B.neck ) B.neck.rotation.x -= 0.2 * c * flip;

		}

		// swimming: level in the water (the whole body pitched, below), a front crawl moving — the arms round in
		// turn, a flutter kick — or treading water still: arms sculling, legs cycling, upright-ish
		const sw2 = s.swim;
		let pitch = 0, pivotH = 1.0;
		if ( sw2 > 1e-3 && ! ( set && ( C.swim || C.tread ) ) ) {

			const m = s.swimMove, k = s.stroke;
			const crawl = ( ph ) => - 1.5 - 1.5 * Math.cos( ph ); // the arm overhead (−3) to by the hip (0) and round
			P( B.leftUpperArm, sw2, crawl( k ) * m - 0.5 * ( 1 - m ), 0.25 * Math.sin( k * 2 ) * ( 1 - m ), - ( 0.25 * m + 0.75 * ( 1 - m ) ) );
			P( B.rightUpperArm, sw2, crawl( k + Math.PI ) * m - 0.5 * ( 1 - m ), - 0.25 * Math.sin( k * 2 ) * ( 1 - m ), 0.25 * m + 0.75 * ( 1 - m ) );
			P( B.leftLowerArm, sw2, 0, - 0.35 - 0.6 * ( 1 - m ), 0 ); P( B.rightLowerArm, sw2, 0, 0.35 + 0.6 * ( 1 - m ), 0 );
			const kick = Math.sin( k * 2.5 ) * ( 0.3 * m + 0.45 * ( 1 - m ) );
			P( B.leftUpperLeg, sw2, kick - 0.15 * ( 1 - m ), 0, 0 ); P( B.rightUpperLeg, sw2, - kick - 0.15 * ( 1 - m ), 0, 0 );
			P( B.leftLowerLeg, sw2, 0.25 + 0.25 * Math.max( 0, Math.cos( k * 2.5 ) ) + 0.5 * ( 1 - m ), 0, 0 );
			P( B.rightLowerLeg, sw2, 0.25 + 0.25 * Math.max( 0, - Math.cos( k * 2.5 ) ) + 0.5 * ( 1 - m ), 0, 0 );
			P( B.leftFoot, sw2, 0.5, 0, 0 ); P( B.rightFoot, sw2, 0.5, 0, 0 );
			P( B.spine, sw2, 0, Math.sin( k ) * 0.15 * m, 0 ); P( B.chest, sw2, 0, Math.sin( k ) * 0.1 * m, 0 );
			P( B.neck, sw2, - 0.45 * m - 0.1, 0, 0 ); P( B.head, sw2, - 0.4 * m - 0.05, 0, 0 );
			pitch += ( 1.25 * m + 0.3 * ( 1 - m ) ) * sw2;
			pivotH += 0.36 * sw2; // (her back at the surface: her head, shoulders and strokes out of the water)
			B.hips.position.y += ( hipsY - B.hips.position.y ) * sw2 + Math.sin( k * 2 ) * 0.02 * ( 1 - m ) * sw2; // (no stride bob)

		}

		// fighting: fists up (a guard) while punching or blocking; a block: both forearms up before the face; a
		// punch: one fist straight out (fast out, a moment held, back), the body turning into it
		const f = s.fight * ( 1 - sw2 );
		if ( f > 1e-3 && ! ( set && C.punch ) ) {

			const bl = s.block;
			P( B.leftUpperArm, f, - 0.75 - 0.6 * bl, 0, - 0.95 + 0.55 * bl );
			P( B.rightUpperArm, f, - 0.75 - 0.6 * bl, 0, 0.95 - 0.55 * bl );
			P( B.leftLowerArm, f, 0, - 2.0 - 0.35 * bl, 0 ); P( B.rightLowerArm, f, 0, 2.0 + 0.35 * bl, 0 );
			P( B.leftHand, f, 0, 0, 0 ); P( B.rightHand, f, 0, 0, 0 );
			if ( B.spine ) B.spine.rotation.x += ( 0.08 + 0.1 * bl ) * f * flip;
			if ( B.neck ) B.neck.rotation.x -= 0.05 * bl * f * flip;
			if ( a.punch >= 0 ) {

				const t = a.punch / a.punchT;
				const w = sstep( 0, 0.32, t ) * ( 1 - sstep( 0.55, 1, t ) );
				const L = a.side < 0; // (her left fist)
				// (down from the T-pose first, z, then forward, x: the arm straight out before her at the shoulder)
				P( L ? B.leftUpperArm : B.rightUpperArm, w, - 1.5, 0, L ? - 1.45 : 1.45 );
				P( L ? B.leftLowerArm : B.rightLowerArm, w, 0, L ? - 0.08 : 0.08, 0 );
				const turn = ( L ? - 1 : 1 ) * 0.45 * w;
				if ( B.spine ) B.spine.rotation.y += turn * 0.55;
				if ( B.chest ) B.chest.rotation.y += turn * 0.45;
				if ( B.neck ) B.neck.rotation.y -= turn * 0.6;
				if ( B.spine ) B.spine.rotation.x += 0.1 * w * flip;

			}

		}

		// fists
		s.fist = damp( s.fist, Math.max( s.fight * ( 1 - sw2 ), a.roll > 0 ? 1 : 0 ), 14, dt ); // (curling and opening over ~0.15 s)
		const fist = s.fist;
		if ( set ) { // (toward the fist from the clip's hands)

			for ( const [ b, sg ] of fingers ) P( b, fist, 0, 0, sg * 1.25 );
			for ( const [ b, sg ] of thumbs ) P( b, fist, 0.7, - sg * 0.5, sg * 0.3 );

		} else {

			for ( const [ b, sg ] of fingers ) R( b, 0, 0, sg * 1.25 * fist );
			for ( const [ b, sg ] of thumbs ) R( b, 0.7 * fist, - sg * 0.5 * fist, sg * 0.3 * fist ); // (folded over the fingers)

		}

		// the dodge roll: tucked (knees to the chest, chin down, arms round the shins), the whole body turning once
		// forward about her middle
		if ( a.roll > 0 && ! ( set && C.roll ) ) {

			const t = 1 - a.roll / a.rollT;
			const k = sstep( 0, 0.18, t ) * ( 1 - sstep( 0.78, 1, t ) );
			P( B.leftUpperLeg, k, - 2.3, 0, 0 ); P( B.rightUpperLeg, k, - 2.3, 0, 0 );
			P( B.leftLowerLeg, k, 2.6, 0, 0 ); P( B.rightLowerLeg, k, 2.6, 0, 0 );
			P( B.spine, k, 0.6, 0, 0 ); P( B.chest, k, 0.35, 0, 0 ); P( B.neck, k, 0.4, 0, 0 ); P( B.head, k, 0.2, 0, 0 );
			P( B.leftUpperArm, k, - 1.0, 0, - 1.35 ); P( B.rightUpperArm, k, - 1.0, 0, 1.35 );
			P( B.leftLowerArm, k, 0, - 1.2, 0 ); P( B.rightLowerArm, k, 0, 1.2, 0 );
			const e = t < 0.5 ? 2 * t * t : 1 - 2 * ( 1 - t ) * ( 1 - t );
			pitch += Math.PI * 2 * THREE.MathUtils.clamp( ( e - 0.08 ) / 0.84, 0, 1 );
			pivotH = 0.55;
			B.hips.position.y -= 0.15 * k;

		}

		// climbing: pitched forward against the slope (act.climbPitch: 0 on a wall … ~0.8 on a 42° slope) about her feet
		if ( s.climbW > 1e-3 ) { pitch += ( a.climbPitch ?? 0 ) * s.climbW; pivotH *= 1 - s.climbW; }
		// down (out of hit points): face down on the ground, tipped over about her feet
		if ( s.downW > 1e-3 ) { pitch += 1.5 * s.downW; pivotH *= 1 - s.downW; }

		// blinking
		s.blinkT -= dt;
		if ( s.blinkT < 0 ) { s.blink = 1; s.blinkT = 2 + Math.random() * 4; }
		s.blink = Math.max( 0, s.blink - dt * 7 );
		vrm.expressionManager?.setValue( 'blink', Math.sin( Math.min( 1, s.blink ) * Math.PI ) );

		// pitched (swimming, rolling) about a point pivotH up her middle (her height scale too)
		pivotH *= height;
		vrm.scene.rotation.set( pitch * flip, s.yaw + yaw0, 0, 'YXZ' );
		pivot.set( 0, pivotH, 0 ).applyEuler( vrm.scene.rotation );
		vrm.scene.position.set( p.x - pivot.x, p.y + pivotH - pivot.y + 0.12 * s.downW * height, p.z - pivot.z ); // (down: her front on the ground, not in it)
		physicsFrame.position.set( p.x, p.y * 0.5, p.z ); // (her ground motion cancelled; half of up and down kept: jumps, landings)
		physicsFrame.updateMatrixWorld();
		if ( first && sbm ) { vrm.humanoid.update(); vrm.scene.updateMatrixWorld( true ); sbm.reset(); } // (placed or teleported: the physics starts at rest)
		if ( light ) toLight.value.subVectors( light.position, light.target.position ).normalize();
		vrm.update( dt );
		if ( held.name === 'greatsword' ) leftGrip(); // (after the pose is on the bones)
		reachW += ( ( reach ? 1 : 0 ) - reachW ) * ( 1 - Math.exp( - 10 * dt ) );
		if ( reach ) reachAt.copy( reach );
		if ( reachW > 0.01 ) rightReach( reachAt, reachW );

	};

	/**
	 * first person: her body seen (looking down: her chest, arms, legs), her head and hair not — only their shadow
	 * (layer 1: seen by the sun's shadow camera, not the main camera)
	 */
	const HEAD = /Face|Eye|HAIR/i; // (the head: the Face mesh — face, eyes, the head's skin — and the hair, by material)
	const setFirstPerson = ( on ) => vrm.scene.traverse( ( o ) => {

		const head = on && o.isMesh && HEAD.test( [].concat( o.material )[ 0 ]?.name ?? '' );
		o.layers.set( lightsNode ? ( head ? HERO_SHADOW_LAYER : HERO_LAYER ) : ( head ? 1 : 0 ) );

	} );

	// her fists (world), for the others' physics: a little past each hand, at the knuckles
	const fistBones = [ 'left', 'right' ].map( ( h ) => vrm.humanoid.getRawBoneNode( h + 'MiddleProximal' ) ?? vrm.humanoid.getRawBoneNode( h + 'Hand' ) );
	const fistsOut = [ new THREE.Vector3(), new THREE.Vector3() ];
	const fists = () => { fistBones.forEach( ( b, i ) => b?.getWorldPosition( fistsOut[ i ] ) ); return fistBones[ 0 ] && fistBones[ 1 ] ? fistsOut : []; };
	/** the other characters' fists (world positions, this frame): colliders for her hair, clothes and chest */
	const setHits = ( points ) => {

		const C = hitGroup.colliders;
		while ( C.length < points.length ) C.push( new VRMSpringBoneCollider( new VRMSpringBoneColliderShapeSphere( { radius: FIST_R } ) ) );
		C.length = points.length;
		points.forEach( ( p, i ) => { C[ i ].position.copy( p ); C[ i ].updateWorldMatrix( false, false ); } );

	};
	// her eyes (world): the first-person camera
	const eyeBones = [ 'leftEye', 'rightEye' ].map( ( n ) => vrm.humanoid.getRawBoneNode( n ) ).filter( Boolean );
	const eyes = ( out = new THREE.Vector3() ) => {

		if ( eyeBones.length === 2 ) return eyeBones[ 0 ].getWorldPosition( out ).add( eyeBones[ 1 ].getWorldPosition( v3 ) ).multiplyScalar( 0.5 );
		return B.head.getWorldPosition( out ).add( v3.set( 0, 0.08 * height, 0 ) );

	};
	const v3 = new THREE.Vector3();

	// the weapon in her hands (weapons.js): the sword or greatsword in her right fist (blade forward out of it, edges
	// up and down, as the rest pose holds it), the shield on the back of her left forearm — each placed once, from
	// the rest pose, on the bone it moves with
	const rawB = ( n ) => vrm.humanoid.getRawBoneNode( n );
	const handR = rawB( 'rightHand' ), midR = rawB( 'rightMiddleProximal' ), armL = rawB( 'leftLowerArm' ), handL = rawB( 'leftHand' );
	const mounts = ( () => {

		if ( ! handR || ! armL || ! handL ) return null;
		vrm.scene.updateMatrixWorld( true );
		const sceneInv = vrm.scene.matrixWorld.clone().invert();
		const at = ( b ) => new THREE.Vector3().setFromMatrixPosition( new THREE.Matrix4().multiplyMatrices( sceneInv, b.matrixWorld ) );
		const restOf = ( b ) => new THREE.Matrix4().multiplyMatrices( sceneInv, b.matrixWorld );
		const fwd = new THREE.Vector3( 0, 0, flip ), up = new THREE.Vector3( 0, 1, 0 );
		const local = ( bone, X, Y, Z, pos ) => restOf( bone ).invert().multiply( new THREE.Matrix4().makeBasis( X, Y, Z ).setPosition( pos ) );
		const fist = at( handR ).lerp( midR ? at( midR ) : at( handR ), 0.55 ).add( v3.set( 0, - 0.02, 0 ) );
		const forearm = at( armL ).lerp( at( handL ), 0.6 ).add( v3.set( 0, 0.065, 0 ) );
		return {
			right: local( handR, up.clone(), fwd.clone(), new THREE.Vector3().crossVectors( up, fwd ), fist ),
			left: local( armL, new THREE.Vector3().crossVectors( fwd, up ), fwd.clone(), up.clone(), forearm )
		};

	} )();
	// every weapon made once (its materials too) and kept on her, the ones not in hand hidden: taking one up is
	// only showing it. For their first few frames all are drawn, shrunk to nothing — so their shaders are built while
	// she loads, not the first time one's taken up
	const held = { name: 'fists', parts: [] };
	const prepWeapon = ( m ) => { if ( lightsNode ) m.lightsNode = lightsNode; else m.receivedShadowPositionNode = shadowAt; };
	const kit = new Map(); // weapon → [ groups on her bones ]
	let warmFrames = 4;
	if ( mounts ) {

		const mats = weaponMaterials( prepWeapon );
		for ( const name of WEAPONS ) {

			const w = makeWeapon( name, mats ), parts = [];
			for ( const [ model, bone, m ] of [ [ w.right, handR, mounts.right ], [ w.left, armL, mounts.left ] ] ) {

				if ( ! model ) continue;
				const g = new THREE.Group();
				g.name = 'weapon';
				m.decompose( g.position, g.quaternion, g.scale );
				g.userData.scale = g.scale.clone();
				g.scale.setScalar( 1e-4 ); // (warming: see above)
				model.position.y -= model.userData.hold ?? 0;
				g.add( model );
				g.traverse( ( o ) => { o.layers.mask = bone.layers.mask; if ( o.isMesh ) { o.castShadow = o.receiveShadow = ! o.userData.glow; o.frustumCulled = false; } } ); // (light casts no shadow)
				bone.add( g );
				parts.push( g );

			}
			kit.set( name, parts );

		}

	}
	const hold = ( name ) => {

		// (put away: shrunk to nothing, never hidden — the meshlet pipeline rebuilds all its culling buffers when an
		// object leaves its render list and comes back: a frame of half a second; shrunk, only its matrix changes)
		if ( warmFrames > 0 && -- warmFrames === 0 ) held.parts = [];
		if ( warmFrames > 0 || held.name === name && held.parts.length === ( kit.get( name )?.length ?? 0 ) ) return;
		for ( const g of held.parts ) g.scale.setScalar( 1e-4 );
		held.name = name; held.parts = kit.get( name ) ?? [];
		for ( const g of held.parts ) g.scale.copy( g.userData.scale );

	};
	// two hands on the greatsword: the blade where her right hand holds it (as the clips aim it), and her left hand
	// brought onto its grip just below the right — the clips hold it in both, but their left hand closes round a grip
	// that isn't quite where ours is. A two-bone reach (upper arm, forearm: the elbow kept on the side it bends to),
	// the hand turned as the clip turns it; only while the clip has her hands together (apart: one let go)
	const upL = rawB( 'leftUpperArm' ), midL = rawB( 'leftMiddleProximal' );
	const GRIP_GAP = 0.13; // m: from the right fist down the grip to the left
	const ikO = new THREE.Vector3(), ikAx = new THREE.Vector3(), ikS = new THREE.Vector3(), ikE = new THREE.Vector3(), ikW = new THREE.Vector3(), ikT = new THREE.Vector3(), ikG = new THREE.Vector3(), ikN = new THREE.Vector3(), ikD = new THREE.Vector3(), ikE2 = new THREE.Vector3();
	const ikQ = new THREE.Quaternion(), ikPQ = new THREE.Quaternion(), ikWQ = new THREE.Quaternion(), ikHand = new THREE.Quaternion(), ikA = new THREE.Vector3(), ikB = new THREE.Vector3();
	// (a bone turned, in world terms, by q)
	const turnBone = ( b, q ) => { b.getWorldQuaternion( ikWQ ); b.parent.getWorldQuaternion( ikPQ ); b.quaternion.copy( ikPQ.invert().multiply( q.multiply( ikWQ ) ) ); b.updateWorldMatrix( false, true ); };
	const leftGrip = () => {

		const g = held.parts[ 0 ];
		if ( ! g || ! upL || ! armL || ! handL ) return;
		upL.parent.updateWorldMatrix( true, false ); upL.updateWorldMatrix( false, true );
		handR.updateWorldMatrix( true, true );
		// (the grip: through the right fist, along the blade's way)
		g.getWorldPosition( ikO ); g.getWorldQuaternion( ikQ ); ikAx.set( 0, 1, 0 ).applyQuaternion( ikQ );
		upL.getWorldPosition( ikS ); armL.getWorldPosition( ikE ); handL.getWorldPosition( ikW );
		ikG.copy( ikW ); if ( midL ) ikG.lerp( midL.getWorldPosition( ikT ), 0.55 ); // (her left fist's middle, where it closes)
		const apart = ikG.distanceTo( ikO );
		const w = 1 - THREE.MathUtils.smoothstep( apart, 0.3, 0.45 );
		if ( w <= 0 ) return;
		// (where the wrist goes: the fist's middle onto the grip, the hand as it is)
		ikT.copy( ikO ).addScaledVector( ikAx, - GRIP_GAP ).sub( ikG ).add( ikW );
		ikT.lerp( ikW, 1 - w );
		handL.getWorldQuaternion( ikHand );
		const a = ikS.distanceTo( ikE ), bl = ikE.distanceTo( ikW );
		ikD.subVectors( ikT, ikS ); let d = ikD.length();
		if ( d < 1e-4 ) return;
		ikD.divideScalar( d ); d = THREE.MathUtils.clamp( d, Math.abs( a - bl ) + 1e-3, a + bl - 1e-3 );
		// (the elbow: on the side it's bent toward now)
		ikN.subVectors( ikE, ikS ); ikN.addScaledVector( ikD, - ikN.dot( ikD ) );
		if ( ikN.lengthSq() < 1e-8 ) return;
		ikN.normalize();
		const cosA = THREE.MathUtils.clamp( ( a * a + d * d - bl * bl ) / ( 2 * a * d ), - 1, 1 );
		ikE2.copy( ikS ).addScaledVector( ikD, a * cosA ).addScaledVector( ikN, a * Math.sqrt( 1 - cosA * cosA ) );
		turnBone( upL, ikQ.setFromUnitVectors( ikA.subVectors( ikE, ikS ).normalize(), ikB.subVectors( ikE2, ikS ).normalize() ) );
		armL.getWorldPosition( ikE ); handL.getWorldPosition( ikW );
		turnBone( armL, ikQ.setFromUnitVectors( ikA.subVectors( ikW, ikE ).normalize(), ikB.subVectors( ikT, ikE ).normalize() ) );
		// (the hand: turned as the clip had it)
		handL.parent.getWorldQuaternion( ikPQ ); handL.quaternion.copy( ikPQ.invert().multiply( ikHand ) ); handL.updateWorldMatrix( false, true );

	};
	// her right arm held out toward a point (game.js: telekinesis — what she holds), w of the way from the clip's pose:
	// the same two-bone reach, the arm near straight, the hand's fingers toward it
	const upR = rawB( 'rightUpperArm' ), armR = rawB( 'rightLowerArm' );
	let reachW = 0;
	const reachAt = new THREE.Vector3();
	const rightReach = ( to, w ) => {

		if ( ! upR || ! armR || ! handR ) return;
		upR.parent.updateWorldMatrix( true, false ); upR.updateWorldMatrix( false, true );
		upR.getWorldPosition( ikS ); armR.getWorldPosition( ikE ); handR.getWorldPosition( ikW );
		const a = ikS.distanceTo( ikE ), bl = ikE.distanceTo( ikW );
		ikD.subVectors( to, ikS ).normalize();
		ikT.copy( ikS ).addScaledVector( ikD, ( a + bl ) * 0.93 ).lerp( ikW, 1 - w );
		ikD.subVectors( ikT, ikS ); let d = ikD.length();
		if ( d < 1e-4 ) return;
		ikD.divideScalar( d ); d = THREE.MathUtils.clamp( d, Math.abs( a - bl ) + 1e-3, a + bl - 1e-3 );
		// (the elbow: on the side it bends to now, else out and down)
		ikN.subVectors( ikE, ikS ); ikN.addScaledVector( ikD, - ikN.dot( ikD ) );
		if ( ikN.lengthSq() < 1e-8 ) ikN.set( 0, - 1, 0 ).addScaledVector( ikD, ikD.y );
		ikN.normalize();
		const cosA = THREE.MathUtils.clamp( ( a * a + d * d - bl * bl ) / ( 2 * a * d ), - 1, 1 );
		ikE2.copy( ikS ).addScaledVector( ikD, a * cosA ).addScaledVector( ikN, a * Math.sqrt( 1 - cosA * cosA ) );
		turnBone( upR, ikQ.setFromUnitVectors( ikA.subVectors( ikE, ikS ).normalize(), ikB.subVectors( ikE2, ikS ).normalize() ) );
		armR.getWorldPosition( ikE ); handR.getWorldPosition( ikW );
		turnBone( armR, ikQ.setFromUnitVectors( ikA.subVectors( ikW, ikE ).normalize(), ikB.subVectors( ikT, ikE ).normalize() ) );
		if ( midR ) {

			handR.getWorldPosition( ikW ); midR.getWorldPosition( ikG );
			ikB.subVectors( to, ikW ).normalize(); ikA.subVectors( ikG, ikW ).normalize();
			turnBone( handR, ikQ.setFromUnitVectors( ikA, ikA.clone().lerp( ikB, w ).normalize() ) );

		}

	};
	/** the blade's tip and its grip (world), while a sword's held: where its blows land (game.js) */
	const bladeAt = ( tip = new THREE.Vector3(), base = new THREE.Vector3() ) => {

		const g = held.parts[ 0 ];
		if ( ! g || held.name === 'fists' ) return null;
		const model = g.children[ 0 ], L = held.name === 'greatsword' ? 1.2 : 0.8;
		model.localToWorld( tip.set( 0, L, 0 ) ); model.localToWorld( base.set( 0, 0.1, 0 ) );
		return { tip, base };

	};

	// her eyes' height (the camera in first person), from the rest pose
	vrm.scene.updateMatrixWorld( true );
	const eyeHeight = ( bone( 'leftEye' ) ?? B.head ).getWorldPosition( new THREE.Vector3() ).y + ( bone( 'leftEye' ) ? 0 : 0.08 );
	const wp = ( b ) => b.getWorldPosition( new THREE.Vector3() );
	if ( B.leftUpperLeg && B.leftLowerLeg && B.leftFoot ) { thighL = wp( B.leftUpperLeg ).distanceTo( wp( B.leftLowerLeg ) ); shinL = wp( B.leftLowerLeg ).distanceTo( wp( B.leftFoot ) ); }

	const dispose = () => { vrm.scene.removeFromParent(); VRMUtils.deepDispose( vrm.scene ); };

	// climbing over the top (game.js): the clip's length, and how far through its rise it is at time t (0 … 1: the hips'
	// rise, the curve the game moves her up by); null without the clips
	let topInfo;
	const climbTopInfo = () => {

		if ( topInfo !== undefined ) return topInfo;
		const T = baseC.climbTop;
		if ( ! T || ! baseC.climbUp ) return ( topInfo = null );
		const y = ( t ) => sample( side, T, t, false ).h[ 1 ], y0 = y( 0 ), y1 = y( T.duration );
		return ( topInfo = { duration: T.duration, progress: ( t ) => THREE.MathUtils.clamp( ( y( t ) - y0 ) / ( y1 - y0 || 1 ), 0, 1 ) } );

	};

	/** her size (1: as made): the model scaled, feet on the ground; the eyes' height follows */
	const setHeight = ( k ) => { height = k; vrm.scene.scale.setScalar( k ); };

	return { vrm, chest, object: vrm.scene, update, dispose, setFirstPerson, fists, setHits, eyes, attackTiming, plungeTiming, bladeAt, get weapon() { return held.name; }, get climbTop() { return climbTopInfo(); }, get eyeHeight() { return eyeHeight * height; }, setHeight, meta: vrm.meta, setYaw: ( y ) => { s.yaw = y; }, get yaw() { return s.yaw; }, get state() { return s; } };

}
