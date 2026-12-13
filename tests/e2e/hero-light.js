// Měření světla na hlavní postavě (E144, krok 9): místo na slunci a ve stínu domu poblíž startu,
// snímek hrdiny zepředu a jas jeho částí (obličej, bunda, kalhoty) ve snímku.

/**
 * Najde poblíž startu místo na volné zemi na slunci (sun = true) nebo ve stínu domu (sun = false), kde je
 * i 4 m směrem ke slunci volno pro kameru. Stín se hledá v datech budov: paprsek ke slunci z bodů těla
 * a okolí ±1,5 m narazí na zeď (výška říms, ne hřebene) aspoň o 1 m nad paprskem; na slunci nenarazí
 * paprsek z žádného bodu ani o hřeben. Vrací { x, y, z, yaw } (hrdina obličejem ke slunci) nebo null.
 */
export function findSpot(page, sun, skip = 0) {
  return page.evaluate(
    ({ sun, skip }) => {
      const g = __game,
        w = g.world,
        s = g.env.sunDir;
      const h = Math.hypot(s.x, s.z),
        ux = s.x / h,
        uz = s.z / h,
        rise = s.y / h;
      const blocked = (x, y, z, heights, margin) => {
        for (let d = 0.5; d < 80; d += 0.5) {
          const i = w.buildingAt(x + ux * d, z + uz * d);
          if (i >= 0 && heights[i] > y + rise * d + margin) return true;
        }
        return false;
      };
      const free = (x, z) => w.buildingAt(x, z) < 0;
      const p = g.player;
      let found = 0;
      for (let r = 0; r < 120; r += 2)
        for (let a = 0; a < 64; a++) {
          const x = p.x + Math.cos((a / 64) * 2 * Math.PI) * r,
            z = p.z + Math.sin((a / 64) * 2 * Math.PI) * r;
          if (!free(x, z)) continue;
          let clear = true;
          for (let d = 0; d <= 4 && clear; d += 0.5) clear = free(x + ux * d, z + uz * d);
          if (!clear) continue;
          const y = w.heightAt(x, z);
          if (Math.abs(w.heightAt(x + ux * 2.4, z + uz * 2.4) - y) > 0.3) continue;
          let ok = true;
          for (const dy of [0.3, 1, 2.2])
            for (const dx of [-1.5, 0, 1.5])
              for (const dz of [-1.5, 0, 1.5]) {
                if (!ok) break;
                const px = x - uz * dx + ux * dz,
                  pz = z + ux * dx + uz * dz;
                ok = sun ? !blocked(px, y + dy, pz, w.bTop, -1) : blocked(px, y + dy, pz, w.bWall, 1);
              }
          if (ok && found++ === skip) return { x, z, y, yaw: Math.atan2(ux, uz) };
        }
      return null;
    },
    { sun, skip },
  );
}

/** Postaví hrdinu na místo obličejem ke slunci a vyfotí ho zepředu ze 2,4 m. Vrací PNG snímku. */
export async function heroView(page, spot, { hideHero = false } = {}) {
  await page.evaluate(
    async ({ spot, hideHero }) => {
      const g = __game,
        p = g.player;
      p.place(spot.x, spot.z);
      p.yaw = spot.yaw;
      p.sync(0);
      p.mesh.visible = !hideHero;
      const y = g.world.heightAt(spot.x, spot.z);
      const cam = [spot.x + Math.sin(spot.yaw) * 2.4, y + 1.35, spot.z + Math.cos(spot.yaw) * 2.4];
      for (let i = 0; i < 6; i++) {
        __view(...cam, spot.x, y + 1.0, spot.z);
        g.render();
        await new Promise(requestAnimationFrame);
      }
      __view(...cam, spot.x, y + 1.0, spot.z);
      await g.renderer.backend.device?.queue.onSubmittedWorkDone();
    },
    { spot, hideHero },
  );
  return page.screenshot({ type: 'png' });
}

/**
 * Jas a barvy částí hrdiny ve snímku (a jas dlažby vedle chodidel v `zeme`): maska z rozdílu snímků s hrdinou a bez něj, pásy výšky z kostry
 * (obličej mezi bradou a očima, bunda = žluté pixely hrudníku, kalhoty mezi kolenem a půlkou stehna).
 */
export async function heroStats(page, spot) {
  const withHero = await heroView(page, spot);
  const without = await heroView(page, spot, { hideHero: true });
  await page.evaluate(() => (__game.player.mesh.visible = true));
  return page.evaluate(
    async ({ a, b }) => {
      const decode = async (base64) => {
        const bitmap = await createImageBitmap(await (await fetch('data:image/png;base64,' + base64)).blob());
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext('2d');
        ctx.drawImage(bitmap, 0, 0);
        return ctx.getImageData(0, 0, bitmap.width, bitmap.height);
      };
      const [img, bg] = await Promise.all([decode(a), decode(b)]);
      const g = __game,
        mesh = g.player.mesh,
        body = mesh.userData.geo.kostra.body;
      mesh.updateMatrixWorld(true);
      const cam = g.camera;
      const toScreen = (point) => {
        const v = mesh.localToWorld(new cam.position.constructor(...point)).project(cam);
        return [((v.x + 1) / 2) * img.width, ((1 - v.y) / 2) * img.height];
      };
      const W = img.width;
      const at = (y) => toScreen([0, y, 0])[1];
      const center = toScreen([0, body.krk[1], 0])[0];
      const scale = Math.abs(at(0) - at(1)); // pixely na metr
      const bands = {
        obliceje: [at(body.oko1[1] - 0.005), at(body.krk[1] + 0.09), 0.05],
        bundy: [at(body.rameno1[1] - 0.04), at(body.pas[1] + 0.1), 0.3],
        kalhot: [at((body.kycel1[1] + body.koleno1[1]) / 2), at(body.koleno1[1] + 0.05), 0.22],
      };
      const hsv = (r, g, b) => {
        const max = Math.max(r, g, b),
          min = Math.min(r, g, b),
          d = max - min;
        let h = 0;
        if (d > 0) h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
        return [h * 60, max > 0 ? d / max : 0, max];
      };
      const out = { width: W, scale };
      for (const [name, [top, bottom, half]] of Object.entries(bands)) {
        let n = 0,
          luma = 0,
          rgb = [0, 0, 0];
        const x0 = Math.max(0, Math.round(center - half * scale)),
          x1 = Math.min(W - 1, Math.round(center + half * scale));
        for (let y = Math.round(top); y <= Math.round(bottom); y++)
          for (let x = x0; x <= x1; x++) {
            const i = 4 * (y * W + x);
            const r = img.data[i] / 255,
              gg = img.data[i + 1] / 255,
              bb = img.data[i + 2] / 255;
            const diff =
              Math.abs(img.data[i] - bg.data[i]) +
              Math.abs(img.data[i + 1] - bg.data[i + 1]) +
              Math.abs(img.data[i + 2] - bg.data[i + 2]);
            if (diff < 24) continue;
            if (name === 'bundy') {
              const [h, s] = hsv(r, gg, bb);
              if (h < 25 || h > 70 || s < 0.3) continue;
            }
            n++;
            luma += 0.2126 * r + 0.7152 * gg + 0.0722 * bb;
            rgb[0] += r;
            rgb[1] += gg;
            rgb[2] += bb;
          }
        rgb = rgb.map((c) => c / Math.max(1, n));
        out[name] = { n, luma: luma / Math.max(1, n), rgb, hsv: hsv(...rgb) };
      }
      // dlažba vedle chodidel (snímek bez hrdiny) pro porovnání stínu na zemi
      let ground = 0,
        count = 0;
      for (const side of [-1, 1]) {
        const [gx, gy] = toScreen([side * 0.75, 0.02, 0.3]);
        for (let y = Math.round(gy) - 6; y <= Math.round(gy) + 6; y++)
          for (let x = Math.round(gx) - 6; x <= Math.round(gx) + 6; x++) {
            const i = 4 * (y * W + x);
            ground += (0.2126 * bg.data[i] + 0.7152 * bg.data[i + 1] + 0.0722 * bg.data[i + 2]) / 255;
            count++;
          }
      }
      out.zeme = ground / count;
      return out;
    },
    { a: withHero.toString('base64'), b: without.toString('base64') },
  );
}
