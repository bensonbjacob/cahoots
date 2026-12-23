// Kept out of src/lib/runtime.ts: the web server imports that file and must never load the models.
/** transformers.js, keeping its model files in CAHOOTS_MODEL_DIR when set, so an upgrade doesn't download them again. */
export async function loadTransformers() {
  const t = await import('@huggingface/transformers')
  if (process.env.CAHOOTS_MODEL_DIR) t.env.cacheDir = process.env.CAHOOTS_MODEL_DIR
  return t
}
