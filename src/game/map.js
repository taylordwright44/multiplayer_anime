// The map: the world's ground grids (world.maps: heights, painted ground colours, tree cover — made from the seed,
// so every player's map is the same, nothing sent) painted once into a picture, then drawn two ways:
//   createMinimap()  top right: a disc that turns with the camera (or stays north up), a compass ring, the
//                    coordinates, markers — players, the spawn, waypoints (off the disc: pinned to its rim)
//   createFullMap()  the game menu's Map page: the whole world, drag to move, scroll (or + −) to zoom, click to set
//                    a waypoint (the other players see it too: it travels in the pose)
//
// Directions: north is −z, east +x: the world as seen from above, not mirrored. Headings: clockwise from north.
// Markers: { kind: 'me' | 'player' | 'spawn' | 'village' | 'waypoint', x, z, color, name?, facing? (radians, a player's) }

const TAU = Math.PI * 2;
const lerp = ( a, b, t ) => a + ( b - a ) * t;
const smooth = ( a, b, x ) => { const t = Math.min( 1, Math.max( 0, ( x - a ) / ( b - a ) ) ); return t * t * ( 3 - 2 * t ); };

/**
 * A grid painted: its ground colours, forests a deeper green, shaded by the relief (light from the north-west),
 * faint contour lines every 25 m, water by its depth with a pale shore line.
 * @param {{ h: Float32Array, rgba: Uint8Array, bio: Uint8Array, cols: number, spacing: number }} grid
 * @param {number} sea — the water level, m
 * @param {number} [dim=1] — 1: as is; less: darker (the land past the edge of the world)
 * @param {?{ broadleaf: Array, conifer: Array }} [trees] — each tree ({ x, z, s }) a dark speck: woods read as woods,
 *   a lone tree in a meadow as one
 * @param {?function(number, number): boolean} [ice] — is that water frozen over
 * @return {HTMLCanvasElement} cols × cols, north up
 */
export function paintMap( grid, sea, dim = 1, trees = null, ice = null ) {

	const { h, rgba, bio, cols: n, spacing: s } = grid;
	const cv = document.createElement( 'canvas' );
	cv.width = cv.height = n;
	const ctx = cv.getContext( '2d' );
	const img = ctx.createImageData( n, n ), px = img.data;
	// the light: from the north-west (−x, −z), 40° up; heights exaggerated ×2 so gentle relief still reads
	const L = [ - 0.54, 0.64, - 0.54 ], flat = L[ 1 ], ex = 2 / ( 2 * s );
	const SHALLOW = [ 112, 196, 206 ], DEEP = [ 34, 86, 132 ], SHORE = [ 214, 238, 228 ], FOREST = [ 34, 78, 48 ];
	for ( let j = 0; j < n; j ++ ) {

		for ( let i = 0; i < n; i ++ ) {

			const k = j * n + i, o = k * 4, y = h[ k ];
			let r, g, b;
			if ( y < sea ) {

				const d = sea - y, t = smooth( 0, 7, d );
				r = lerp( SHALLOW[ 0 ], DEEP[ 0 ], t ); g = lerp( SHALLOW[ 1 ], DEEP[ 1 ], t ); b = lerp( SHALLOW[ 2 ], DEEP[ 2 ], t );
				if ( ice?.( grid.x0 + i * s, grid.z0 + j * s ) ) { r = lerp( 214, 168, t ); g = lerp( 238, 212, t ); b = lerp( 246, 230, t ); }
				const shore = 1 - smooth( 0.05, 0.5, d );
				r = lerp( r, SHORE[ 0 ], shore * 0.8 ); g = lerp( g, SHORE[ 1 ], shore * 0.8 ); b = lerp( b, SHORE[ 2 ], shore * 0.8 );

			} else {

				const tree = bio[ o + 1 ] / 255;
				const wood = tree * ( trees ? 0.3 : 0.5 );
				r = lerp( rgba[ o ], FOREST[ 0 ], wood ); g = lerp( rgba[ o + 1 ], FOREST[ 1 ], wood ); b = lerp( rgba[ o + 2 ], FOREST[ 2 ], wood );
				const hx = ( h[ j * n + Math.min( n - 1, i + 1 ) ] - h[ j * n + Math.max( 0, i - 1 ) ] ) * ex;
				const hz = ( h[ Math.min( n - 1, j + 1 ) * n + i ] - h[ Math.max( 0, j - 1 ) * n + i ] ) * ex;
				const len = Math.hypot( hx, 1, hz );
				const lit = ( - hx * L[ 0 ] + L[ 1 ] - hz * L[ 2 ] ) / len / flat; // 1 on flat ground
				const f = Math.min( 1.22, Math.max( 0.52, 0.42 + 0.58 * lit ) );
				r *= f; g *= f; b *= f;
				// contours: where the 25 m band changes toward the next sample right or down
				const band = Math.floor( y / 25 );
				if ( ( i < n - 1 && Math.floor( h[ k + 1 ] / 25 ) !== band ) || ( j < n - 1 && Math.floor( h[ k + n ] / 25 ) !== band ) ) { r *= 0.86; g *= 0.86; b *= 0.86; }
				// a little more colour: a painted map, not a photograph
				const m = ( r + g + b ) / 3;
				r = m + ( r - m ) * 1.12; g = m + ( g - m ) * 1.12; b = m + ( b - m ) * 1.12;

			}

			px[ o ] = r * dim; px[ o + 1 ] = g * dim; px[ o + 2 ] = b * dim; px[ o + 3 ] = 255;

		}

	}

	// the trees: a dark speck each (its crown, ~1–2 samples), a softer edge round it; pines a bluer green
	if ( trees ) for ( const [ list, tint ] of [ [ trees.broadleaf, [ 30, 70, 34 ] ], [ trees.conifer, [ 20, 58, 44 ] ] ] ) {

		for ( const t of list ) {

			const fx = ( t.x - grid.x0 ) / s, fz = ( t.z - grid.z0 ) / s, i0 = Math.round( fx ), j0 = Math.round( fz );
			for ( let dj = - 1; dj <= 1; dj ++ ) for ( let di = - 1; di <= 1; di ++ ) {

				const i = i0 + di, j = j0 + dj;
				if ( i < 0 || j < 0 || i >= n || j >= n ) continue;
				const d = Math.hypot( i - fx, j - fz ), a = ( 1 - smooth( 0.35, 1.25 + 0.3 * ( t.s ?? 1 ), d ) ) * 0.7;
				if ( a <= 0 ) continue;
				const o = ( j * n + i ) * 4;
				px[ o ] = lerp( px[ o ], tint[ 0 ] * dim, a ); px[ o + 1 ] = lerp( px[ o + 1 ], tint[ 1 ] * dim, a ); px[ o + 2 ] = lerp( px[ o + 2 ], tint[ 2 ] * dim, a );

			}

		}

	}

	ctx.putImageData( img, 0, 0 );
	return cv;

}

// ---------------------------------------------------------------- drawing helpers (shared by both maps)

// a layer: a painted grid and where it lies (its first sample at x0, z0; spacing m between samples)
const drawLayer = ( ctx, layer ) => ctx.drawImage( layer.image, layer.x0 - layer.spacing / 2, layer.z0 - layer.spacing / 2, layer.cols * layer.spacing, layer.cols * layer.spacing );

function arrow( ctx, x, y, angle, size, fill ) {

	ctx.save();
	ctx.translate( x, y );
	ctx.rotate( angle );
	ctx.beginPath();
	ctx.moveTo( 0, - size );
	ctx.lineTo( size * 0.72, size * 0.78 );
	ctx.lineTo( 0, size * 0.38 );
	ctx.lineTo( - size * 0.72, size * 0.78 );
	ctx.closePath();
	ctx.lineJoin = 'round';
	ctx.lineWidth = Math.max( 2, size * 0.28 );
	ctx.strokeStyle = 'rgba(14, 20, 26, .9)';
	ctx.stroke();
	ctx.fillStyle = fill;
	ctx.fill();
	ctx.restore();

}

function dot( ctx, x, y, r, fill ) {

	ctx.beginPath();
	ctx.arc( x, y, r, 0, TAU );
	ctx.lineWidth = Math.max( 2, r * 0.45 );
	ctx.strokeStyle = 'rgba(14, 20, 26, .9)';
	ctx.stroke();
	ctx.fillStyle = fill;
	ctx.fill();

}

function diamond( ctx, x, y, r, fill ) {

	ctx.beginPath();
	ctx.moveTo( x, y - r ); ctx.lineTo( x + r * 0.8, y ); ctx.lineTo( x, y + r ); ctx.lineTo( x - r * 0.8, y ); ctx.closePath();
	ctx.lineJoin = 'round';
	ctx.lineWidth = Math.max( 2, r * 0.4 );
	ctx.strokeStyle = 'rgba(14, 20, 26, .9)';
	ctx.stroke();
	ctx.fillStyle = fill;
	ctx.fill();
	ctx.beginPath();
	ctx.arc( x, y, r * 0.26, 0, TAU );
	ctx.fillStyle = 'rgba(14, 20, 26, .85)';
	ctx.fill();

}

// the spawn: a small camp — a ring with a flag
function camp( ctx, x, y, r ) {

	dot( ctx, x, y, r, '#f4efe2' );
	ctx.beginPath();
	ctx.moveTo( x - r * 0.25, y + r * 0.45 ); ctx.lineTo( x - r * 0.25, y - r * 0.55 ); ctx.lineTo( x + r * 0.5, y - r * 0.3 ); ctx.lineTo( x - r * 0.25, y - r * 0.05 );
	ctx.fillStyle = ctx.strokeStyle = '#c0392b';
	ctx.lineWidth = Math.max( 1, r * 0.18 );
	ctx.stroke();
	ctx.fill();

}

// a village: a little house
function house( ctx, x, y, r, fill ) {

	ctx.beginPath();
	ctx.moveTo( x, y - r ); ctx.lineTo( x + r, y - r * 0.1 ); ctx.lineTo( x + r * 0.7, y - r * 0.1 ); ctx.lineTo( x + r * 0.7, y + r * 0.8 );
	ctx.lineTo( x - r * 0.7, y + r * 0.8 ); ctx.lineTo( x - r * 0.7, y - r * 0.1 ); ctx.lineTo( x - r, y - r * 0.1 ); ctx.closePath();
	ctx.lineJoin = 'round';
	ctx.lineWidth = Math.max( 2, r * 0.4 );
	ctx.strokeStyle = 'rgba(14, 20, 26, .9)';
	ctx.stroke();
	ctx.fillStyle = fill;
	ctx.fill();
	ctx.fillStyle = 'rgba(14, 20, 26, .85)';
	ctx.fillRect( x - r * 0.2, y + r * 0.2, r * 0.4, r * 0.6 );

}

function marker( ctx, m, x, y, scale, angle = 0 ) {

	if ( m.kind === 'village' && m.been ) { ctx.beginPath(); ctx.arc( x, y, 11 * scale, 0, TAU ); ctx.fillStyle = 'rgba(94, 200, 255, .38)'; ctx.fill(); ctx.lineWidth = 1.5 * scale; ctx.strokeStyle = '#8fdcff'; ctx.stroke(); } // (been there: she can travel to it)
	if ( m.kind === 'me' ) arrow( ctx, x, y, angle, 9 * scale, m.color );
	else if ( m.kind === 'player' ) { if ( m.facing !== undefined ) arrow( ctx, x, y, angle, 7 * scale, m.color ); else dot( ctx, x, y, 5 * scale, m.color ); }
	else if ( m.kind === 'waypoint' ) diamond( ctx, x, y, ( m.mine ? 8 : 6.5 ) * scale, m.color );
	else if ( m.kind === 'spawn' ) camp( ctx, x, y, 6 * scale );
	else if ( m.kind === 'village' ) house( ctx, x, y, 7 * scale, m.color );

}

const fmt = ( v ) => ( v < 0 ? '−' : '' ) + Math.abs( Math.round( v ) );
const BEARINGS = [ 'N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW' ];
export const bearingName = ( heading ) => BEARINGS[ Math.round( ( ( heading % TAU ) + TAU ) % TAU / ( TAU / 8 ) ) % 8 ];

/**
 * The minimap (top right). draw() each frame (cheap: one rotated image and a few shapes on a 2D canvas).
 * @param {Object} o
 * @param {Array} o.layers — [ { image, x0, z0, spacing, cols } ], drawn in order (the far land, then the world)
 * @param {Function} o.onClick — a click or tap on it (the full map)
 */
export function createMinimap( { layers, onClick = null } ) {

	const root = document.createElement( 'div' );
	root.id = 'minimap';
	root.className = 'waiting'; // (until the first drawing: no empty disc and pill on the loading screen)
	root.innerHTML = '<canvas></canvas><div class="coords"><span class="xz"></span><span class="wp"></span></div>';
	document.body.appendChild( root );
	const cv = root.querySelector( 'canvas' ), ctx = cv.getContext( '2d' );
	const xz = root.querySelector( '.xz' ), wp = root.querySelector( '.wp' );
	wp.hidden = true;
	if ( onClick ) { root.addEventListener( 'click', ( e ) => { e.stopPropagation(); onClick(); } ); root.classList.add( 'clickable' ); }
	for ( const t of [ 'pointerdown', 'mousedown' ] ) root.addEventListener( t, ( e ) => e.stopPropagation() );
	let size = 0, dpr = 1;
	const fit = () => {

		const css = cv.getBoundingClientRect().width || 180;
		dpr = Math.min( 2, devicePixelRatio || 1 );
		if ( Math.round( css * dpr ) !== size ) { size = Math.round( css * dpr ); cv.width = cv.height = size; }

	};
	let shownXZ = '', shownWp = '';

	const api = {
		root,
		mPerPx: 1.4, // css px: zoom
		northUp: false,
		set visible( v ) { root.hidden = ! v; },
		get visible() { return ! root.hidden; },
		/**
		 * @param {{ x, z, heading, markers }} v — heading: the camera's (the disc turns with it unless north up)
		 */
		draw( { x, z, heading, markers, waypoint } ) {

			if ( root.hidden ) return;
			fit();
			const S = size, c = S / 2, ring = 15 * dpr, R = c - ring - 2 * dpr, k = dpr / api.mPerPx;
			const turn = api.northUp ? 0 : heading;
			ctx.clearRect( 0, 0, S, S );
			// the disc: the map turned so the camera looks up the screen
			ctx.save();
			ctx.beginPath(); ctx.arc( c, c, R, 0, TAU ); ctx.clip();
			ctx.fillStyle = '#1e2d37';
			ctx.fillRect( 0, 0, S, S );
			ctx.translate( c, c ); ctx.rotate( - turn ); ctx.scale( k, k ); ctx.translate( - x, - z );
			ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
			for ( const l of layers ) drawLayer( ctx, l );
			ctx.restore();
			// a soft shade at the disc's edge
			const v = ctx.createRadialGradient( c, c, R * 0.62, c, c, R );
			v.addColorStop( 0, 'rgba(10, 16, 22, 0)' ); v.addColorStop( 1, 'rgba(10, 16, 22, .38)' );
			ctx.fillStyle = v;
			ctx.beginPath(); ctx.arc( c, c, R, 0, TAU ); ctx.fill();
			// markers: on the disc where they are, pinned to its rim (smaller) when further
			const cos = Math.cos( - turn ), sin = Math.sin( - turn );
			const place = ( m ) => {

				const dx = ( m.x - x ) * k, dz = ( m.z - z ) * k;
				let sx = dx * cos - dz * sin, sy = dx * sin + dz * cos;
				const d = Math.hypot( sx, sy ), max = R - 8 * dpr, out = d > max;
				if ( out ) { sx *= max / d; sy *= max / d; }
				return { sx: c + sx, sy: c + sy, out };

			};
			const order = { village: - 1, spawn: 0, waypoint: 1, player: 2, me: 3 };
			for ( const m of [ ...markers ].sort( ( a, b ) => order[ a.kind ] - order[ b.kind ] ) ) {

				if ( m.kind === 'me' ) { marker( ctx, m, c, c, dpr, ( m.facing ?? heading ) - turn ); continue; }
				const p = place( m );
				if ( p.out && ( m.kind === 'spawn' || m.kind === 'village' ) ) continue;
				ctx.globalAlpha = p.out ? 0.85 : 1;
				marker( ctx, m, p.sx, p.sy, dpr * ( p.out ? 0.75 : 1 ), ( m.facing ?? 0 ) - turn );
				ctx.globalAlpha = 1;

			}

			// the compass ring: ticks every 15°, the cardinal letters (north red), turning with the map; a notch at
			// the top marks where the camera looks
			ctx.beginPath(); ctx.arc( c, c, c - 1.5 * dpr, 0, TAU ); ctx.arc( c, c, R, 0, TAU, true );
			ctx.fillStyle = 'rgba(16, 24, 31, .84)';
			ctx.fill();
			ctx.lineWidth = 1.5 * dpr; ctx.strokeStyle = 'rgba(255, 255, 255, .7)';
			ctx.beginPath(); ctx.arc( c, c, c - 1.5 * dpr, 0, TAU ); ctx.stroke();
			ctx.lineWidth = 1 * dpr; ctx.strokeStyle = 'rgba(255, 255, 255, .28)';
			ctx.beginPath(); ctx.arc( c, c, R, 0, TAU ); ctx.stroke();
			const mid = R + ring / 2 + 0.5 * dpr;
			ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
			for ( let b = 0; b < 24; b ++ ) {

				const a = b / 24 * TAU - turn, sa = Math.sin( a ), ca = - Math.cos( a );
				if ( b % 6 === 0 ) {

					ctx.font = `800 ${ 11 * dpr }px system-ui, sans-serif`;
					ctx.fillStyle = b === 0 ? '#ff6f5e' : '#f4f1e6';
					ctx.fillText( 'NESW'[ b / 6 ], c + sa * mid, c + ca * mid + 0.5 * dpr );

				} else {

					const long = b % 3 === 0, r0 = mid - ( long ? 3.5 : 2 ) * dpr, r1 = mid + ( long ? 3.5 : 2 ) * dpr;
					ctx.strokeStyle = long ? 'rgba(255, 255, 255, .6)' : 'rgba(255, 255, 255, .32)';
					ctx.lineWidth = ( long ? 1.5 : 1 ) * dpr;
					ctx.beginPath(); ctx.moveTo( c + sa * r0, c + ca * r0 ); ctx.lineTo( c + sa * r1, c + ca * r1 ); ctx.stroke();

				}

			}

			// where the camera looks: a notch on the ring (at the top when the disc turns)
			const ha = heading - turn;
			ctx.save();
			ctx.translate( c, c ); ctx.rotate( ha );
			ctx.beginPath(); ctx.moveTo( 0, - R + 1 * dpr ); ctx.lineTo( - 5 * dpr, - R - 6 * dpr ); ctx.lineTo( 5 * dpr, - R - 6 * dpr ); ctx.closePath();
			ctx.fillStyle = '#ffd25a'; ctx.fill();
			ctx.restore();

			const t = `X ${ fmt( x ) }   Z ${ fmt( z ) }   ${ bearingName( heading ) }`;
			if ( t !== shownXZ ) { xz.textContent = t; shownXZ = t; }
			root.classList.remove( 'waiting' );
			const w = waypoint ? `◆ ${ waypoint >= 1000 ? ( waypoint / 1000 ).toFixed( 1 ) + ' km' : Math.round( waypoint ) + ' m' }` : '';
			if ( w !== shownWp ) { wp.textContent = w; wp.hidden = ! w; shownWp = w; }

		}
	};
	return api;

}

/**
 * The full map (the game menu's Map page): the whole world; drag to move, wheel or + − to zoom, a click sets your
 * waypoint (a click on it clears it). Redrawn while shown.
 * @param {Object} o
 * @param {Array} o.layers — as createMinimap's
 * @param {number} o.half — the world's half size, m (the view fits it at first)
 * @param {Function} o.markers — () => markers
 * @param {Function} o.me — () => { x, z }
 * @param {Function} o.onWaypoint — ( [ x, z ] | null )
 * @param {Function} [o.onTravel] — ( marker ): the button to go there, shown on a click on a place with `been`
 */
export function createFullMap( { layers, half, markers, me, onWaypoint, onTravel = null } ) {

	const el = document.createElement( 'div' );
	el.className = 'fullmap';
	el.innerHTML = `<canvas></canvas>
		<div class="map-tools"><button class="zin" title="zoom in">+</button><button class="zout" title="zoom out">−</button><button class="mine" title="centre on me">◎</button></div>
		<div class="map-info"><span class="at"></span><button class="go clear" hidden></button><span class="new" hidden></span><span class="hint">click: set a waypoint · drag: move · scroll: zoom</span><button class="wpclear clear" hidden>clear waypoint</button></div>`;
	const cv = el.querySelector( 'canvas' ), ctx = cv.getContext( '2d' );
	const at = el.querySelector( '.at' ), clearBtn = el.querySelector( '.wpclear' ), goBtn = el.querySelector( '.go' ), newNote = el.querySelector( '.new' );
	// a place clicked: the way there if she's been, else a word that she hasn't
	let place = null;
	const choose = ( m ) => {

		place = m?.been ? m : null;
		goBtn.hidden = ! place; if ( place ) goBtn.textContent = `Travel to ${ place.name ?? 'the spawn' }`;
		newNote.hidden = ! m || !! place; if ( ! newNote.hidden ) newNote.textContent = `${ m.name }: go there once to be able to travel to it`;

	};
	goBtn.addEventListener( 'click', () => { const m = place; choose( null ); if ( m ) onTravel?.( m ); } );
	let W = 0, H = 0, dpr = 1, cx = 0, cz = 0, scale = 0, fitted = false, active = false, timer = 0, waypoint = null;
	const minScale = () => Math.min( W, H ) / ( half * 2.1 );
	const resize = () => {

		const r = cv.getBoundingClientRect();
		dpr = Math.min( 2, devicePixelRatio || 1 );
		W = Math.round( r.width * dpr ); H = Math.round( r.height * dpr );
		if ( ! W || ! H ) return;
		cv.width = W; cv.height = H;
		if ( ! fitted ) { scale = minScale(); fitted = true; }
		scale = Math.max( scale, minScale() );
		draw();

	};
	new ResizeObserver( resize ).observe( cv );
	const toWorld = ( px, py ) => [ cx + ( px * dpr - W / 2 ) / scale, cz + ( py * dpr - H / 2 ) / scale ];
	const toScreen = ( x, z ) => [ W / 2 + ( x - cx ) * scale, H / 2 + ( z - cz ) * scale ];
	const clampView = () => { const lim = half * 1.05; cx = Math.max( - lim, Math.min( lim, cx ) ); cz = Math.max( - lim, Math.min( lim, cz ) ); };
	const zoom = ( f, px = W / 2 / dpr, py = H / 2 / dpr ) => {

		const [ wx, wz ] = toWorld( px, py );
		scale = Math.min( 6 * dpr, Math.max( minScale(), scale * f ) );
		cx = wx - ( px * dpr - W / 2 ) / scale; cz = wz - ( py * dpr - H / 2 ) / scale;
		clampView(); draw();

	};

	function draw() {

		if ( ! W || ! H ) return;
		ctx.fillStyle = '#16232c';
		ctx.fillRect( 0, 0, W, H );
		ctx.save();
		ctx.translate( W / 2, H / 2 ); ctx.scale( scale, scale ); ctx.translate( - cx, - cz );
		ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
		for ( const l of layers ) drawLayer( ctx, l );
		ctx.restore();
		// the edge of the world, and a 1 km grid (500 m close up) with its labels along the top and the left
		const [ ex0, ez0 ] = toScreen( - half, - half ), [ ex1, ez1 ] = toScreen( half, half );
		ctx.strokeStyle = 'rgba(255, 255, 255, .55)'; ctx.lineWidth = 1.5 * dpr; ctx.setLineDash( [ 6 * dpr, 5 * dpr ] );
		ctx.strokeRect( ex0, ez0, ex1 - ex0, ez1 - ez0 );
		ctx.setLineDash( [] );
		const step = scale / dpr > 0.25 ? 500 : 1000;
		ctx.strokeStyle = 'rgba(255, 255, 255, .13)'; ctx.lineWidth = 1 * dpr;
		ctx.font = `600 ${ 10 * dpr }px system-ui, sans-serif`; ctx.fillStyle = 'rgba(255, 255, 255, .6)';
		const [ wx0, wz0 ] = toWorld( 0, 0 ), [ wx1, wz1 ] = toWorld( W / dpr, H / dpr );
		ctx.textAlign = 'left'; ctx.textBaseline = 'top';
		for ( let gx = Math.ceil( Math.max( wx0, - half ) / step ) * step; gx <= Math.min( wx1, half ); gx += step ) {

			const [ sx ] = toScreen( gx, 0 );
			ctx.beginPath(); ctx.moveTo( sx, Math.max( 0, ez0 ) ); ctx.lineTo( sx, Math.min( H, ez1 ) ); ctx.stroke();
			if ( gx > - half ) ctx.fillText( fmt( gx ), sx + 3 * dpr, Math.max( 0, ez0 ) + 3 * dpr );

		}
		for ( let gz = Math.ceil( Math.max( wz0, - half ) / step ) * step; gz <= Math.min( wz1, half ); gz += step ) {

			const [ , sy ] = toScreen( 0, gz );
			ctx.beginPath(); ctx.moveTo( Math.max( 0, ex0 ), sy ); ctx.lineTo( Math.min( W, ex1 ), sy ); ctx.stroke();
			if ( gz > - half ) ctx.fillText( fmt( gz ), Math.max( 0, ex0 ) + 3 * dpr, sy + 3 * dpr );

		}

		// markers; then the names under them — mine first, then the players', then the spawn's, each only where it
		// doesn't cover one already written
		const order = { village: - 1, spawn: 0, waypoint: 1, player: 2, me: 3 }, list = [ ...markers() ];
		for ( const m of [ ...list ].sort( ( a, b ) => order[ a.kind ] - order[ b.kind ] ) ) { const [ sx, sy ] = toScreen( m.x, m.z ); marker( ctx, m, sx, sy, dpr * 1.15, m.facing ?? 0 ); }
		ctx.font = `700 ${ 11 * dpr }px system-ui, sans-serif`;
		ctx.textAlign = 'center'; ctx.textBaseline = 'top';
		const taken = [];
		for ( const m of [ ...list ].sort( ( a, b ) => order[ b.kind ] - order[ a.kind ] ) ) {

			const label = m.kind === 'spawn' ? 'Spawn' : m.kind === 'me' || m.kind === 'player' || m.kind === 'village' ? m.name : '';
			if ( ! label ) continue;
			const [ sx, sy ] = toScreen( m.x, m.z ), tw = ctx.measureText( label ).width;
			const box = [ sx - tw / 2 - 5 * dpr, sy + 11 * dpr, tw + 10 * dpr, 16 * dpr ];
			if ( taken.some( ( t ) => box[ 0 ] < t[ 0 ] + t[ 2 ] && t[ 0 ] < box[ 0 ] + box[ 2 ] && box[ 1 ] < t[ 1 ] + t[ 3 ] && t[ 1 ] < box[ 1 ] + box[ 3 ] ) ) continue;
			taken.push( box );
			ctx.fillStyle = 'rgba(14, 20, 26, .78)';
			ctx.beginPath(); ctx.roundRect( ...box, 8 * dpr ); ctx.fill();
			ctx.fillStyle = m.kind === 'spawn' ? '#f4f1e6' : m.color;
			ctx.fillText( label, sx, box[ 1 ] + 2.5 * dpr );

		}

		// a compass rose (top right): north up
		const rx = W - 30 * dpr, ry = 30 * dpr, rr = 17 * dpr;
		ctx.fillStyle = 'rgba(16, 24, 31, .8)';
		ctx.beginPath(); ctx.arc( rx, ry, rr + 5 * dpr, 0, TAU ); ctx.fill();
		ctx.beginPath(); ctx.moveTo( rx, ry - rr ); ctx.lineTo( rx + 5 * dpr, ry ); ctx.lineTo( rx - 5 * dpr, ry ); ctx.closePath(); ctx.fillStyle = '#ff6f5e'; ctx.fill();
		ctx.beginPath(); ctx.moveTo( rx, ry + rr ); ctx.lineTo( rx + 5 * dpr, ry ); ctx.lineTo( rx - 5 * dpr, ry ); ctx.closePath(); ctx.fillStyle = '#f4f1e6'; ctx.fill();
		ctx.font = `800 ${ 10 * dpr }px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#f4f1e6';
		ctx.fillText( 'N', rx, ry - rr - 9 * dpr );

	}

	// drag to move, click to set (or clear) the waypoint
	let drag = null;
	cv.addEventListener( 'pointerdown', ( e ) => { drag = { x: e.clientX, y: e.clientY, cx, cz, moved: false }; cv.setPointerCapture( e.pointerId ); } );
	cv.addEventListener( 'pointermove', ( e ) => {

		const r = cv.getBoundingClientRect(), [ wx, wz ] = toWorld( e.clientX - r.left, e.clientY - r.top );
		at.textContent = Math.abs( wx ) <= half && Math.abs( wz ) <= half ? `X ${ fmt( wx ) }   Z ${ fmt( wz ) }` : '';
		if ( ! drag ) return;
		const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
		if ( Math.hypot( dx, dy ) > 4 ) drag.moved = true;
		if ( drag.moved ) { cx = drag.cx - dx * dpr / scale; cz = drag.cz - dy * dpr / scale; clampView(); draw(); }

	} );
	cv.addEventListener( 'pointerup', ( e ) => {

		if ( drag && ! drag.moved ) {

			const r = cv.getBoundingClientRect(), [ wx, wz ] = toWorld( e.clientX - r.left, e.clientY - r.top );
			const hit = waypoint && Math.hypot( ( waypoint[ 0 ] - wx ) * scale, ( waypoint[ 1 ] - wz ) * scale ) < 14 * dpr;
			const near = onTravel ? markers().filter( ( m ) => m.kind === 'village' || m.kind === 'spawn' ).map( ( m ) => [ Math.hypot( ( m.x - wx ) * scale, ( m.z - wz ) * scale ), m ] ).sort( ( a, b ) => a[ 0 ] - b[ 0 ] )[ 0 ] : null;
			const on = near && near[ 0 ] < 16 * dpr ? near[ 1 ] : null;
			choose( on );
			if ( on?.been ) { /* (the button, not a waypoint) */ } else if ( hit ) api.setWaypoint( null ); else if ( Math.abs( wx ) <= half && Math.abs( wz ) <= half ) api.setWaypoint( [ Math.round( wx ), Math.round( wz ) ] );

		}

		drag = null;

	} );
	cv.addEventListener( 'pointerleave', () => { at.textContent = ''; } );
	cv.addEventListener( 'wheel', ( e ) => { e.preventDefault(); const r = cv.getBoundingClientRect(); zoom( Math.exp( - e.deltaY * 0.0016 ), e.clientX - r.left, e.clientY - r.top ); }, { passive: false } );
	el.querySelector( '.zin' ).addEventListener( 'click', () => zoom( 1.6 ) );
	el.querySelector( '.zout' ).addEventListener( 'click', () => zoom( 1 / 1.6 ) );
	el.querySelector( '.mine' ).addEventListener( 'click', () => { const p = me(); cx = p.x; cz = p.z; scale = Math.max( scale, 0.5 * dpr ); clampView(); draw(); } );
	clearBtn.addEventListener( 'click', () => api.setWaypoint( null ) );

	const api = {
		el,
		get waypoint() { return waypoint; },
		setWaypoint( w ) { waypoint = w; clearBtn.hidden = ! w; onWaypoint( w ); draw(); },
		// shown: redrawn ~10 times a second (the players move); hidden: not at all
		setActive( v ) {

			if ( v === active ) return;
			active = v;
			clearInterval( timer );
			choose( null );
			if ( v ) { requestAnimationFrame( resize ); timer = setInterval( draw, 100 ); } // (the view as it was left; at first, the whole world)

		}
	};
	return api;

}
