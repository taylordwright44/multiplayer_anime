// Lock-on (Q), as in Elden Ring: the camera keeps the target in view and the character faces it (stepping aside or
// back round it: the strafes and the backward run), until Q again or it's too far. Targets: other players and the
// training dummies (game.js gives them each frame as { key, pos }). A quick sideways flick of the mouse moves the lock
// to the next target that side. Q with nothing to lock onto turns the camera behind the character.

import * as THREE from 'three/webgpu';

const RANGE = 25, KEEP = 30; // (m: to lock on; to stay locked)
const CONE = 1.2; // (rad off the camera's forward a target may be, to lock onto it)
const FLICK = 140, FLICK_TIME = 0.25; // (px of sideways mouse within s: a switch)

export function createLockOn( camera ) {

	let target = null; // (its key)
	let flick = 0, flickT = 0;
	const v = new THREE.Vector3(), fwd = new THREE.Vector3();

	// the marker on the target: a small ring
	const el = document.createElement( 'div' );
	el.id = 'lockon';
	el.style.cssText = 'position:fixed;left:0;top:0;width:18px;height:18px;margin:-9px 0 0 -9px;border:2px solid #fff;border-radius:50%;' +
		'box-shadow:0 0 0 1px rgba(0,0,0,.45),inset 0 0 0 1px rgba(0,0,0,.35);pointer-events:none;z-index:5;display:none';
	const dot = document.createElement( 'div' );
	dot.style.cssText = 'position:absolute;left:50%;top:50%;width:4px;height:4px;margin:-2px 0 0 -2px;background:#fff;border-radius:50%';
	el.append( dot );
	document.body.append( el );

	const find = ( targets, key ) => targets.find( ( t ) => t.key === key ) ?? null;

	/** the best target to lock onto from `from` (the player): near the middle of the view, near */
	function pick( targets, from ) {

		camera.getWorldDirection( fwd );
		let best = null, bs = Infinity;
		for ( const t of targets ) {

			v.subVectors( t.pos, from );
			const d = v.length();
			if ( d > RANGE || d < 0.3 ) continue;
			const a = Math.acos( THREE.MathUtils.clamp( ( v.x * fwd.x + v.z * fwd.z ) / ( Math.hypot( v.x, v.z ) * Math.hypot( fwd.x, fwd.z ) || 1 ), - 1, 1 ) );
			if ( a > CONE ) continue;
			const score = a * 4 + d / RANGE; // (the middle of the view first, then the nearest)
			if ( score < bs ) { bs = score; best = t; }

		}
		return best;

	}

	return {

		get target() { return target; },

		/** Q: lock onto the best target, or let go. Returns the new target's key, or null */
		toggle( targets, from ) {

			if ( target ) { target = null; return null; }
			target = pick( targets, from )?.key ?? null;
			return target;

		},

		/** sideways mouse while locked (px): a quick flick moves the lock to the next target that side */
		look( dx, targets, dt = 0 ) {

			if ( ! target ) return;
			flick += dx; flickT = FLICK_TIME;
			if ( Math.abs( flick ) < FLICK ) return;
			const side = Math.sign( flick );
			flick = 0;
			const cur = find( targets, target );
			if ( ! cur ) return;
			const sx = ( p ) => v.copy( p ).project( camera ).x;
			const x0 = sx( cur.pos );
			let best = null, bd = Infinity;
			for ( const t of targets ) {

				if ( t.key === target || v.copy( t.pos ).project( camera ).z > 1 ) continue;
				const dxs = ( sx( t.pos ) - x0 ) * side;
				if ( dxs > 0.02 && dxs < bd && t.pos.distanceTo( cur.pos ) < RANGE * 1.5 ) { bd = dxs; best = t; }

			}
			if ( best ) target = best.key;

		},

		/** each frame: drop a target that's gone or too far; place the marker. Returns the target ({ key, pos }) or null */
		update( dt, targets, from, width, height ) {

			if ( ( flickT -= dt ) <= 0 ) flick = 0;
			let t = target ? find( targets, target ) : null;
			if ( target && ( ! t || t.pos.distanceTo( from ) > KEEP ) ) { target = null; t = null; }
			if ( t ) {

				v.copy( t.pos ).project( camera );
				const on = v.z < 1 && Math.abs( v.x ) < 1.2 && Math.abs( v.y ) < 1.2;
				el.style.display = on ? 'block' : 'none';
				if ( on ) el.style.transform = `translate(${ ( v.x * 0.5 + 0.5 ) * width }px, ${ ( 0.5 - v.y * 0.5 ) * height }px)`;

			} else el.style.display = 'none';
			return t;

		},

		release() { target = null; el.style.display = 'none'; }

	};

}
