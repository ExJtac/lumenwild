/**
 * @file The one door to Hugging Face models on the host. `@huggingface/transformers`
 * is an optional dependency: when it is missing, disabled (`HF_LOCAL=0`) or
 * fails to load, every caller gets `null` and falls back to its no-model path.
 * Models are cached under `DATA_DIR/models` so a redeploy does not re-download.
 * @module server/sim/hf
 */

import { join } from 'node:path';
import { CONFIG } from '../model.js';

/** The pending or finished load, shared by every caller. @type {?Promise<Object|null>} */
let loading = null;

/**
 * Load transformers.js once. Never throws.
 * @returns {Promise<Object|null>} The module (`pipeline`, `env`, …) or null.
 */
export function loadTransformers() {
  if (!CONFIG.hfLocal) return Promise.resolve(null);
  if (!loading) {
    loading = import('@huggingface/transformers')
      .then((m) => {
        m.env.cacheDir = join(CONFIG.dataDir, 'models');
        m.env.allowLocalModels = true;
        return m;
      })
      .catch(() => null);
  }
  return loading;
}

/** @returns {boolean} Whether local models are allowed at all. */
export const hfLocal = () => Boolean(CONFIG.hfLocal);

/** @returns {boolean} Whether the Inference API may be called (a token is set). */
export const hfRemote = () => Boolean(CONFIG.hfToken);
