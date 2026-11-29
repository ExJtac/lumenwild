/**
 * @file Pure signal helpers for the ears: resampling, mono mixing, transcript tidying.
 * @module voice/signal
 */

/**
 * Change the sample rate of a mono signal. Downsampling averages each output
 * sample's window of inputs (a box filter, so mic hiss does not alias);
 * upsampling interpolates linearly. Pure.
 * @param {ArrayLike<number>} samples Mono samples.
 * @param {number} fromRate Their rate in Hz.
 * @param {number} toRate The rate wanted in Hz.
 * @returns {Float32Array} The resampled signal; empty on bad input.
 */
export function resample(samples, fromRate, toRate) {
  const input = samples || [];
  const n = input.length;
  if (!n || !(fromRate > 0) || !(toRate > 0)) return new Float32Array(0);
  if (fromRate === toRate) return Float32Array.from(input);
  const ratio = fromRate / toRate;
  const m = Math.max(1, Math.round(n / ratio));
  const out = new Float32Array(m);
  for (let i = 0; i < m; i += 1) {
    if (ratio > 1) {
      const start = Math.min(n - 1, Math.floor(i * ratio));
      const end = Math.min(n, Math.max(start + 1, Math.floor((i + 1) * ratio)));
      let sum = 0;
      for (let k = start; k < end; k += 1) sum += input[k];
      out[i] = sum / (end - start);
    } else {
      const pos = i * ratio;
      const k = Math.floor(pos);
      const a = input[Math.min(k, n - 1)];
      const b = input[Math.min(k + 1, n - 1)];
      out[i] = a + (b - a) * (pos - k);
    }
  }
  return out;
}

/**
 * Average channels into one. Pure.
 * @param {ArrayLike<number>[]} channels One array per channel, equal lengths.
 * @returns {Float32Array} Mono.
 */
export function toMono(channels) {
  const list = (channels || []).filter((c) => c && c.length);
  if (!list.length) return new Float32Array(0);
  if (list.length === 1) return Float32Array.from(list[0]);
  const n = list[0].length;
  const out = new Float32Array(n);
  for (const c of list) for (let i = 0; i < n; i += 1) out[i] += c[i] / list.length;
  return out;
}

/**
 * Strip Whisper's bracketed noise tokens such as "[BLANK_AUDIO]" and tidy spaces.
 * @param {*} text The raw transcript.
 * @returns {string} Clean text, possibly empty.
 */
export function cleanTranscript(text) {
  return typeof text === 'string' ? text.replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim() : '';
}
