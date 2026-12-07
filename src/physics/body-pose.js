// Společné čtení těles Jolt pro pouliční vybavení.

/** Číselný klíč tělesa (index a pořadové číslo) pro mapy a hlášení nárazů. */
export function bodyKey(body) {
  return body.GetID().GetIndexAndSequenceNumber();
}

/** Poloha a natočení tělesa jako prostý objekt. */
export function readPose(body) {
  const p = body.GetPosition(),
    q = body.GetRotation();
  return { x: p.GetX(), y: p.GetY(), z: p.GetZ(), qx: q.GetX(), qy: q.GetY(), qz: q.GetZ(), qw: q.GetW() };
}
