// The northern lights' strength (engine/aurora-night.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auroraAt } from '../src/engine/aurora-night.js';

test( 'northern lights: only in the dark, not in bad weather, one strength a night, nights differ', () => {

	const at = ( o ) => auroraAt( { seed: 7, day: 3, hour: 23, sunY: - 0.7, ...o } );
	assert.equal( at( { hour: 13, sunY: 0.9 } ), 0 );
	assert.equal( at( { hour: 19, sunY: - 0.06 } ), 0 );
	assert.equal( at( { dark: 0.8 } ), 0 );
	assert.ok( at( {} ) >= 0.45 && at( {} ) <= 1 );
	assert.equal( at( { hour: 23.99 } ), at( { day: 4, hour: 0.01 } ), 'no jump at midnight' );
	const nights = Array.from( { length: 30 }, ( _, day ) => at( { day } ) );
	assert.ok( Math.max( ...nights ) - Math.min( ...nights ) > 0.35 );

} );
