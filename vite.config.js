import { defineConfig } from 'vite';
import { cpSync } from 'node:fs';
import { resolve } from 'node:path';

const root = import.meta.dirname;

// a build is a static site (GitHub Pages). public/ (models, textures) is copied by Vite itself; three's Draco and
// Basis decoders (served from node_modules by the dev server) are copied next to it
const copyDecoders = {
	name: 'copy-decoders',
	apply: 'build',
	closeBundle() {

		for ( const lib of [ 'draco', 'basis' ] ) cpSync( resolve( root, 'node_modules/three/examples/jsm/libs', lib ), resolve( root, 'dist/libs', lib ), { recursive: true } );

	}
};

export default defineConfig( {
	base: './', // relative: the build runs from any folder (https://<user>.github.io/<repo>/)
	plugins: [ copyDecoders ],
	build: { target: 'esnext', rollupOptions: { input: { main: resolve( root, 'index.html' ), netlab: resolve( root, 'netlab.html' ) } } },
	worker: { format: 'es' },
	// pre-bundle the three entry points up front (one discovered late makes a long-running dev server answer
	// 504 "Outdated Optimize Dep")
	optimizeDeps: { include: [ 'three', 'three/webgpu', 'three/tsl', 'three/addons/utils/BufferGeometryUtils.js', 'three/addons/utils/MeshletGeometryUtils.js', 'three/addons/pipelines/MeshletDrawingPipeline.js', '@poki/netlib', '@dimforge/rapier3d-compat' ] },
	server: { port: 5180, strictPort: true }
} );
