const defaults = {
  chat: { gain: 7.5, floor: -37, attack: 35, release: 78 },
  mic: { gain: 10, floor: -42, attack: 40, release: 100 },
  file: { gain: 7.5, floor: -42, attack: 35, release: 78 },
};
const limits = { gain: [1, 24], floor: [-65, -20], attack: [15, 150], release: [30, 260] };
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function profile(mode, values) {
  const fallback = defaults[mode] ?? defaults.chat;
  return Object.fromEntries(Object.entries(limits).map(([key, [min, max]]) => [
    key, Number.isFinite(values?.[key]) ? clamp(values[key], min, max) : fallback[key],
  ]));
}

function measureRms(samples) {
  let squares = 0;
  for (const sample of samples) squares += sample * sample;
  return samples.length ? Math.sqrt(squares / samples.length) : 0;
}

function mouthOpening(current, rms, dt, options) {
  const floor = 10 ** (options.floor / 20);
  const target = clamp((rms - floor) * options.gain, 0, 0.95);
  const response = target > current ? options.attack : options.release;
  const opening = current + (target - current) * (1 - Math.exp(-dt * 1000 / response));
  return opening < 0.004 ? 0 : opening;
}

module.exports = { profile, measureRms, mouthOpening };
