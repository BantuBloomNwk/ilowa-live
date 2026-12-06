// Builds the match screen into app/dist. VITE_API is the keeper's public address.
export default { root: new URL('.', import.meta.url).pathname, build: { outDir: 'dist', emptyOutDir: true, target: 'es2022' } };
