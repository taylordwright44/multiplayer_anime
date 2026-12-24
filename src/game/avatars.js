// The other players: their VRM bodies (the creator's bases, their look applied), animated from their poses the same
// way as my own character (character.js update: walk / run cycles from how far they moved, jumps, swimming, punches…),
// with a name tag over their head ("away" while their tab is hidden).

import * as THREE from 'three/webgpu';
import { loadCharacter } from '../engine/character.js';
import { createAppearance } from '../engine/appearance.js';

/**
 * @param {Object} o
 * @param {THREE.Scene} o.scene
 * @param {THREE.WebGPURenderer} o.renderer
 * @param {THREE.DirectionalLight} o.sun
 * @param {Function} o.baseModel — ( base name ) → [ url, options ] (main: the creator's bases)
 * @param {Function} [o.onSlam] — ( x, z, yaw, pose, id ): one of them lands a jumping slash
 * @param {Function} [o.onPunch] — ( x, z, yaw, act, hero, id ): one of them throws a punch or swings (as their moves come in)
 * @param {boolean} [o.toon]
 */
export function createAvatars( { scene, renderer, sun, baseModel, toon = true, onPunch = null, onSlam = null, reachOf = null } ) {

	const avatars = new Map(); // id → { hero, base, look, loading, tag, proxy }
	const tags = document.createElement( 'div' );
	tags.id = 'tags';
	document.body.appendChild( tags );
	const v = new THREE.Vector3();

	async function load( id, look ) {

		const a = avatars.get( id );
		a.loading = true;
		const base = look?.base ?? 'girl';
		const [ url, opts ] = baseModel( base );
		const hero = await loadCharacter( url, renderer, { light: sun, toon, ...opts } ).catch( ( e ) => { console.warn( 'avatar:', e ); return null; } );
		a.loading = false;
		if ( ! avatars.has( id ) ) { hero?.dispose(); return; } // (left meanwhile)
		a.hero?.dispose();
		a.hero = hero;
		a.base = base;
		if ( ! hero ) return;
		a.appearance = createAppearance( hero );
		if ( look ) a.appearance.apply( look );
		hero.setFirstPerson( false );
		scene.add( hero.object );

	}

	function sync( players ) {

		for ( const [ id, p ] of players ) {

			let a = avatars.get( id );
			if ( ! a ) {

				const tag = document.createElement( 'div' );
				tag.className = 'tag';
				tags.appendChild( tag );
				a = { hero: null, base: null, look: null, loading: false, tag, proxy: { x: 0, y: 0, z: 0, act: {}, keys: new Set() } };
				avatars.set( id, a );

			}

			// a new body, or a new look on the same one
			const base = p.look?.base ?? 'girl';
			if ( ! a.loading && a.base !== base ) { a.look = p.look; load( id, p.look ); }
			else if ( a.hero && p.look && p.look !== a.look ) { a.look = p.look; a.appearance?.apply( p.look ); }

		}

		for ( const [ id, a ] of avatars ) if ( ! players.has( id ) ) { a.hero?.dispose(); a.tag.remove(); avatars.delete( id ); }

	}

	/** each frame: their poses (coop.players: interpolated), the tags placed over their heads */
	function update( dt, players, camera, width, height ) {

		sync( players );
		for ( const [ id, a ] of avatars ) {

			const p = players.get( id );
			if ( ! a.hero || ! p?.pose ) { a.tag.hidden = true; continue; }
			const P = p.pose, X = a.proxy;
			X.x = P.x; X.y = P.y; X.z = P.z;
			X.fly = !! P.fly; X.swim = !! P.swim; X.onGround = P.g !== 0; X.crouchK = P.ck ?? 0;
			// their punch and roll clocks come with each update (several frames apart): run on here between them, so
			// the moves play smoothly; a new one (its clock behind ours) starts over
			const A = P.act ?? {}, L = a.clock ??= { punch: - 1, roll: 0 };
			if ( A.punch >= 0 ) {

				const fresh = L.punch < 0 || A.punch < L.punch - 0.15;
				L.punch = fresh ? A.punch : Math.min( Math.max( L.punch + dt, A.punch ), A.punchT );
				if ( fresh ) onPunch?.( P.x, P.z, a.hero.yaw, A, a.hero, id ); // (a punch or swing of theirs starting: game.js)

			} else L.punch = - 1;
			if ( A.roll > 0 ) { L.roll = L.roll <= 0 || A.roll > L.roll + 0.15 ? A.roll : Math.max( Math.min( L.roll - dt, A.roll ), 1e-3 ); } else L.roll = 0;
			// (their jumping slash: its clip time, run on at the rate they send; its slam, when their count of them moves)
			if ( A.plunge >= 0 ) { L.plunge = L.plunge >= 0 && Math.abs( L.plunge - A.plunge ) < 0.3 ? Math.min( Math.max( L.plunge + dt * ( A.plRate ?? 0 ), A.plunge ), A.plunge + 0.3 ) : A.plunge; } else L.plunge = - 1;
			if ( L.slam !== undefined && A.slam !== undefined && A.slam !== L.slam ) onSlam?.( P.x, P.z, a.hero.yaw, P, id );
			L.slam = A.slam;
			// (hit: their flinch, its clock run on here too)
			if ( A.hit >= 0 ) L.hit = L.hit >= 0 && L.hit <= A.hit + 0.3 && L.hit >= A.hit - 0.3 ? L.hit + dt : A.hit; else L.hit = - 1;
			// (their pull over the top when climbing: its clock run on here too, at the rate it plays: game.js CLIMB.topRate)
			if ( A.climb === 2 ) L.climbT = L.climbT !== undefined && L.climbT >= 0 && Math.abs( L.climbT - A.climbT ) < 0.4 ? Math.max( L.climbT + dt * 2.4, A.climbT ) : A.climbT; else L.climbT = - 1;
			X.act = { ...A, punch: L.punch, roll: L.roll, hit: L.hit, plunge: L.plunge, climbT: A.climb === 2 ? L.climbT : 0 };
			a.hero.update( dt, X, { face: P.yaw, aim: !! P.aim, reach: reachOf?.( P ) ?? null } ); // (reach: an arm out to what they hold)

			v.set( P.x, P.y + a.hero.eyeHeight + 0.35, P.z ).project( camera );
			const show = v.z < 1 && Math.abs( v.x ) < 1.1 && Math.abs( v.y ) < 1.1;
			a.tag.hidden = ! show;
			if ( show ) {

				a.tag.style.transform = `translate(-50%, -100%) translate(${ ( v.x * 0.5 + 0.5 ) * width }px, ${ ( 0.5 - v.y * 0.5 ) * height }px)`;
				const text = p.name + ( p.away ? ' · away' : '' );
				if ( a.tag.textContent !== text ) a.tag.textContent = text;
				a.tag.classList.toggle( 'away', p.away );
				a.tag.classList.toggle( 'talking', !! p.talking );

			}

		}

	}

	return { update, get count() { return avatars.size; }, avatars };

}

// my pose for the others: where I am, the way my body faces, and the moves in progress (enough for their copy of
// character.js to animate me as I am); power: what my attributes make my blows and spells (progress.js stats: PvP)
export function poseOf( player, hero, aim, power = null ) {

	const a = player.act;
	return {
		x: + player.x.toFixed( 3 ), y: + player.y.toFixed( 3 ), z: + player.z.toFixed( 3 ),
		yaw: + ( hero ? hero.yaw : player.yaw + Math.PI ).toFixed( 3 ),
		g: player.onGround ? 1 : 0, fly: player.fly ? 1 : 0, swim: player.swim ? 1 : 0, ck: + player.crouchK.toFixed( 2 ), aim: aim ? 1 : 0,
		act: { crouch: a.crouch, ice: a.ice ? [ + a.ice[ 0 ].toFixed( 2 ), + a.ice[ 1 ].toFixed( 2 ) ] : null, roll: + a.roll.toFixed( 3 ), rollT: a.rollT, punch: + a.punch.toFixed( 3 ), punchT: + a.punchT.toFixed( 3 ), side: a.side, block: a.block,
			weapon: a.weapon, combo: a.combo, hit: + a.hit.toFixed( 3 ), plunge: + a.plunge.toFixed( 3 ), plRate: + a.plRate.toFixed( 2 ), slam: a.slam,
			climb: a.climb, climbPitch: + a.climbPitch.toFixed( 3 ), climbT: + a.climbT.toFixed( 3 ), down: + ( a.down ?? 0 ).toFixed( 2 ), downT: + ( a.downT ?? 0 ).toFixed( 2 ), dieV: a.dieV ?? 0, sit: a.sit ?? 0, sitT: + ( a.sitT ?? 0 ).toFixed( 2 ), sleep: a.sleep ?? 0, at: a.at ?? null, skill: a.skill || '', sat: a.sat ?? null, blink: a.blink ?? 0, tk: a.tk ?? 0, tkTo: a.tkTo ?? null, tkFn: a.tkFn ?? 0, tkFid: a.tkFid ?? null, tkFv: a.tkFv ?? null, orb: a.orb ?? 0, pw: + ( power?.melee ?? 1 ).toFixed( 2 ), sp: + ( power?.spell ?? 1 ).toFixed( 2 ) }
	};

}
