// Sliding on ice (engine/ice.js): she keeps the way she had, and her feet only slowly change it — off slowly, a wide
// turn, a long glide after letting go. Crouched, she glides further still. Pure: a velocity in, a velocity out.
//
//   slip( v, want, { dt, steering, crouch, air } )    v, want: { x, z } m/s (v is changed: it's hers now)

const GRIP = 1.15, GLIDE = 0.42, CROUCH = 0.16, AIR = 0.5; // 1/s: how fast her speed comes to what her feet want

export function slip( v, want, { dt, steering = true, crouch = false, air = false } ) {

	const k = 1 - Math.exp( - ( air ? AIR : steering ? GRIP : crouch ? CROUCH : GLIDE ) * dt );
	v.x += ( want.x - v.x ) * k; v.z += ( want.z - v.z ) * k;
	if ( ! steering && Math.hypot( v.x, v.z ) < 0.12 ) v.x = v.z = 0;
	return v;

}
