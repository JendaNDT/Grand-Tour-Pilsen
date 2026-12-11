import sys
from pathlib import Path
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools" / "zvuky"))
import sestav_zvuky as packs  # noqa: E402

RATE = packs.RATE


def engine(frequency, seconds=2.0, seed=1):
    """Napodobenina motoru: harmonické zážehů s náhodnou fází a trochou šumu."""
    rng = np.random.default_rng(seed)
    t = np.arange(int(seconds * RATE)) / RATE
    signal = sum(np.sin(2 * np.pi * frequency * k * t + rng.uniform(0, 6.28)) / k for k in range(1, 9))
    return signal + 0.05 * rng.standard_normal(len(t))


class FundamentalTest(unittest.TestCase):
    def test_vyska_tonu_odpovida_otackam_do_tri_procent(self):
        for rpm in (850, 1500, 2500, 3500, 5000, 6200):
            frequency = rpm * 4 / 120
            measured = packs.fundamental(engine(frequency))
            estimate = packs.rpm_from_frequency(measured, 4)
            self.assertLess(abs(estimate - rpm) / rpm, 0.03, f"{rpm}: {estimate:.0f}")

    def test_hluboke_huceni_pod_zakladem_nezmate_mereni(self):
        rng = np.random.default_rng(3)
        rumble = np.convolve(rng.standard_normal(RATE * 2), np.ones(400) / 20, "same")
        signal = engine(85) + 0.6 * rumble
        self.assertAlmostEqual(packs.fundamental(signal), 85, delta=85 * 0.03)


class HighpassTest(unittest.TestCase):
    def test_dunení_pod_30_hz_zeslabi_a_ton_motoru_zachova(self):
        t = np.arange(RATE) / RATE
        rumble, tone = np.sin(2 * np.pi * 8 * t), np.sin(2 * np.pi * 120 * t)
        rms = lambda x: np.sqrt(np.mean(x[RATE // 4:-RATE // 4] ** 2))  # noqa: E731
        self.assertLess(rms(packs.highpass(rumble)), 0.1 * rms(rumble))
        self.assertGreater(rms(packs.highpass(tone)), 0.9 * rms(tone))


class LoopTest(unittest.TestCase):
    def test_smycka_nema_skok_na_svu(self):
        signal = engine(53.3, 3)
        loop = packs.make_loop(signal, 0.37, 2.21, 0.06)
        self.assertEqual(len(loop), int(2.21 * RATE) - int(0.37 * RATE))
        self.assertLess(packs.seam_jump(loop), 1.0)
        # Bez prolnutí by stejný výřez na švu skočil.
        raw = signal[int(0.37 * RATE):int(2.21 * RATE)]
        self.assertGreater(packs.seam_jump(raw), packs.seam_jump(loop))

    def test_vyrez_mimo_nahravku_se_odmitne(self):
        with self.assertRaises(ValueError):
            packs.make_loop(engine(50, 1), 0.2, 0.99, 0.06)

    def test_vyrovnani_srovna_prujezd_a_zachova_ton(self):
        t = np.arange(4 * RATE) / RATE
        swell = 1 + 3 * np.sin(np.pi * t / 4)  # průjezd: hlasitost stoupne a klesne
        signal = swell * np.sin(2 * np.pi * 300 * t)
        flat = packs.flatten(signal, RATE)

        def spread(x):
            parts = [np.sqrt(np.mean(x[i:i + RATE // 2] ** 2)) for i in range(RATE // 2, 3 * RATE + 1, RATE // 2)]
            return 20 * np.log10(max(parts) / min(parts))

        self.assertGreater(spread(signal), 3)
        self.assertLess(spread(flat), 0.5)
        spectrum = np.abs(np.fft.rfft(flat[RATE:3 * RATE]))
        self.assertAlmostEqual(np.fft.rfftfreq(2 * RATE, 1 / RATE)[spectrum.argmax()], 300, delta=1)

    def test_hlasitost_se_sjednoti_a_vrchol_neprekroci_mez(self):
        quiet = 0.01 * engine(40)
        out = packs.normalize(quiet)
        self.assertAlmostEqual(np.sqrt(np.mean(out ** 2)), packs.TARGET_RMS, delta=0.01)
        loud = np.zeros(RATE)
        loud[::500] = 1
        self.assertLessEqual(np.max(np.abs(packs.normalize(loud))), packs.PEAK + 1e-9)
        with self.assertRaises(ValueError):
            packs.normalize(np.zeros(100))


class PackTest(unittest.TestCase):
    def test_balik_ma_znacku_a_casy_vrstev(self):
        original = packs.decode
        sources = {1: engine(30, 3), 2: engine(100, 3)}
        packs.decode = lambda path: sources[int(Path(path).stem)]
        try:
            pcm, index = packs.build_pack({"vrstvy": [
                {"nazev": "volnobeh", "zdroj": 1, "vyrez": [0.2, 1.8], "druh": "motor", "plyn": "both"},
                {"nazev": "vysoke", "zdroj": 2, "vyrez": [0.2, 1.8], "druh": "motor", "plyn": "on"},
                {"nazev": "rucne", "zdroj": 2, "vyrez": [0.2, 1.8], "druh": "motor", "otacky": 3100},
                {"nazev": "start", "zdroj": 2, "vyrez": [0, 1], "smycka": False},
                {"nazev": "naraz", "zdroj": 2, "vyrez": [1, 1.5], "smycka": False, "druh": "crash", "sila": "silny",
                 "spicka": -6},
            ]}, "x")
        finally:
            packs.decode = original
        mark = int(index["znacka"] * RATE)
        self.assertGreater(abs(pcm[mark]), 0.5)
        self.assertTrue(np.all(pcm[:mark] == 0))
        low, high = index["vrstvy"]["volnobeh"], index["vrstvy"]["vysoke"]
        self.assertAlmostEqual(low["otacky"], 900, delta=27)
        self.assertAlmostEqual(high["otacky"], 3000, delta=90)
        self.assertLess(low["konec"], high["zacatek"])
        self.assertAlmostEqual(high["konec"] - high["zacatek"], 1.6, delta=0.001)
        self.assertEqual(index["vrstvy"]["rucne"]["otacky"], 3100)
        self.assertAlmostEqual(index["vrstvy"]["rucne"]["zmereno"], 3000, delta=90)
        self.assertIn("start", index["jednorazove"])
        self.assertEqual(index["jednorazove"]["naraz"]["sila"], "silny")
        self.assertEqual(index["jednorazove"]["naraz"]["druh"], "crash")
        hit = index["jednorazove"]["naraz"]
        part = pcm[int(round(hit["zacatek"] * RATE)):int(round(hit["konec"] * RATE))]
        self.assertAlmostEqual(float(np.max(np.abs(part))), 10 ** (-6 / 20), delta=0.01)
        self.assertLessEqual(index["jednorazove"]["start"]["konec"] * RATE, len(pcm))


    def test_mhd_vrstva_nese_rychlost_profil_a_vlastni_hlasitost(self):
        original = packs.decode
        packs.decode = lambda path: engine(60, 4)
        try:
            pcm, index = packs.build_pack({"vrstvy": [
                {"nazev": "stani", "zdroj": 1, "vyrez": [0.5, 3.0], "druh": "stani", "profil": "tram",
                 "uroven": -26},
                {"nazev": "jizda", "zdroj": 1, "vyrez": [0.5, 3.0], "druh": "jizda", "profil": "tram",
                 "rychlost": 9, "vuz": "forcity"},
                {"nazev": "dvere", "zdroj": 1, "vyrez": [1, 2], "smycka": False, "druh": "open",
                 "profil": "bus", "uroven": -14},
            ]}, "x")
        finally:
            packs.decode = original
        layer = index["vrstvy"]["jizda"]
        self.assertEqual((layer["druh"], layer["profil"], layer["rychlost"], layer["vuz"]), ("jizda", "tram", 9, "forcity"))
        self.assertEqual(index["jednorazove"]["dvere"]["profil"], "bus")

        def rms(entry):
            part = pcm[int(round(entry["zacatek"] * RATE)):int(round(entry["konec"] * RATE))]
            return 20 * np.log10(np.sqrt(np.mean(part ** 2)))

        self.assertAlmostEqual(rms(index["vrstvy"]["stani"]), -26, delta=0.5)
        self.assertAlmostEqual(rms(layer), -20, delta=0.5)
        self.assertAlmostEqual(rms(index["jednorazove"]["dvere"]), -14, delta=0.5)


class SourcesTest(unittest.TestCase):
    def test_kazda_pouzita_nahravka_musi_mit_overenou_licenci(self):
        packs_config = {"auta": {"vrstvy": [{"zdroj": 1}, {"zdroj": 2}, {"zdroj": 1}]}}
        entry = {"autor": "A", "nazev": "N", "odkaz": "https://freesound.org/s/1/",
                 "licence": "CC0 1.0", "licenceOdkaz": "https://creativecommons.org/publicdomain/zero/1.0/"}
        info = packs.sources_info(packs_config, {1: {"id": 1, **entry}, 2: {"id": 2, **entry, "licence": "CC BY 4.0"}})
        self.assertEqual(sorted(info), ["1", "2"])
        self.assertEqual(info["2"]["licence"], "CC BY 4.0")
        with self.assertRaises(ValueError):
            packs.sources_info(packs_config, {1: {"id": 1, **entry}})
        with self.assertRaises(ValueError):
            packs.sources_info(packs_config, {1: {"id": 1, **entry}, 2: {"id": 2, **entry, "licence": "CC BY-NC"}})


class CreditsTest(unittest.TestCase):
    def test_seznam_zdroju_uvadi_autora_odkaz_licenci_a_upravu(self):
        text = packs.credits_text({"5": {"autor": "klankbeeld", "nazev": "inside car", "odkaz": "https://freesound.org/s/5/",
                                         "licence": "CC BY 4.0", "licenceOdkaz": "https://creativecommons.org/licenses/by/4.0/"}})
        for part in ("klankbeeld", "inside car", "https://freesound.org/s/5/", "CC BY 4.0, upraveno",
                     "https://creativecommons.org/licenses/by/4.0/"):
            self.assertIn(part, text)


if __name__ == "__main__":
    unittest.main()


class PackPlanTest(unittest.TestCase):
    def test_bez_vyberu_se_sestavi_vsechny_balicky(self):
        self.assertEqual(packs.pack_plan(["auta", "efekty"]), [("auta", True), ("efekty", True)])

    def test_vyber_sestavi_jen_vyjmenovane_a_zachova_poradi(self):
        plan = packs.pack_plan(["auta", "efekty", "niceni"], {"niceni"})
        self.assertEqual(plan, [("auta", False), ("efekty", False), ("niceni", True)])

    def test_neznamy_balik_je_chyba(self):
        with self.assertRaises(ValueError):
            packs.pack_plan(["auta"], {"nicení"})

    def test_prevzaty_balik_musi_byt_v_dosavadnim_indexu(self):
        previous = {"auta": {"soubor": "auta.mp3", "znacka": 0.1}}
        self.assertEqual(packs.kept_pack(previous, "auta")["soubor"], "auta.mp3")
        with self.assertRaises(ValueError):
            packs.kept_pack(previous, "niceni")
