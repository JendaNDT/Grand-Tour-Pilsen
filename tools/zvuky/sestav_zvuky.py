#!/usr/bin/env python3
"""Sestaví zvukové balíky aut z nahrávek stažených z Freesoundu.

Čte tools/zvuky/balicky.json a soubory v data-raw/zvuky/freesound/. Z každé nahrávky
vystřihne úsek, sjednotí hlasitost, udělá z něj plynulou smyčku a změří výšku tónu.
Výstup jde nejdřív do data-raw/kandidat/zvuky/ a s --prevzit do public/audio/auta/.
S --jen=niceni sestaví jen vyjmenované balíky, ostatní převezme beze změny z public/audio/auta/,
takže jejich nahrávky nemusí být stažené.

Balík je jeden soubor MP3. Na jeho začátku je krátký značkovací impulz: hra podle něj
zjistí, o kolik kodér MP3 posunul zvuk, a přesně tak posune všechny smyčky.
"""
import argparse
import json
from pathlib import Path
import shutil
import subprocess

import numpy as np

RATE = 44100
MARK_AT = 0.1  # s, poloha značkovacího impulzu
GAP = 0.25  # s ticha mezi úseky
TARGET_RMS = 10 ** (-20 / 20)
PEAK = 10 ** (-1 / 20)
ROOT = Path(__file__).resolve().parents[2]


def ffmpeg():
    path = shutil.which("ffmpeg")
    if path:
        return path
    import imageio_ffmpeg  # záloha, pokud systém ffmpeg nemá

    return imageio_ffmpeg.get_ffmpeg_exe()


def decode(path):
    """Dekóduje libovolný zvukový soubor na mono float32 při RATE."""
    raw = subprocess.run(
        [ffmpeg(), "-loglevel", "error", "-i", str(path), "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"],
        check=True, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32).astype(np.float64)


def harmonic_peak(signal, rate=RATE, low=18.0, high=320.0, harmonics=4):
    """Kmitočet, jehož násobky mají ve spektru největší součet (násobek k s vahou 1/k)."""
    x = signal - np.mean(signal)
    n = 1 << int(np.ceil(np.log2(len(x) * 4)))
    spectrum = np.abs(np.fft.rfft(x * np.hanning(len(x)), n))
    bins = np.arange(len(spectrum)) * rate / n
    candidates = np.arange(low, high, 0.25)
    score = sum(np.interp(candidates * k, bins, spectrum) / k for k in range(1, harmonics + 1))
    return float(candidates[int(np.argmax(score))])


def fundamental(signal, rate=RATE, window=0.6):
    """Základní kmitočet (Hz) jako medián přes úseky. Pro motor je to kmitočet zážehů."""
    size = int(window * rate)
    if len(signal) <= size:
        return harmonic_peak(signal, rate)
    starts = range(0, len(signal) - size + 1, size // 2)
    return float(np.median([harmonic_peak(signal[a:a + size], rate) for a in starts]))


def rpm_from_frequency(frequency, cylinders=4):
    """Čtyřdobý motor zažehne každý válec jednou za dvě otáčky."""
    return frequency * 120 / cylinders


def highpass(signal, cutoff=30.0, rate=RATE):
    """Odstraní dunění mikrofonu pod hranicí slyšitelnosti motoru (dva průchody, bez posunu fáze)."""
    alpha = 1 / (1 + 2 * np.pi * cutoff / rate)

    def once(x):
        out = np.empty_like(x)
        out[0] = 0.0
        prev_x = x[0]
        prev_y = 0.0
        for i in range(1, len(x)):
            prev_y = alpha * (prev_y + x[i] - prev_x)
            prev_x = x[i]
            out[i] = prev_y
        return out

    return once(once(signal)[::-1])[::-1]


def flatten(signal, rate, window=0.5):
    """Vyrovná pomalé kolísání hlasitosti (např. průjezd kolem mikrofonu). Klouzavé RMS
    v okně `window` s se srovná na průměr, rychlé změny (údery, tón) zůstanou."""
    n = max(1, int(window * rate))
    power = np.convolve(signal ** 2, np.ones(n) / n, mode="same")
    envelope = np.sqrt(np.maximum(power, 1e-12))
    return signal * (np.sqrt(np.mean(signal ** 2)) / envelope)


def level(item):
    """Cílová hlasitost úseku: `uroven` v dBFS (průměr RMS), jinak −20 dBFS."""
    return 10 ** (item["uroven"] / 20) if "uroven" in item else TARGET_RMS


def normalize(signal, target=TARGET_RMS):
    rms = np.sqrt(np.mean(signal ** 2))
    if rms <= 1e-6:
        raise ValueError("Úsek je tichý.")
    out = signal * (target / rms)
    peak = np.max(np.abs(out))
    if peak > PEAK:
        out *= PEAK / peak
    return out


def make_loop(signal, start, end, fade, rate=RATE):
    """Smyčka délky end-start. Úsek za koncem se prolne do začátku, takže šev je plynulý."""
    a, b, f = int(start * rate), int(end * rate), int(fade * rate)
    if f <= 0 or a < 0 or b + f > len(signal) or b - a <= 2 * f:
        raise ValueError(f"Výřez {start}–{end} s s prolnutím {fade} s se do nahrávky nevejde.")
    loop = signal[a:b].copy()
    t = (np.arange(f) + 0.5) / f
    fade_in, fade_out = np.sin(t * np.pi / 2), np.cos(t * np.pi / 2)
    loop[:f] = signal[a:a + f] * fade_in + signal[b:b + f] * fade_out
    return loop


def seam_jump(loop):
    """Skok na švu smyčky ve srovnání s běžným rozdílem sousedních vzorků."""
    steps = np.abs(np.diff(loop))
    typical = np.percentile(steps, 99) + 1e-9
    return abs(loop[0] - loop[-1]) / typical


def one_shot(signal, start, end, rate=RATE, fade=0.01):
    a, b = int(start * rate), min(len(signal), int(end * rate))
    clip = signal[a:b].copy()
    f = min(int(fade * rate), len(clip) // 4)
    if f:
        clip[:f] *= np.linspace(0, 1, f)
        clip[-f:] *= np.linspace(1, 0, f)
    return clip


def build_pack(config, sources_dir, rate=RATE):
    """Vrátí (pcm, index). Index obsahuje časy v sekundách od začátku dekódovaného balíku."""
    pieces = [np.zeros(int(MARK_AT * rate))]
    mark = np.zeros(int((GAP + MARK_AT) * rate))
    mark[0] = 0.9
    mark[1] = -0.9
    pieces.append(mark)
    position = sum(len(piece) for piece in pieces)
    index = {"znacka": MARK_AT, "vrstvy": {}, "jednorazove": {}}
    cache = {}
    for item in config["vrstvy"]:
        source = item["zdroj"]
        if source not in cache:
            cache[source] = decode(Path(sources_dir) / f"{source}.mp3")
        # Filtruje se jen okolí výřezu, dlouhé nahrávky by se jinak počítaly zbytečně dlouho.
        start, end = item["vyrez"]
        margin = int(0.5 * rate)
        first = max(0, int(start * rate) - margin)
        signal = highpass(cache[source][first:int((end + item.get("prolnuti", 0.06)) * rate) + margin])
        start, end = start - first / rate, end - first / rate
        if item.get("smycka", True):
            fade = item.get("prolnuti", 0.06)
            if item.get("vyrovnat"):
                signal = flatten(signal, rate)
            clip = normalize(make_loop(signal, start, end, fade, rate), level(item))
            jump = seam_jump(clip)
            if jump > 1.5:
                raise ValueError(f"{item['nazev']}: skok na švu smyčky {jump:.2f}")
            entry = {"zacatek": position / rate, "konec": (position + len(clip)) / rate, "zdroj": source}
            if item.get("druh") == "motor":
                f0 = fundamental(clip, rate)
                entry["f0"] = round(f0, 2)
                measured = round(rpm_from_frequency(f0, item.get("valce", 4)))
                # Ruční otáčky mají přednost: z názvu nahrávky nebo tam, kde tón přehluší dunění.
                entry["otacky"] = item.get("otacky", measured)
                entry["zmereno"] = measured
                entry["plyn"] = item.get("plyn", "both")
            for key in ("pohled", "povrch", "druh", "profil", "rychlost", "vuz"):
                if key in item:
                    entry[key] = item[key]
            index["vrstvy"][item["nazev"]] = entry
        else:
            clip = one_shot(signal, start, end)
            if "spicka" in item:
                # Krátké nárazy se srovnají podle špičky (dB pod plnou úrovní), ne podle průměru.
                clip = clip * (10 ** (item["spicka"] / 20) / max(np.max(np.abs(clip)), 1e-9))
            else:
                clip = normalize(clip, level(item))
            index["jednorazove"][item["nazev"]] = {
                "zacatek": position / rate, "konec": (position + len(clip)) / rate, "zdroj": source,
                **{key: item[key] for key in ("pohled", "profil", "druh", "sila") if key in item}}
        pieces += [clip, np.zeros(int(GAP * rate))]
        position += len(clip) + int(GAP * rate)
    pcm = np.concatenate(pieces).astype(np.float32)
    for entry in [*index["vrstvy"].values(), *index["jednorazove"].values()]:
        entry["zacatek"] = round(entry["zacatek"], 5)
        entry["konec"] = round(entry["konec"], 5)
    return pcm, index


def sources_info(packs, verified):
    """Autor, název, odkaz a licence každé použité nahrávky. Bez ověřené licence nic nesestaví."""
    used = sorted({item["zdroj"] for config in packs.values() for item in config["vrstvy"]})
    info = {}
    for source in used:
        entry = verified.get(source)
        if not entry or entry.get("licence") not in ("CC0 1.0", "CC BY 3.0", "CC BY 4.0"):
            raise ValueError(f"Nahrávka {source} nemá ověřenou licenci. Spusť stahni_freesound.mjs.")
        info[str(source)] = {key: entry[key] for key in ("autor", "nazev", "odkaz", "licence", "licenceOdkaz")}
    return info


def credits_text(sources):
    """Seznam autorů a licencí pro public/audio/auta/zdroje.txt (atribuce CC BY)."""
    lines = [
        "Plzeň naplno – zvuky aut z nahrávek",
        "",
        "Nahrávky pocházejí z Freesound.org. Hra z nich vystřihla úseky, odfiltrovala",
        "dunění pod 30 Hz, sjednotila hlasitost a udělala z nich smyčky (upraveno).",
        "",
    ]
    for source, info in sorted(sources.items(), key=lambda item: (item[1]["autor"].lower(), int(item[0]))):
        lines += [f"\u201e{info['nazev']}\u201c \u2013 {info['autor']}", f"  {info['odkaz']}",
                  f"  {info['licence']}, upraveno: {info['licenceOdkaz']}"]
    return "\n".join(lines) + "\n"


def pack_plan(names, only=None):
    """Pro každý balík (název, sestavit?). Bez `only` se sestaví všechny, neznámý název je chyba."""
    if only is not None:
        unknown = sorted(set(only) - set(names))
        if unknown:
            raise ValueError(f"Neznámé balíky: {', '.join(unknown)}")
    return [(name, only is None or name in only) for name in names]


def kept_pack(previous, name):
    """Záznam nesestavovaného balíku z dosavadního indexu."""
    if name not in previous:
        raise ValueError(f"Balík {name} v public/audio/auta/index.json chybí, sestav ho celý.")
    return previous[name]


def encode_mp3(pcm, path, rate=RATE, bitrate="96k"):
    subprocess.run(
        [ffmpeg(), "-y", "-loglevel", "error", "-f", "f32le", "-ar", str(rate), "-ac", "1", "-i", "-",
         "-codec:a", "libmp3lame", "-b:a", bitrate, str(path)],
        input=pcm.tobytes(), check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--zdroje", default=ROOT / "data-raw/zvuky/freesound")
    parser.add_argument("--balicky", default=ROOT / "tools/zvuky/balicky.json")
    parser.add_argument("--prevzit", action="store_true", help="zapsat do public/audio/auta/")
    parser.add_argument("--jen", help="sestavit jen tyto balíky (čárkou), ostatní převzít z public/audio/auta/")
    args = parser.parse_args()
    packs = json.loads(Path(args.balicky).read_text(encoding="utf-8"))["balicky"]
    public = ROOT / "public/audio/auta"
    out_dir = public if args.prevzit else ROOT / "data-raw/kandidat/zvuky"
    out_dir.mkdir(parents=True, exist_ok=True)
    only = set(args.jen.split(",")) if args.jen else None
    previous = json.loads((public / "index.json").read_text(encoding="utf-8")) if only else {}
    manifest = {}
    verified = {entry["id"]: entry for entry in json.loads(
        (ROOT / "tools/zvuky/zdroje.json").read_text(encoding="utf-8"))["zvuky"]}
    manifest["zdroje"] = sources_info(packs, verified)
    for name, build in pack_plan(list(packs), only):
        if not build:
            manifest[name] = kept_pack(previous, name)
            if out_dir != public:
                shutil.copyfile(public / manifest[name]["soubor"], out_dir / manifest[name]["soubor"])
            print(f"{manifest[name]['soubor']}: převzato beze změny")
            continue
        config = packs[name]
        pcm, index = build_pack(config, args.zdroje)
        file = f"{name}.mp3"
        encode_mp3(pcm, out_dir / file)
        manifest[name] = {"soubor": file, **index}
        size = (out_dir / file).stat().st_size
        print(f"{file}: {len(pcm) / RATE:.1f} s, {size / 1024:.0f} kB")
        for layer, entry in index["vrstvy"].items():
            if "otacky" in entry:
                print(f"  {layer}: {entry['f0']} Hz ≈ {entry['otacky']} ot./min")
    (out_dir / "zdroje.txt").write_text(credits_text(manifest["zdroje"]), encoding="utf-8")
    (out_dir / "index.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
