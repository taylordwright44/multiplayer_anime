// The decorations (building.js: rug … woodpile) as drawn, and the light they give.
//   decorParts( merge ) → { type: [ { geo, mat: 'decor' } ] }   for build-view.js: one mesh a kind, whatever it's made
//        of — its colours are in the geometry: 'tint' ( r, g, b, glow: 0; 1 a lantern's glass, lit at night; 2 a fire )
//   createLamps( scene ) → { update( dt, { layout, x, y, z, night } ) }   a few point lights (always there: adding one
//        would compile every material again), at the lamps and hearths nearest her, fading as they change place

import * as THREE from 'three/webgpu';
import { PIECES, toWorld } from './building.js';

const WOOD = 0x8a5f38, DARK = 0x5e3d24, STONE = 0x9a9486, DSTONE = 0x6d685e, IRON = 0x3a3a40, CREAM = 0xeee4d0, RED = 0xa8403a, BLUE = 0x4a6fa5, GOLD = 0xd9a441, GREEN = 0x5d8f45, GLASS = 0xffc26a, FIRE = 0xff8a30, HAY = 0xd8b45a, HAYD = 0xb08a3c,
	CLAY = 0xc06a3e, SAND = 0xdcb880, CACTUS = 0x5a9a4c, SNOWY = 0xf3f7fb, COAL = 0x26262c, ICE = 0xa9d8ee;

export function decorParts( merge ) {

	const c = new THREE.Color();
	const tinted = ( g, col, glow = 0 ) => {

		g.deleteAttribute( 'uv' );
		c.set( col );
		const n = g.attributes.position.count, a = new Float32Array( n * 4 );
		for ( let i = 0; i < n; i ++ ) a.set( [ c.r, c.g, c.b, glow ], i * 4 );
		g.setAttribute( 'tint', new THREE.BufferAttribute( a, 4 ) );
		return g;

	};
	const box = ( col, w, h, d, x, y, z, { rx = 0, ry = 0, rz = 0, glow = 0 } = {} ) => {

		const g = new THREE.BoxGeometry( w, h, d );
		if ( rx ) g.rotateX( rx );
		if ( rz ) g.rotateZ( rz );
		if ( ry ) g.rotateY( ry );
		return tinted( g.translate( x, y, z ), col, glow );

	};
	const tube = ( col, r0, r1, h, x, y, z, { n = 10, rx = 0, rz = 0, glow = 0 } = {} ) => {

		const g = new THREE.CylinderGeometry( r0, r1, h, n );
		if ( rx ) g.rotateX( rx );
		if ( rz ) g.rotateZ( rz );
		return tinted( g.translate( x, y, z ), col, glow );

	};
	const cone = ( col, r, h, x, y, z, o = {} ) => tube( col, 0.001, r, h, x, y, z, o );
	const ball = ( col, r, x, y, z, sy = 1 ) => tinted( new THREE.IcosahedronGeometry( r, 1 ).scale( 1, sy, 1 ).translate( x, y, z ), col );
	const both = ( f ) => [ - 1, 1 ].flatMap( f );
	// (indexed all, as the meshlet pipeline and merging want them)
	const one = ( list ) => {

		for ( const g of list ) if ( ! g.index ) g.setIndex( [ ...Array( g.attributes.position.count ).keys() ] );
		return [ { geo: merge( list ), mat: 'decor' } ];

	};
	const round = ( col, r, x, y, z ) => tinted( new THREE.IcosahedronGeometry( r, 2 ).translate( x, y, z ), col );
	// a clay pot, h high, r at its widest; a slatted crate; a slice of an umbrella (a angle, w how wide, r, from y0 up to y1)
	const pot = ( col, r, h, x, z ) => [ tube( col, r, r * 0.6, h * 0.5, x, h * 0.25, z ), tube( col, r * 0.5, r, h * 0.35, x, h * 0.675, z ), tube( col, r * 0.62, r * 0.5, h * 0.15, x, h * 0.925, z ), tube( 0x3a2418, r * 0.5, r * 0.5, 0.01, x, h * 1.0, z ) ];
	const crate = ( x, y, z, w, h, d ) => [ box( 0x5d4c3a, w * 0.9, h * 0.8, d * 0.9, x, y + h / 2, z ), ...[ - 1, 0, 1 ].map( ( k ) => box( WOOD, 0.05, h, d, x + k * ( w / 2 - 0.025 ), y + h / 2, z ) ), ...both( ( j ) => [ 0.1, 0.5, 0.9 ].map( ( v ) => box( 0xb59468, w, 0.05, 0.03, x, y + h * v, z + j * ( d / 2 - 0.01 ) ) ) ), ...[ - 1, 0, 1 ].map( ( k ) => box( 0xb59468, w, 0.03, 0.06, x, y + h - 0.01, z + k * ( d / 2 - 0.04 ) ) ) ];
	const wedge = ( col, a, w, r, y0, y1, x, z ) => {

		const A = [ x + Math.sin( a ) * r, y0, z + Math.cos( a ) * r ], B = [ x + Math.sin( a + w ) * r, y0, z + Math.cos( a + w ) * r ], T = [ x, y1, z ], t = 0.03, down = ( [ px, py, pz ] ) => [ px, py - t, pz ];
		const tri = ( ...v ) => v.flat(), q = ( p0, p1, p2, p3 ) => tri( p0, p1, p2, p0, p2, p3 );
		const g = new THREE.BufferGeometry();
		g.setAttribute( 'position', new THREE.Float32BufferAttribute( [ ...tri( T, A, B ), ...tri( down( T ), down( B ), down( A ) ), ...q( A, down( A ), down( B ), B ) ], 3 ) );
		g.setAttribute( 'uv', new THREE.Float32BufferAttribute( new Float32Array( 24 ), 2 ) );
		g.computeVertexNormals();
		return tinted( g, col );

	};
	// a lantern hanging from ( x, y, z ), its top there
	const lantern = ( x, y, z ) => [ cone( IRON, 0.13, 0.1, x, y - 0.07, z, { n: 6 } ), box( GLASS, 0.14, 0.18, 0.14, x, y - 0.21, z, { glow: 1 } ), box( IRON, 0.18, 0.03, 0.18, x, y - 0.31, z ),
		...both( ( i ) => both( ( j ) => box( IRON, 0.02, 0.18, 0.02, x + i * 0.075, y - 0.21, z + j * 0.075 ) ) ) ];

	return {
		rug: one( [ box( RED, 2.4, 0.02, 1.6, 0, 0.01, 0 ), box( CREAM, 2.1, 0.026, 1.3, 0, 0.013, 0 ), box( BLUE, 1.95, 0.032, 1.15, 0, 0.016, 0 ), box( GOLD, 0.5, 0.038, 0.5, 0, 0.019, 0, { ry: Math.PI / 4 } ),
			...both( ( i ) => box( RED, 0.3, 0.038, 0.3, i * 0.62, 0.019, 0, { ry: Math.PI / 4 } ) ), ...both( ( i ) => box( CREAM, 0.06, 0.015, 1.5, i * 1.23, 0.0075, 0 ) ) ] ),
		hearth: one( [ ...both( ( i ) => box( STONE, 0.36, 1.1, 0.66, i * 0.6, 0.55, 0 ) ), box( DSTONE, 0.9, 1.1, 0.14, 0, 0.55, - 0.26 ), box( DSTONE, 1.6, 0.1, 0.8, 0, 0.05, 0.05 ), box( STONE, 1.56, 0.3, 0.66, 0, 1.2, 0 ),
			box( DARK, 1.76, 0.1, 0.8, 0, 1.4, 0.03 ), box( DARK, 0.6, 0.12, 0.12, 0, 0.17, 0.02, { ry: 0.3 } ), box( DARK, 0.6, 0.12, 0.12, 0, 0.17, 0.02, { ry: - 0.5 } ),
			cone( FIRE, 0.17, 0.5, 0, 0.45, 0, { n: 6, glow: 2 } ), cone( FIRE, 0.12, 0.34, - 0.17, 0.36, 0.04, { n: 6, glow: 2 } ), cone( FIRE, 0.12, 0.38, 0.17, 0.38, - 0.02, { n: 6, glow: 2 } ), cone( 0xffe08a, 0.08, 0.26, 0.02, 0.34, 0.14, { n: 6, glow: 2 } ),
			tube( BLUE, 0.05, 0.07, 0.16, - 0.55, 1.53, 0.02, { n: 8 } ), box( RED, 0.22, 0.05, 0.16, 0.5, 1.475, 0.02 ), box( GREEN, 0.2, 0.05, 0.15, 0.5, 1.525, 0.02, { ry: 0.3 } ) ] ),
		walllamp: one( [ box( DARK, 0.12, 0.34, 0.04, 0, 0.32, 0.02 ), box( IRON, 0.03, 0.03, 0.2, 0, 0.45, 0.12 ), ...lantern( 0, 0.44, 0.18 ) ] ),
		painting: one( [ box( GOLD, 1.1, 0.8, 0.04, 0, 0.4, 0.02 ), box( 0x9fcbe0, 0.94, 0.64, 0.02, 0, 0.4, 0.04 ), box( GREEN, 0.94, 0.22, 0.02, 0, 0.19, 0.045 ), box( 0x7b8fa6, 0.3, 0.3, 0.015, - 0.2, 0.32, 0.043, { rz: Math.PI / 4 } ),
			box( 0x93a6ba, 0.24, 0.24, 0.015, 0.1, 0.3, 0.0425, { rz: Math.PI / 4 } ), box( 0xfff0b8, 0.1, 0.1, 0.02, 0.32, 0.6, 0.042 ) ] ),
		banner: one( [ tube( DARK, 0.03, 0.03, 0.84, 0, 1.46, 0.06, { n: 6, rz: Math.PI / 2 } ), box( RED, 0.62, 1.1, 0.03, 0, 0.9, 0.06 ), ...both( ( i ) => box( RED, 0.31, 0.24, 0.03, i * 0.155, 0.26, 0.06 ) ),
			box( GOLD, 0.62, 0.06, 0.036, 0, 1.34, 0.06 ), box( GOLD, 0.26, 0.26, 0.04, 0, 0.92, 0.06, { rz: Math.PI / 4 } ) ] ),
		bench: one( [ box( WOOD, 1.6, 0.07, 0.4, 0, 0.445, 0 ), ...both( ( i ) => box( DARK, 0.1, 0.52, 0.34, i * 0.62, 0.15, 0 ) ), box( DARK, 1.2, 0.08, 0.06, 0, 0.22, 0 ) ] ),
		plant: one( [ tube( 0xb5653f, 0.2, 0.14, 0.32, 0, 0.16, 0 ), tube( 0xc4754c, 0.22, 0.22, 0.06, 0, 0.32, 0 ), tube( 0x4a3322, 0.18, 0.18, 0.02, 0, 0.35, 0 ), ball( GREEN, 0.2, 0, 0.52, 0, 0.9 ), ball( 0x6fa34f, 0.14, 0.1, 0.64, 0.06 ), ball( 0x4f7d3a, 0.14, - 0.1, 0.6, - 0.05 ),
			...[ [ 0.12, 0.72, 0.14, RED ], [ - 0.14, 0.66, 0.1, CREAM ], [ 0.02, 0.68, - 0.14, RED ], [ 0.02, 0.6, 0.2, GOLD ] ].map( ( [ x, y, z, col ] ) => ball( col, 0.05, x, y, z ) ) ] ),
		lamppost: one( [ tube( DSTONE, 0.16, 0.2, 0.7, 0, - 0.17, 0, { n: 8 } ), box( DARK, 0.13, 2.5, 0.13, 0, 1.3, 0 ), box( DARK, 0.62, 0.09, 0.09, 0.22, 2.42, 0 ), box( DARK, 0.4, 0.06, 0.06, 0.17, 2.22, 0, { rz: Math.PI / 4 } ), box( IRON, 0.02, 0.1, 0.02, 0.45, 2.34, 0 ), ...lantern( 0.45, 2.32, 0 ) ] ),
		fence: one( [ ...both( ( i ) => box( DARK, 0.12, 1.5, 0.12, i * 0.98, 0.3, 0 ) ), box( WOOD, 1.96, 0.11, 0.05, 0, 0.78, 0.03 ), box( WOOD, 1.96, 0.11, 0.05, 0, 0.42, 0.03 ), box( DARK, 0.09, 1.2, 0.07, 0, 0.32, - 0.03 ) ] ),
		// (a ring of stones, water inside, a roof on two posts, a bucket)
		well: one( [ ...Array.from( { length: 10 }, ( _, k ) => { const a = k / 10 * Math.PI * 2; return box( k % 2 ? STONE : 0x8a8478, 0.52, 1.3, 0.24, Math.sin( a ) * 0.76, 0.25, Math.cos( a ) * 0.76, { ry: a } ); } ), tube( 0x3f7f9c, 0.68, 0.68, 0.04, 0, 0.55, 0, { n: 10 } ),
			...both( ( i ) => box( DARK, 0.13, 2.1, 0.13, i * 0.8, 1.2, 0 ) ), tube( WOOD, 0.07, 0.07, 1.6, 0, 1.75, 0, { n: 8, rz: Math.PI / 2 } ), ...both( ( j ) => box( RED, 2.1, 0.07, 0.95, 0, 2.38, j * 0.38, { rx: j * 0.6 } ) ),
			box( 0xc9b48a, 0.025, 0.55, 0.025, 0.1, 1.5, 0 ), tube( WOOD, 0.14, 0.11, 0.22, 0.1, 1.15, 0, { n: 8 } ) ] ),
		// (a counter with its goods, a striped awning over it)
		stall: one( [ box( WOOD, 2.6, 0.08, 0.8, 0, 0.94, 0.35 ), box( DARK, 2.5, 1.1, 0.06, 0, 0.36, 0.66 ), ...both( ( i ) => box( DARK, 0.06, 1.1, 0.7, i * 1.22, 0.36, 0.33 ) ), ...both( ( i ) => box( DARK, 0.09, 2.7, 0.09, i * 1.3, 1.1, 0.72 ) ), ...both( ( i ) => box( DARK, 0.09, 3.0, 0.09, i * 1.3, 1.25, - 0.6 ) ),
			...Array.from( { length: 7 }, ( _, k ) => box( k % 2 ? CREAM : RED, 0.41, 0.05, 1.75, - 1.23 + k * 0.41, 2.58, 0.1, { rx: 0.19 } ) ), ...Array.from( { length: 7 }, ( _, k ) => box( k % 2 ? CREAM : RED, 0.41, 0.2, 0.04, - 1.23 + k * 0.41, 2.33, 0.95 ) ),
			box( DARK, 0.62, 0.14, 0.5, - 0.8, 1.04, 0.35 ), box( DARK, 0.62, 0.14, 0.5, 0, 1.04, 0.35 ), ...[ 0, 1, 2, 3, 4, 5 ].map( ( k ) => ball( RED, 0.1, - 1 + ( k % 3 ) * 0.2, 1.15, k < 3 ? 0.25 : 0.45 ) ), ...[ 0, 1, 2, 3, 4, 5 ].map( ( k ) => ball( GREEN, 0.1, - 0.2 + ( k % 3 ) * 0.2, 1.15, k < 3 ? 0.25 : 0.45 ) ),
			tube( BLUE, 0.09, 0.12, 0.3, 0.62, 1.13, 0.3, { n: 8 } ), tube( CREAM, 0.08, 0.1, 0.24, 0.9, 1.1, 0.42, { n: 8 } ), tube( GOLD, 0.07, 0.1, 0.2, 1.08, 1.08, 0.2, { n: 8 } ) ] ),
		hay: one( [ box( HAY, 1.4, 0.95, 0.9, 0, 0.32, 0 ), ...both( ( i ) => box( HAYD, 0.05, 0.97, 0.92, i * 0.36, 0.325, 0 ) ) ] ),
		woodpile: one( [ ...both( ( i ) => box( DARK, 0.08, 1.3, 0.6, i * 0.86, 0.3, 0 ) ), ...[ 5, 5, 5, 4 ].flatMap( ( n, row ) => Array.from( { length: n }, ( _, k ) => [ tube( row + k & 1 ? 0x7a5230 : 0x6b4527, 0.12, 0.12, 0.66, ( k - ( n - 1 ) / 2 ) * 0.29, 0.1 + row * 0.215, 0, { n: 7, rx: Math.PI / 2 } ), tube( 0xd2a873, 0.09, 0.09, 0.68, ( k - ( n - 1 ) / 2 ) * 0.29, 0.1 + row * 0.215, 0, { n: 7, rx: Math.PI / 2 } ) ] ).flat() ) ] ),
		firepit: one( [ ...Array.from( { length: 9 }, ( _, k ) => { const a = k / 9 * Math.PI * 2; return box( k % 2 ? STONE : DSTONE, 0.34, 0.5, 0.2, Math.sin( a ) * 0.5, 0.02, Math.cos( a ) * 0.5, { ry: a } ); } ), tube( 0x2c2522, 0.45, 0.45, 0.04, 0, 0.1, 0 ),
			...[ 0, 1, 2 ].map( ( k ) => box( DARK, 0.75, 0.11, 0.11, 0, 0.2, 0, { ry: k * Math.PI / 3 } ) ), cone( FIRE, 0.22, 0.75, 0, 0.58, 0, { n: 6, glow: 2 } ), cone( FIRE, 0.15, 0.5, - 0.18, 0.45, 0.06, { n: 6, glow: 2 } ), cone( FIRE, 0.15, 0.52, 0.17, 0.46, - 0.07, { n: 6, glow: 2 } ), cone( 0xffe08a, 0.11, 0.42, 0.03, 0.42, 0.17, { n: 6, glow: 2 } ) ] ),
		// ---- the desert's
		claypots: one( [ ...pot( CLAY, 0.24, 0.62, - 0.2, - 0.05 ), ...pot( 0xa8552f, 0.17, 0.42, 0.24, 0.06 ), ...pot( SAND, 0.12, 0.28, 0.02, 0.24 ), tube( CREAM, 0.245, 0.245, 0.05, - 0.2, 0.36, - 0.05 ), tube( BLUE, 0.175, 0.175, 0.04, 0.24, 0.25, 0.06 ) ] ),
		cactuspot: one( [ tube( CLAY, 0.22, 0.15, 0.3, 0, 0.15, 0 ), tube( 0xd98a5c, 0.24, 0.24, 0.06, 0, 0.3, 0 ), tube( 0xd8b47c, 0.2, 0.2, 0.02, 0, 0.335, 0 ), tube( CACTUS, 0.1, 0.11, 0.55, 0, 0.6, 0, { n: 8 } ), ball( CACTUS, 0.1, 0, 0.88, 0 ),
			tube( CACTUS, 0.05, 0.05, 0.16, 0.14, 0.6, 0, { n: 7, rz: Math.PI / 2 } ), tube( CACTUS, 0.055, 0.055, 0.2, 0.2, 0.69, 0, { n: 7 } ), ball( CACTUS, 0.055, 0.2, 0.79, 0 ), tube( CACTUS, 0.05, 0.05, 0.14, - 0.13, 0.72, 0, { n: 7, rz: Math.PI / 2 } ), tube( CACTUS, 0.05, 0.05, 0.14, - 0.18, 0.78, 0, { n: 7 } ), ball( CACTUS, 0.05, - 0.18, 0.85, 0 ),
			ball( 0xe8638a, 0.055, 0.02, 0.98, 0.01 ), ball( 0xe8638a, 0.04, 0.2, 0.85, 0 ) ] ),
		desertrug: one( [ box( 0xb5482c, 2.4, 0.02, 1.6, 0, 0.01, 0 ), ...both( ( i ) => box( 0xe0a63c, 0.12, 0.026, 1.6, i * 1.0, 0.013, 0 ) ), ...both( ( i ) => box( 0x2f7f86, 0.12, 0.026, 1.6, i * 0.8, 0.013, 0 ) ), ...[ - 1, 0, 1 ].flatMap( ( i ) => [ box( CREAM, 0.42, 0.03, 0.42, i * 0.48, 0.015, 0, { ry: Math.PI / 4 } ), box( 0x7a2c20, 0.24, 0.036, 0.24, i * 0.48, 0.018, 0, { ry: Math.PI / 4 } ) ] ), ...both( ( i ) => box( CREAM, 0.07, 0.015, 1.5, i * 1.23, 0.0075, 0 ) ) ] ),
		cushion: one( [ box( 0xc4522e, 0.62, 0.14, 0.62, 0, 0.09, 0 ), box( 0xd9683c, 0.54, 0.22, 0.54, 0, 0.115, 0 ), box( GOLD, 0.24, 0.012, 0.24, 0, 0.23, 0, { ry: Math.PI / 4 } ), ...both( ( i ) => both( ( j ) => ball( GOLD, 0.04, i * 0.31, 0.09, j * 0.31 ) ) ) ] ),
		// (a cloth on four poles, sagging in the middle)
		awning: one( [ ...both( ( i ) => both( ( j ) => box( DARK, 0.08, 2.7, 0.08, i * 1.5, 1.05 + ( j < 0 ? 0.15 : 0 ), j * 1.2 ) ) ), ...both( ( i ) => [ 0, 1, 2 ].map( ( k ) => box( k % 2 ? CREAM : 0xd0693a, 1.62, 0.035, 0.86, i * 0.79, 2.3 + ( 1 - k ) * 0.12, ( k - 1 ) * 0.84, { rz: i * 0.16, rx: 0.14 } ) ) ), ...both( ( i ) => box( GOLD, 0.04, 0.16, 2.5, i * 1.57, 2.36, 0, { rx: 0.14 } ) ) ] ),
		brazier: one( [ ...[ 0, 1, 2 ].map( ( k ) => { const a = k / 3 * Math.PI * 2; return box( IRON, 0.05, 0.85, 0.05, Math.sin( a ) * 0.2, 0.4, Math.cos( a ) * 0.2 ); } ), tube( IRON, 0.2, 0.2, 0.04, 0, 0.35, 0 ), tube( 0x8a5a34, 0.32, 0.16, 0.24, 0, 0.88, 0 ), tube( GOLD, 0.335, 0.335, 0.04, 0, 1.0, 0 ), tube( 0x2c2522, 0.28, 0.28, 0.03, 0, 1.0, 0 ),
			cone( FIRE, 0.17, 0.5, 0, 1.26, 0, { n: 6, glow: 2 } ), cone( FIRE, 0.1, 0.32, 0.13, 1.17, 0.05, { n: 6, glow: 2 } ), cone( 0xffe08a, 0.08, 0.28, - 0.09, 1.16, 0.1, { n: 6, glow: 2 } ) ] ),
		// ---- the snow's
		snowman: one( [ round( SNOWY, 0.46, 0, 0.36, 0 ), round( SNOWY, 0.33, 0, 0.93, 0 ), round( SNOWY, 0.23, 0, 1.36, 0 ), tube( RED, 0.24, 0.27, 0.09, 0, 1.17, 0 ), box( RED, 0.11, 0.36, 0.05, 0.14, 0.99, 0.29, { rz: 0.15 } ), cone( 0xf08a2c, 0.045, 0.28, 0, 1.36, 0.34, { n: 7, rx: Math.PI / 2 } ),
			...both( ( i ) => ball( COAL, 0.035, i * 0.085, 1.43, 0.2 ) ), ...[ - 2, - 1, 0, 1, 2 ].map( ( k ) => ball( COAL, 0.02, k * 0.045, 1.25 + k * k * 0.008, 0.205 ) ), ...[ 0.8, 0.95 ].map( ( y ) => ball( COAL, 0.035, 0, y, 0.325 ) ),
			tube( COAL, 0.27, 0.27, 0.03, 0, 1.55, 0, { n: 14 } ), tube( COAL, 0.17, 0.18, 0.26, 0, 1.69, 0, { n: 14 } ), tube( RED, 0.185, 0.185, 0.05, 0, 1.59, 0, { n: 14 } ), ...both( ( i ) => box( DARK, 0.6, 0.035, 0.035, i * 0.55, 1.12, 0, { rz: i * 0.45 } ) ), ...both( ( i ) => box( DARK, 0.18, 0.03, 0.03, i * 0.74, 1.27, 0, { rz: i * 1.2 } ) ) ] ),
		sled: one( [ ...[ - 0.22, 0, 0.22 ].map( ( x ) => box( 0xb5402f, 0.19, 0.04, 1.3, x, 0.3, - 0.05 ) ), ...both( ( i ) => [ box( WOOD, 0.05, 0.05, 1.3, i * 0.27, 0.03, - 0.08 ), box( WOOD, 0.05, 0.05, 0.32, i * 0.27, 0.13, 0.67, { rx: - 0.75 } ), ...[ - 0.5, 0.35 ].map( ( z ) => box( DARK, 0.04, 0.26, 0.05, i * 0.27, 0.16, z ) ) ] ), box( DARK, 0.6, 0.05, 0.05, 0, 0.26, 0.76 ), box( 0xd9c49a, 0.025, 0.025, 0.55, 0.12, 0.24, 1.0, { rx: 0.45 } ) ] ),
		skis: one( both( ( i ) => [ box( i < 0 ? 0xc0402f : 0x2f6fae, 0.1, 1.5, 0.025, 0, 0.75, 0.035 + ( i > 0 ? 0.03 : 0 ), { rz: i * 0.42 } ), box( CREAM, 0.1, 0.12, 0.03, - i * 0.21, 1.22, 0.036 + ( i > 0 ? 0.03 : 0 ), { rz: i * 0.42 } ), box( IRON, 0.025, 1.15, 0.02, i * 0.36, 0.62, 0.03 ), tube( IRON, 0.07, 0.07, 0.015, i * 0.36, 0.14, 0.05, { n: 8, rx: Math.PI / 2 } ) ] ) ),
		icelantern: one( [ ...Array.from( { length: 8 }, ( _, k ) => { const a = k / 8 * Math.PI * 2; return box( ICE, 0.17, 0.2, 0.12, Math.sin( a ) * 0.22, 0.08, Math.cos( a ) * 0.22, { ry: a } ); } ), ...Array.from( { length: 7 }, ( _, k ) => { const a = ( k + 0.5 ) / 7 * Math.PI * 2; return box( 0xd9f0fb, 0.15, 0.19, 0.11, Math.sin( a ) * 0.18, 0.28, Math.cos( a ) * 0.18, { ry: a } ); } ), ...Array.from( { length: 5 }, ( _, k ) => { const a = k / 5 * Math.PI * 2; return box( ICE, 0.14, 0.18, 0.1, Math.sin( a ) * 0.13, 0.46, Math.cos( a ) * 0.13, { ry: a } ); } ),
			tube( 0xbfeaff, 0.12, 0.16, 0.5, 0, 0.3, 0, { n: 8, glow: 1 } ), cone( 0xd9f0fb, 0.16, 0.26, 0, 0.67, 0, { n: 6 } ) ] ),
		pelt: one( [ box( 0x8a6547, 1.3, 0.03, 0.8, 0, 0.015, 0 ), box( 0xa07a58, 1.05, 0.04, 0.55, 0, 0.02, 0 ), ...both( ( i ) => both( ( j ) => box( 0x8a6547, 0.5, 0.026, 0.24, i * 0.68, 0.013, j * 0.46, { ry: - i * j * 0.6 } ) ) ), box( 0x8a6547, 0.36, 0.05, 0.34, 0.82, 0.025, 0 ), box( 0x5f4430, 0.12, 0.06, 0.16, 1.03, 0.03, 0 ), ...both( ( j ) => box( 0x5f4430, 0.1, 0.07, 0.09, 0.7, 0.035, j * 0.19 ) ) ] ),
		// ---- the shore's
		rodrack: one( [ ...both( ( i ) => box( DARK, 0.07, 1.1, 0.4, i * 0.62, 0.4, 0 ) ), box( WOOD, 1.3, 0.07, 0.09, 0, 0.88, 0.1 ), box( WOOD, 1.3, 0.05, 0.3, 0, 0.14, 0 ),
			...[ - 0.42, - 0.14, 0.14, 0.42 ].flatMap( ( x, k ) => { const lean = 0.16, col = [ 0x3f8f8a, 0xc0503a, WOOD, 0xd0a040 ][ k ], up = ( h ) => [ x, 0.15 + h, 0.2 - Math.tan( lean ) * h ]; return [ tube( col, 0.01, 0.024, 2.1, ...up( 1.05 ), { n: 6, rx: - lean } ), tube( 0x4a3322, 0.032, 0.032, 0.36, ...up( 0.18 ), { n: 6, rx: - lean } ), tube( IRON, 0.055, 0.055, 0.05, x + 0.04, 0.55, 0.19, { n: 8, rz: Math.PI / 2 } ), box( CREAM, 0.008, 1.5, 0.008, x, 1.45, - 0.09 ), ball( RED, 0.035, x, 0.72, - 0.09 ) ]; } ) ] ),
		fishnet: one( [ box( WOOD, 1.7, 0.07, 0.07, 0, 1.24, 0.045 ), ...Array.from( { length: 9 }, ( _, k ) => { const x = ( k - 4 ) * 0.19, h = 0.95 - Math.abs( k - 4 ) * 0.05 + ( k % 2 ) * 0.05; return box( 0xcfc3a2, 0.02, h, 0.02, x, 1.22 - h / 2, 0.04 ); } ), ...[ 0, 1, 2, 3, 4 ].map( ( k ) => box( 0xcfc3a2, 1.54, 0.02, 0.02, 0, 1.08 - k * 0.18, 0.045 ) ),
			ball( RED, 0.08, - 0.55, 0.5, 0.06 ), ball( 0x3f8f8a, 0.08, 0.2, 0.32, 0.06 ), ball( CREAM, 0.07, 0.6, 0.62, 0.06 ), box( 0xf08a5a, 0.2, 0.07, 0.03, - 0.12, 0.78, 0.06, { rz: 0.4 } ), box( 0xf08a5a, 0.2, 0.07, 0.03, - 0.12, 0.78, 0.062, { rz: 1.6 } ), box( 0xf08a5a, 0.2, 0.07, 0.03, - 0.12, 0.78, 0.064, { rz: - 0.7 } ) ] ),
		buoys: one( [ box( DARK, 0.8, 0.07, 0.06, 0, 0.86, 0.03 ), ...[ [ - 0.27, RED, CREAM, 0.42 ], [ 0, 0x2f7f9c, 0xf0c040, 0.32 ], [ 0.27, CREAM, 0x3f9f6a, 0.46 ] ].flatMap( ( [ x, a, b, y ] ) => [ box( 0xd9c49a, 0.02, 0.84 - y - 0.1, 0.02, x, ( 0.84 + y + 0.1 ) / 2, 0.1 ), tube( a, 0.09, 0.09, 0.2, x, y + 0.02, 0.1 ), tube( b, 0.092, 0.092, 0.07, x, y + 0.02, 0.1 ), cone( a, 0.09, 0.1, x, y + 0.17, 0.1 ), tube( a, 0.09, 0.03, 0.12, x, y - 0.14, 0.1 ) ] ) ] ),
		fishrack: one( [ ...both( ( i ) => both( ( j ) => box( DARK, 0.07, 2.0, 0.07, i * 1.1, 0.85, j * 0.2, { rx: - j * 0.2 } ) ) ), ...[ 1.72, 1.12 ].map( ( y ) => box( WOOD, 2.4, 0.06, 0.06, 0, y, 0 ) ),
			...[ 1.66, 1.06 ].flatMap( ( y, r ) => Array.from( { length: 6 }, ( _, k ) => { const x = ( k - 2.5 ) * 0.34 + r * 0.06, c1 = [ 0x8fb0be, 0xd98a6a, 0xa9b8a0 ][ ( k + r ) % 3 ]; return [ tinted( new THREE.IcosahedronGeometry( 0.1, 1 ).scale( 0.45, 1.9, 1 ).translate( x, y - 0.24, 0 ), c1 ), cone( c1, 0.09, 0.14, x, y - 0.05, 0, { n: 4 } ) ]; } ).flat() ) ] ),
		crabpot: one( [ ...crate( - 0.05, 0, 0, 0.8, 0.36, 0.56 ), ...crate( 0.06, 0.37, 0.02, 0.6, 0.3, 0.46 ), tube( 0xd9c49a, 0.15, 0.15, 0.06, 0.05, 0.71, 0, { n: 9 } ), tube( 0xbfa878, 0.11, 0.11, 0.09, 0.05, 0.72, 0, { n: 9 } ), ball( RED, 0.09, 0.36, 0.08, 0.31 ), ball( 0xd8502f, 0.09, - 0.12, 0.13, 0.1, 0.6 ) ] ),
		rowboat: one( [ box( 0x8a7a64, 0.75, 0.06, 2.3, 0, 0.06, - 0.25 ), ...both( ( i ) => [ box( 0x3f8f98, 0.06, 0.46, 2.2, i * 0.52, 0.28, - 0.45, { rz: - i * 0.3 } ), box( CREAM, 0.09, 0.07, 2.2, i * 0.59, 0.5, - 0.45 ), box( 0x3f8f98, 0.06, 0.46, 1.1, i * 0.28, 0.3, 1.08, { rz: - i * 0.24, ry: - i * 0.52 } ), box( CREAM, 0.09, 0.07, 1.16, i * 0.31, 0.52, 1.09, { ry: - i * 0.52 } ) ] ), box( 0x8a7a64, 0.5, 0.05, 0.8, 0, 0.07, 1.1 ), box( 0x3f8f98, 1.1, 0.46, 0.06, 0, 0.28, - 1.54 ), box( CREAM, 1.24, 0.07, 0.09, 0, 0.5, - 1.55 ),
			...[ - 0.9, 0.1 ].map( ( z ) => box( WOOD, 1.08, 0.05, 0.26, 0, 0.36, z ) ), ...both( ( i ) => [ box( 0xb98a56, 0.05, 0.05, 1.9, i * 0.22, 0.44, - 0.4, { ry: i * 0.08 } ), box( 0xb98a56, 0.16, 0.03, 0.42, i * 0.3, 0.44, - 1.35 ) ] ) ] ),
		// (a lounger under an umbrella)
		beachchair: one( [ ...both( ( i ) => box( WOOD, 0.05, 0.06, 1.2, i * 0.28, 0.26, 0.15 ) ), ...both( ( i ) => both( ( j ) => box( WOOD, 0.05, 0.4, 0.05, i * 0.28, 0.07, 0.15 + j * 0.5 ) ) ), ...[ 0, 1, 2, 3 ].map( ( k ) => box( k % 2 ? CREAM : 0x3f9fae, 0.54, 0.04, 0.27, 0, 0.3, 0.62 - k * 0.27 ) ), ...[ 0, 1, 2 ].map( ( k ) => box( k % 2 ? 0x3f9fae : CREAM, 0.54, 0.24, 0.04, 0, 0.4 + k * 0.2, - 0.38 - k * 0.1, { rx: - 0.45 } ) ),
			tube( CREAM, 0.03, 0.03, 2.5, - 0.5, 1.1, - 0.25, { n: 6 } ), ...Array.from( { length: 8 }, ( _, k ) => wedge( k % 2 ? CREAM : 0xe0583f, k / 8 * Math.PI * 2, Math.PI / 4, 1.3, 2.0, 2.45, - 0.5, - 0.25 ) ), ball( GOLD, 0.05, - 0.5, 2.47, - 0.25 ) ] ),
		tiki: one( [ tube( 0xa97c46, 0.045, 0.055, 2.1, 0, 0.75, 0, { n: 7 } ), ...[ 0.4, 0.9, 1.4 ].map( ( y ) => tube( 0x7a5630, 0.062, 0.062, 0.04, 0, y, 0, { n: 7 } ) ), tube( 0x8a5f34, 0.13, 0.06, 0.26, 0, 1.86, 0, { n: 8 } ), tube( HAY, 0.14, 0.14, 0.04, 0, 1.97, 0, { n: 8 } ), cone( FIRE, 0.1, 0.36, 0, 2.15, 0, { n: 6, glow: 2 } ), cone( 0xffe08a, 0.055, 0.2, 0.03, 2.08, 0.06, { n: 6, glow: 2 } ) ] )
	};

}

const LAMPS = 3; // lights: every one is worked out for every pixel of every material
const NEAR = 40; // m: lamps farther than this give no light (their glass still glows)

export function createLamps( scene ) {

	const lights = Array.from( { length: LAMPS }, () => {

		const l = new THREE.PointLight( 0xffb45a, 0, 10, 1.6 );
		l.name = 'lamp';
		scene.add( l );
		return { l, id: null, p: null, k: 0 };

	} );
	let t = 0, list = [], look = 0;
	const update = ( dt, { layout, x, y, z, night } ) => {

		t += dt; look -= dt;
		if ( look <= 0 ) {

			// (the nearest, on her own storey first; looked for a few times a second. They cast no shadows, so a lamp
			// indoors would light the outside of its walls: those under a roof as she is, or in the open as she is)
			look = 0.25;
			const roofed = ( px, py, pz ) => layout.ceilingAt( px, pz, py ) < Infinity, inside = roofed( x, y + 0.5, z );
			list = layout.near( x, z, NEAR ).filter( ( p ) => {

				const L = PIECES[ p.type ].light;
				if ( ! L || ( night <= 0.01 && ! L.always ) ) return false;
				const [ dx, dz ] = toWorld( p.rot, L.at[ 0 ], L.at[ 2 ] );
				return roofed( p.x + dx, p.y + L.at[ 1 ], p.z + dz ) === inside;

			} )
				.map( ( p ) => ( { p, d: Math.hypot( p.x - x, p.z - z ) + Math.abs( p.y - y ) * 1.5 } ) ).sort( ( a, b ) => a.d - b.d ).slice( 0, LAMPS ).map( ( o ) => o.p );

		}
		for ( const s of lights ) {

			const keep = list.find( ( p ) => p.id === s.id );
			s.k = keep ? Math.min( 1, s.k + dt * 3 ) : Math.max( 0, s.k - dt * 5 );
			if ( ! keep && s.k <= 0 ) {

				const p = list.find( ( q ) => ! lights.some( ( o ) => o.id === q.id ) );
				s.id = p?.id ?? null; s.p = p ?? null;
				if ( p ) {

					const L = PIECES[ p.type ].light, [ dx, dz ] = toWorld( p.rot, L.at[ 0 ], L.at[ 2 ] );
					s.l.position.set( p.x + dx, p.y + L.at[ 1 ], p.z + dz );
					s.l.color.set( L.color ); s.l.distance = L.reach;

				}

			}
			const L = s.p && PIECES[ s.p.type ].light;
			s.l.intensity = L ? L.power * s.k * ( L.always ? ( 0.45 + 0.55 * night ) * ( 0.86 + 0.09 * Math.sin( t * 11.3 + s.p.id ) + 0.05 * Math.sin( t * 23.1 ) ) : night ) : 0;

		}

	};
	return { update, lights: lights.map( ( s ) => s.l ) };

}
