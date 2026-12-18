// The player's settings, kept in the browser (localStorage), under the same names as the URL's options (game.js reads
// them all through one URLSearchParams): what's in the address wins over what's saved, so tests and links still
// choose. Saved values are strings, as URL values are.
//
//   loadParams()          URLSearchParams: saved settings, then the URL's on top
//   saveSetting( k, v )   keep one (v null: forget it)
//   clearSettings()

import { saved, save } from './name.js';

const read = () => { try { return JSON.parse( saved( 'settings' ) ) ?? {}; } catch { return {}; } };
const write = ( s ) => save( 'settings', JSON.stringify( s ) );

export function loadParams() {

	const q = new URLSearchParams();
	for ( const [ k, v ] of Object.entries( read() ) ) q.set( k, v );
	for ( const [ k, v ] of new URLSearchParams( location.search ) ) q.set( k, v );
	return q;

}

export function saveSetting( k, v ) {

	const s = read();
	if ( v === null || v === undefined ) delete s[ k ]; else s[ k ] = String( v );
	write( s );

}

export const clearSettings = () => write( {} );
