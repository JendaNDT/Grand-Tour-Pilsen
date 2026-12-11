export const effectRange = {
  horn: 150,
  bell: 110,
  open: 39,
  close: 39,
  door: 31,
  crash: 83,
  body: 83,
  fall: 83,
  metal: 83,
  glass: 65,
  stone: 76,
  splash: 66,
  speech: 41,
  engine: 60,
  'horn-mhd': 150,
  hiss: 60,
  // Ničení (E142): sklo a dopad dílu slyšet jako náraz, oheň a vzplanutí dál.
  okno: 70,
  svetlo: 50,
  praskani: 60,
  dil: 65,
  vzplanuti: 90,
  fire: 75,
  // Skřípění plechu (E143): promáčknutí MHD jako náraz, dření o zeď a drhnutí po zemi o něco blíž.
  plech: 83,
  scrape: 70,
  grind: 60,
};

export function soundChannel(ctx, target) {
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  const panner = ctx.createStereoPanner();
  const gain = ctx.createGain();
  filter.connect(panner).connect(gain).connect(target);
  return {
    input: filter,
    panner,
    gain,
    apply(field, t, smooth) {
      if (smooth) {
        panner.pan.setTargetAtTime(field.pan, t, 0.045);
        filter.frequency.setTargetAtTime(field.lowpass, t, 0.05);
        gain.gain.setTargetAtTime(field.gain, t, 0.055);
      } else {
        panner.pan.value = field.pan;
        filter.frequency.value = field.lowpass;
        gain.gain.value = field.gain;
      }
    },
    disconnect() {
      filter.disconnect();
      panner.disconnect();
      gain.disconnect();
    },
  };
}
