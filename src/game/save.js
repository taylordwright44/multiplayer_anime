// Saves, in the browser's Origin Private File System (OPFS: navigator.storage.getDirectory — files only this site
// can see, kept until the browser's site data is cleared). Saves by slot (a world's own name for its files: a new one
// for each world started — several may share a seed; the saves from before slots had the seed as their slot):
//   saves/world-<slot>.json    the world as its owner (the host, or solo) left it: its name and seed, the clock, the
//                              buildings, the trees and rocks still cut (with how long until they grow back) — game.js
//                              and worldstate.js
//   saves/player-<slot>.json   me in that world: what I carry, where I stood. Every player keeps their own, on their
//                              own machine (a guest's under the host's seed)
// Written whole each time (a temporary file renamed over the old one where the browser can, so a save cut off half
// way never leaves a broken file). Where OPFS can't be written from the page (older Safari), localStorage instead.
//
//   const saves = createSaves()
//   await saves.read( name ) → object | null      await saves.write( name, object )      await saves.remove( name )
//   await saves.list() → [ { slot, name, seed, size, savedAt, day, pieces } ]  (size: m, 8192 for saves made before sizes)  (the worlds saved here, newest first)
//   await saves.rename( slot, name )    await saves.removeWorld( slot ) (its world and player files)
//   newSlot() → a slot for a new world

import { GAME_ID } from './name.js';

const DIR = 'saves';
const LS = `${ GAME_ID }.save.`;
export const newSlot = () => 'w' + Date.now().toString( 36 ) + Math.floor( Math.random() * 1296 ).toString( 36 );
export const SLOT_RE = /^[\w-]{1,40}$/;

export function createSaves() {

	let dir = null;
	const opfs = async () => {

		if ( dir ) return dir;
		if ( ! navigator.storage?.getDirectory ) return null;
		try {

			const root = await navigator.storage.getDirectory();
			dir = await root.getDirectoryHandle( DIR, { create: true } );
			navigator.storage.persist?.().catch( () => {} ); // (asks the browser not to clear it under storage pressure)
			return dir;

		} catch { return null; }

	};
	const canWrite = async () => { const d = await opfs(); return !! d && typeof FileSystemFileHandle !== 'undefined' && 'createWritable' in FileSystemFileHandle.prototype; };

	const read = async ( name ) => {

		try {

			const d = await opfs();
			if ( d ) {

				// (the file, or — cut off between taking the old one away and renaming the new one — the new one)
				for ( const ext of [ '.json', '.tmp' ] ) {

					try { const f = await ( await d.getFileHandle( name + ext ) ).getFile(); return JSON.parse( await f.text() ); } catch ( e ) { if ( e?.name !== 'NotFoundError' ) console.warn( 'save: reading', name + ext, e ); }

				}

			}
			const ls = localStorage.getItem( LS + name );
			return ls ? JSON.parse( ls ) : null;

		} catch ( e ) { console.warn( 'save: reading', name, e ); return null; }

	};

	let queue = Promise.resolve();
	const write = ( name, data ) => ( queue = queue.then( async () => {

		const text = JSON.stringify( data );
		try {

			if ( await canWrite() ) {

				const d = await opfs(), tmp = await d.getFileHandle( name + '.tmp', { create: true } ), w = await tmp.createWritable();
				await w.write( text );
				await w.close();
				// (renamed over the old file where move() exists; else written again in place)
				if ( typeof tmp.move === 'function' ) { try { await d.removeEntry( name + '.json' ); } catch { /* none yet */ } await tmp.move( name + '.json' ); }
				else { const f = await d.getFileHandle( name + '.json', { create: true } ), w2 = await f.createWritable(); await w2.write( text ); await w2.close(); await d.removeEntry( name + '.tmp' ); }
				return true;

			}
			localStorage.setItem( LS + name, text );
			return true;

		} catch ( e ) { console.warn( 'save: writing', name, e ); return false; }

	} ) );

	const remove = async ( name ) => {

		try { const d = await opfs(); if ( d ) for ( const ext of [ '.json', '.tmp' ] ) await d.removeEntry( name + ext ).catch( () => {} ); } catch { /* gone */ }
		try { localStorage.removeItem( LS + name ); } catch { /* none */ }

	};

	const list = async () => {

		const out = new Map();
		try {

			const d = await opfs();
			if ( d ) for await ( const [ n ] of d.entries() ) { const m = /^world-([\w-]+)\.json$/.exec( n ); if ( m ) out.set( m[ 1 ], null ); }

		} catch { /* none */ }
		try { for ( let i = 0; i < localStorage.length; i ++ ) { const k = localStorage.key( i ); if ( k?.startsWith( LS + 'world-' ) ) out.set( k.slice( LS.length + 6 ), null ); } } catch { /* none */ }
		const worlds = [];
		for ( const slot of out.keys() ) {

			const w = await read( 'world-' + slot );
			if ( ! w ) continue;
			const seed = Number.isFinite( w.seed ) ? w.seed : + slot;
			worlds.push( { slot, seed, size: Number.isFinite( w.size ) ? w.size : 8192, name: w.name || `World ${ seed }`, savedAt: w.savedAt ?? 0, day: ( w.clock?.day ?? 0 ) + 1, pieces: w.ws?.pieces?.length ?? 0 } );

		}
		return worlds.sort( ( a, b ) => b.savedAt - a.savedAt );

	};
	const rename = async ( slot, name ) => {

		const w = await read( 'world-' + slot );
		if ( ! w ) return false;
		w.name = String( name ).trim().slice( 0, 40 ) || w.name;
		return write( 'world-' + slot, w );

	};
	const removeWorld = async ( slot ) => { await queue; await remove( 'world-' + slot ); await remove( 'player-' + slot ); };

	return { read, write, remove, list, rename, removeWorld };

}
