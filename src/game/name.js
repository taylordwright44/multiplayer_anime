// The game's name: shown on the title screen, in the game menu and the browser tab. GAME_ID keeps this game's saved
// data (player name, look, settings) apart from other games on the same site; NETLIB_ID keeps its online lobbies
// apart. Change all three for a new game.
export const GAME_NAME = 'Untitled Game';
export const GAME_ID = 'untitled-game';
// Netlib's game id (transport.js): players are matched by it, lobby codes are per game. A new game: a new UUID
// (crypto.randomUUID() in the browser console)
export const NETLIB_ID = 'f4c1a2d6-3b7e-4c59-9d0a-6e2b8c71a3f5';

// a saved value under this game's id (read: falling back to the starter's old 'cel-coop' keys, so nothing saved
// before the rename is lost)
export const saved = ( key ) => { try { return localStorage.getItem( `${ GAME_ID }.${ key }` ) ?? localStorage.getItem( `cel-coop.${ key }` ); } catch { return null; } };
export const save = ( key, value ) => { try { localStorage.setItem( `${ GAME_ID }.${ key }`, value ); } catch { /* private mode: for this visit only */ } };
