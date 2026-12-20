// The weapon wheel: E held opens it (the world goes on under it: it's shared), the mouse
// points at a weapon (its movement, the pointer being captured: a pick by direction from the middle), letting go of
// E takes it up. A tap of E with no pointing: the next weapon. (Keys 1–4 and the touch button: game.js)

import { WEAPONS } from '../engine/weapons.js';

const ICONS = { fists: '✊', sword: '🗡️', greatsword: '⚔️', magic: '🔮' };
const NAMES = { fists: 'Fists', sword: 'Sword & shield', greatsword: 'Greatsword', magic: 'Magic' };
const PICK = 40; // (px of mouse movement before a direction counts)

export function createWheel( { onPick } ) {

	const el = document.createElement( 'div' );
	el.id = 'wheel';
	el.hidden = true;
	const R = 110, items = WEAPONS.map( ( w, i ) => {

		const a = - Math.PI / 2 + i * Math.PI * 2 / WEAPONS.length; // (the first at the top, the rest clockwise)
		const it = document.createElement( 'div' );
		it.className = 'item';
		it.style.left = `calc(50% + ${ Math.cos( a ) * R }px)`; it.style.top = `calc(50% + ${ Math.sin( a ) * R }px)`;
		it.innerHTML = `<span class="icon">${ ICONS[ w ] }</span><span class="name">${ NAMES[ w ] }</span><kbd>${ i + 1 }</kbd>`;
		el.append( it );
		return { w, a, it };

	} );
	document.body.append( el );

	let open = false, x = 0, y = 0, sel = null, current = 'fists';
	const show = () => { for ( const i of items ) { i.it.classList.toggle( 'sel', i.w === ( sel ?? current ) ); i.it.classList.toggle( 'current', i.w === current ); } };

	return {
		get open() { return open; },
		set current( w ) { current = w; show(); },
		/** E down */
		show() { if ( open ) return; open = true; x = y = 0; sel = null; el.hidden = false; show(); },
		/** the mouse moving while open (captured: its movement) */
		move( dx, dy ) {

			x += dx; y += dy;
			const l = Math.hypot( x, y );
			if ( l > 160 ) { x *= 160 / l; y *= 160 / l; } // (so turning back doesn't take a long way)
			if ( l < PICK ) return;
			const a = Math.atan2( y, x );
			let best = null, bd = Infinity;
			for ( const i of items ) { const d = Math.abs( Math.atan2( Math.sin( a - i.a ), Math.cos( a - i.a ) ) ); if ( d < bd ) { bd = d; best = i; } }
			sel = best.w; show();

		},
		/** E up: the weapon picked (or with no pointing, the next one) */
		hide() {

			if ( ! open ) return;
			open = false; el.hidden = true;
			onPick( sel ?? WEAPONS[ ( WEAPONS.indexOf( current ) + 1 ) % WEAPONS.length ] );

		},
		cancel() { open = false; el.hidden = true; }
	};

}
