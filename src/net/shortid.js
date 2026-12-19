// A player's short ID (4 letters and digits, no 0/O or 1/I to mix up): shown in the Players page, typed in chat
// commands (!give wood 50 X5S6). The same on every machine, from the session's id for the player.
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function shortId( id ) {

	let h = 2166136261;
	for ( const c of String( id ) ) { h ^= c.charCodeAt( 0 ); h = Math.imul( h, 16777619 ); }
	let s = '';
	for ( let i = 0; i < 4; i ++ ) { s += ABC[ ( h >>> 0 ) % 32 ]; h = Math.imul( h ^ ( h >>> 13 ), 0x5bd1e995 ); }
	return s;

}
