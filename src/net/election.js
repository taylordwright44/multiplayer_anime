// Who should run the shared simulation. Pure: every peer evaluates it on the same facts and gets the same answer.
//
// members: [ { id, order } ] (the owner's roster; order: when they joined, the owner 0)
// status:  Map id → { ready, active, seen } (seen: when its last heartbeat arrived, ms; my own entry is always fresh)
// current: who runs it now (as this peer knows it)
// Returns an id, or null: nobody can (everyone tabbed out or loading) — the world waits.
// The owner whenever it can; otherwise whoever runs it keeps it while it can (no handover each time an earlier
// joiner comes back); otherwise the candidate who joined first.

export const STALE_MS = 2000;

export function isCandidate( id, status, me, now ) {

	const s = status.get( id );
	if ( ! s || ! s.ready || ! s.active ) return false;
	return id === me || now - s.seen < STALE_MS;

}

export function elect( { members, ownerId, status, me, now, current = null } ) {

	if ( isCandidate( ownerId, status, me, now ) ) return ownerId;
	if ( current !== null && isCandidate( current, status, me, now ) ) return current;
	let best = null;
	for ( const m of members ) if ( isCandidate( m.id, status, me, now ) && ( best === null || m.order < best.order ) ) best = m;
	return best?.id ?? null;

}
