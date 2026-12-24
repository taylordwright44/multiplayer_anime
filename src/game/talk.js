// What the villages' people say, and the panel they say it in (F: talk, F again: go on; 1, 2: a trader's deals).
//
//   linesFor( person, { hour, day, weather, cold, village, villages, name } ) → [ 'what they say', … ]   no DOM, no chance:
//                       the same person says the same all through one hour
//   DEALS               a trader's: [ { give: { item: n }, get: { item: n } } ]
//   const panel = createTalk( { inv, onClose } );  panel.open( person, lines ) / next() / deal( i ) / close(), panel.person

import { ITEMS } from './inventory.js';
import { cellRandom } from '../engine/scatter.js';

export const DEALS = [ { give: { log: 10 }, get: { stone: 6 } }, { give: { stone: 10 }, get: { log: 6 } } ];

const HELLO = { dawn: [ 'You\'re up early!', 'Morning! The kettle\'s barely warm.' ], day: [ 'Good day to you!', 'Hello there!', 'Well met, traveller.' ], dusk: [ 'Good evening!', 'Long day, wasn\'t it?', 'Evening! Nearly time to go in.' ] };
const WORK = {
	farmer: [ 'If the hay\'s in before the rain, I sleep well.', 'The slimes leave the hay alone. It\'s me they don\'t like.' ],
	carpenter: [ 'A roof wants a wall under its low edge. Remember that and it\'ll never fall on you.', 'Pull out a wall and see what comes down with it. Best not, though.' ],
	baker: [ 'Up before the sun, every day. Someone has to be.', 'The whole square smells of bread by seven.' ],
	weaver: [ 'Every banner here came off my loom.', 'Red thread\'s the hardest to come by.' ],
	shepherd: [ 'I had the flock around here somewhere…', 'You get to know every hill, with sheep.' ],
	gardener: [ 'A pot by the door makes a house a home.', 'Flowers grow anywhere, if nobody builds on them.' ],
	potter: [ 'The clay here is the best there is. Red as the cliffs.', 'A crack in a pot? That one was for the cactus anyway.' ],
	'water-carrier': [ 'Everyone\'s my friend at noon.', 'The well\'s deep here. You can hear the bucket think.' ],
	stonecutter: [ 'A greatsword breaks rock far quicker than fists. I tried both.', 'Sandstone keeps the heat out and the cool in.' ],
	'spice grower': [ 'Smell that? No? Come back at supper.', 'Not much rain here. The peppers like it that way.' ],
	trapper: [ 'Snow tells you who went by. You\'ve got heavy feet.', 'The pale slimes hit harder than the green ones. Mind them.' ],
	woodcutter: [ 'A tree\'s back in a few minutes if you don\'t build where it stood.', 'Pine burns quick. Stack plenty.' ],
	'ice carver': [ 'The lanterns are mine. They glow all night and never melt.', 'Ice walls look cold, but it\'s snug inside.' ],
	furrier: [ 'You\'ll want a hat, up here.', 'A good fur by the bed, and you\'ll never want to get up.' ],
	'sled maker': [ 'Downhill\'s easy. It\'s the uphill nobody pays for.', 'Runners of birch, always.' ],
	fisher: [ 'They were biting this morning. Not me, for once.', 'Dry them two days, turn them once.' ],
	boatwright: [ 'She\'ll float. Probably. Don\'t ask about the last one.', 'Tar, rope and patience.' ],
	'net mender': [ 'One hole and you\'ve caught nothing but the sea.', 'I could do this knot asleep. I think I have.' ],
	diver: [ 'It drops away fast past the shallows. Dark down there.', 'You find all sorts on the bottom. Mostly my hat.' ],
	crabber: [ 'Never put your hand in the pot first.', 'The best crabs come in at dusk.' ],
	elder: [ 'I remember when there was only the well.', 'Sit a while. Nothing here is in a hurry.' ],
	child: [ 'Bet you can\'t catch me!', 'I saw a slime THIS big!', 'Are those real swords?', 'I\'m not supposed to talk to travellers. Hello!' ],
	trader: [ 'Wood for stone, stone for wood. Fair\'s fair.', 'Have a look, no charge for looking.' ]
};
const LAND = { meadow: [ 'Quiet place, this. We like it.', 'Wind\'s sweet when it comes over the grass.' ], desert: [ 'Keep to the shade cloths at midday.', 'The rock glows at sunset. You should stay for it.' ], snow: [ 'It never quite thaws here. You get used to it.', 'The children build them faster than they melt. Snowmen, I mean.' ], beach: [ 'You can hear the sea from every bed in the place.', 'Mind the crab pots.' ] };
LAND.peak = [ 'Not many come up this far.', 'On a clear day you can see all the way to the sea.' ];
const DIRS = [ 'north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west' ];
/** which way ( x, z ) is from ( x0, z0 ): the map's north is −z, its east +x */
export const towards = ( x0, z0, x, z ) => DIRS[ ( Math.round( Math.atan2( x - x0, z0 - z ) / ( Math.PI / 4 ) ) + 8 ) % 8 ];
export const howFar = ( d ) => ( d < 950 ? `${ Math.round( d / 100 ) * 100 } metres` : `${ ( Math.round( d / 500 ) / 2 ).toString().replace( '.5', '½' ).replace( /^0/, '' ) } kilometre${ d < 1250 ? '' : 's' }` );
const GOODS = { meadow: 'plastered houses', desert: 'clay houses', snow: 'log houses under the snow', beach: 'shanties by the water', peak: 'cabins up on the mountain' };

export function linesFor( person, { hour = 12, day = 0, weather = null, village, villages = [] } ) {

	const rnd = cellRandom( person.seed ).at( 5, day, Math.floor( hour ) ), pick = ( l ) => l[ Math.floor( rnd() * l.length ) % l.length ], kid = person.role === 'child';
	const out = [ kid ? pick( WORK.child ) : pick( hour < 8 ? HELLO.dawn : hour < 17 ? HELLO.day : HELLO.dusk ) ];
	if ( ! kid ) out.push( pick( WORK[ person.role ] ?? LAND.meadow ) );
	const extra = [];
	if ( weather ) extra.push( ...( { rain: [ 'Wet enough for you?', 'Good for the wells, at least.' ], snow: [ 'More snow. Of course.', 'Fresh snow! Lovely, till you shovel it.' ], storm: [ 'You shouldn\'t be out in this. Nor should I.' ], clear: [] }[ weather ] ?? [] ) );
	if ( hour >= 18 ) extra.push( 'More slimes about after dark. A bed by the fire\'s the place to be.' );
	extra.push( ...( LAND[ village.look ] ?? [] ) );
	out.push( pick( extra.length ? extra : LAND.meadow ) );
	// the way to the next place: one of the three nearest
	const others = villages.filter( ( v ) => v !== village ).map( ( v ) => ( { v, d: Math.hypot( v.x - village.x, v.z - village.z ) } ) ).sort( ( a, b ) => a.d - b.d ).slice( 0, 3 );
	if ( others.length && ! kid ) { const { v, d } = pick( others ); out.push( `${ v.name } is about ${ howFar( d ) } ${ towards( village.x, village.z, v.x, v.z ) } of here: ${ GOODS[ v.look ] ?? 'a fine place' }.` ); }
	return out;

}

const css = `
#talk { position: fixed; left: 50%; bottom: 17%; transform: translateX(-50%); z-index: 7; width: min(520px, calc(100vw - 24px)); box-sizing: border-box; padding: 13px 18px 12px; color: #fffdf4;
	background: rgba(22, 32, 40, .92); border: 1px solid rgba(255,255,255,.2); border-radius: 14px; font: 16px/1.45 system-ui, sans-serif; box-shadow: 0 12px 34px rgba(0,0,0,.4); user-select: none; -webkit-user-select: none; }
#talk[hidden] { display: none; }
#talk .who { font-weight: 700; color: #ffd25a; } #talk .who small { font: 500 13px system-ui, sans-serif; color: rgba(255,253,244,.65); margin-left: 7px; }
#talk .deals { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 9px; }
#talk button { font: 600 14px system-ui, sans-serif; color: #fffdf4; background: rgba(255,255,255,.09); border: 1px solid rgba(255,255,255,.22); border-radius: 9px; padding: 7px 11px; cursor: pointer; }
#talk button:hover { border-color: #ffd25a; } #talk button.short { opacity: .5; }
#talk kbd { display: inline-block; min-width: 18px; text-align: center; margin-right: 6px; padding: 1px 5px; border-radius: 5px; background: #ffd25a; color: #1b2a33; font: 700 12px system-ui, sans-serif; }
#talk .go { margin-top: 9px; font-size: 13px; color: rgba(255,253,244,.65); text-align: right; }`;

export function createTalk( { inv, touch = false, onClose = () => {} } ) {

	const el = Object.assign( document.createElement( 'div' ), { id: 'talk', hidden: true } ), style = document.createElement( 'style' );
	style.textContent = css;
	document.head.append( style ); document.body.append( el );
	for ( const t of [ 'pointerdown', 'mousedown' ] ) el.addEventListener( t, ( e ) => e.stopPropagation() );
	const T = { person: null };
	let lines = [], at = 0;
	const text = ( c, t, tag = 'div' ) => { const d = document.createElement( tag ); d.className = c; d.textContent = t; return d; };
	const amount = ( o ) => Object.entries( o ).map( ( [ k, n ] ) => `${ n } ${ ITEMS[ k ].icon }` ).join( ' ' );
	const render = () => {

		el.hidden = ! T.person;
		if ( ! T.person ) return;
		const who = text( 'who', T.person.name );
		who.append( text( '', T.person.role, 'small' ) );
		el.replaceChildren( who, text( 'says', lines[ at ] ) );
		if ( T.person.shop ) {

			const row = text( 'deals', '' );
			DEALS.forEach( ( D, i ) => { const b = text( inv.has( D.give ) ? '' : 'short', `${ amount( D.give ) } → ${ amount( D.get ) }`, 'button' ); if ( ! touch ) b.prepend( text( '', String( i + 1 ), 'kbd' ) ); b.onclick = ( e ) => { e.stopPropagation(); T.deal( i ); }; row.append( b ); } );
			el.append( row );

		}
		const go = text( 'go', at < lines.length - 1 ? 'Go on' : 'Goodbye' );
		if ( ! touch ) go.prepend( text( '', 'F', 'kbd' ) );
		go.style.cursor = 'pointer'; go.onclick = ( e ) => { e.stopPropagation(); T.next(); };
		el.append( go );

	};
	T.open = ( person, l ) => { T.person = person; lines = [ ...l ]; at = 0; render(); };
	T.next = () => { if ( ++ at >= lines.length ) T.close(); else render(); };
	T.close = () => { if ( ! T.person ) return; T.person = null; render(); onClose(); };
	T.deal = ( i ) => {

		const D = DEALS[ i ];
		if ( ! T.person?.shop || ! D ) return false;
		const ok = inv.take( D.give );
		if ( ok ) for ( const [ k, n ] of Object.entries( D.get ) ) inv.add( k, n );
		lines[ at ] = ok ? 'A pleasure. Anything else?' : `Come back with ${ amount( D.give ) } and we'll talk.`;
		render();
		return ok;

	};
	return T;

}
