// The northern lights' strength, no three.js (aurora.js draws them): the same on every machine from the seed and clock.

const sm = ( a, b, x ) => { const t = Math.min( 1, Math.max( 0, ( x - a ) / ( b - a ) ) ); return t * t * ( 3 - 2 * t ); };

/**
 * 0 (none) … 1. They come once it's truly dark, some nights faint and some blazing.
 * @param {{ seed: number, day: number, hour: number, sunY: number, dark?: number }} o — sunY: the sun's height (sine);
 *   dark: how bad the weather is (0 … ~0.8)
 */
export function auroraAt( { seed, day, hour, sunY, dark = 0 } ) {

	const night = Math.floor( day + ( hour - 12 ) / 24 ); // (turns over at noon, not in the middle of a night)
	const r = Math.abs( Math.sin( ( seed % 9973 ) * 12.9898 + night * 78.233 ) * 43758.5453 ) % 1;
	return ( 0.45 + 0.55 * r ) * ( 1 - sm( - 0.35, - 0.1, sunY ) ) * ( 1 - sm( 0.15, 0.6, dark ) );

}
