export function createCallAudio() {
  let context;
  try {
    context = new AudioContext();
  } catch {
    return null;
  }

  const meters = new Map();
  const tones = new Set();
  let ringing;

  function playTones(frequencies, offset, duration, volume) {
    if (context.state !== "running") return;
    const at = context.currentTime + offset;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(volume / frequencies.length, at + 0.012);
    gain.gain.setValueAtTime(volume / frequencies.length, at + duration - 0.035);
    gain.gain.linearRampToValueAtTime(0, at + duration);
    gain.connect(context.destination);

    let remaining = frequencies.length;
    for (const frequency of frequencies) {
      const tone = context.createOscillator();
      tone.frequency.value = frequency;
      tone.connect(gain);
      tones.add(tone);
      tone.onended = () => {
        tones.delete(tone);
        tone.disconnect();
        if (--remaining === 0) gain.disconnect();
      };
      tone.start(at);
      tone.stop(at + duration);
    }
  }

  function stopRinging() {
    clearInterval(ringing);
    ringing = undefined;
    for (const tone of tones) tone.stop();
    tones.clear();
  }

  function detach(track, channel) {
    const meter = meters.get(channel);
    if (!meter || meter.track !== track) return;
    meter.source.disconnect();
    meter.analyser.disconnect();
    meters.delete(channel);
  }

  function close() {
    stopRinging();
    for (const [channel, { track }] of meters) detach(track, channel);
    if (context.state !== "closed") context.close().catch(() => {});
  }

  const ring = () => {
    playTones([400, 450], 0, 0.36, 0.05);
    playTones([400, 450], 0.56, 0.36, 0.05);
  };
  ringing = setInterval(ring, 3200);
  context.resume().then(() => {
    if (ringing !== undefined) ring();
  }).catch(() => {});

  return {
    stopRinging,
    attach(track, channel) {
      const existing = meters.get(channel);
      if (existing?.track === track) return;
      if (existing) detach(existing.track, channel);
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      const source = context.createMediaStreamSource(new MediaStream([track]));
      source.connect(analyser);
      meters.set(channel, { track, source, analyser, samples: new Float32Array(analyser.fftSize) });
    },
    detach,
    level(channel) {
      const meter = meters.get(channel);
      if (!meter || !meter.track.enabled || meter.track.muted || meter.track.readyState !== "live") return 0;
      meter.analyser.getFloatTimeDomainData(meter.samples);
      let squares = 0;
      for (const sample of meter.samples) squares += sample * sample;
      const rms = Math.sqrt(squares / meter.samples.length);
      return Math.min(1, Math.sqrt(Math.max(0, rms - 0.006)) * 1.65);
    },
    finish() {
      stopRinging();
      playTones([520], 0, 0.09, 0.045);
      playTones([350], 0.105, 0.13, 0.04);
      setTimeout(close, 270);
    },
    close,
  };
}
