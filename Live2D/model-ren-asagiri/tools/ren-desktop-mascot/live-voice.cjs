const builtInLiveVoices = new Set(['shida', 'marin', 'cedar']);

function isCustomLiveVoiceId(value) {
  return typeof value === 'string' && /^voice_[a-zA-Z0-9_-]{1,122}$/.test(value);
}

module.exports = { builtInLiveVoices, isCustomLiveVoiceId };
