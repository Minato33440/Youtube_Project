function comparableLatency(lastVoice, firstReply) {
  // A response overlapping the end of the question is not a valid waiting-time sample.
  if (!Number.isFinite(lastVoice) || !Number.isFinite(firstReply) || firstReply - lastVoice < 120) return null;
  return firstReply - lastVoice;
}

function median(values) {
  if (!values.length) return null;
  const ordered = [...values].sort((first, second) => first - second);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
}

function normalizedTranscript(text) {
  return text.normalize('NFKC').replace(/[\p{P}\p{Z}\s]/gu, '');
}

module.exports = { comparableLatency, median, normalizedTranscript };
