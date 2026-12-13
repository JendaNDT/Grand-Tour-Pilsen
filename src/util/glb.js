// Čtení binárního glTF 2.0 (GLB) bez knihoven. Stačí na vlastní modely projektu z Blenderu
// (sítě z trojúhelníků s polohami, normálami, indexy a barvou materiálu) a na model realistických
// postav E144 (public/models/postavy-mh.glb) s kvantovanými atributy Int8 a Int16. Přístup vrací
// syrová čísla; normalizaci (normalized) a měřítko si převádí čtenář modelu.

const GLB_MAGIC = 0x46546c67; // „glTF“
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const COMPONENTS = {
  5120: Int8Array,
  5121: Uint8Array,
  5122: Int16Array,
  5123: Uint16Array,
  5125: Uint32Array,
  5126: Float32Array,
};
const WIDTHS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

/** Rozdělí GLB na popis (JSON) a binární blok. Vyhodí chybu u poškozeného nebo zkráceného souboru. */
export function parseGlb(buffer) {
  const bytes = ArrayBuffer.isView(buffer)
    ? new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
    : new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== GLB_MAGIC) throw new Error('soubor není GLB');
  if (view.getUint32(4, true) !== 2) throw new Error('nepodporovaná verze glTF');
  const length = view.getUint32(8, true);
  if (length > bytes.byteLength) throw new Error('zkrácený GLB');
  let offset = 12,
    json = null,
    bin = null;
  while (offset + 8 <= length) {
    const size = view.getUint32(offset, true),
      type = view.getUint32(offset + 4, true),
      start = offset + 8;
    if (start + size > length) throw new Error('zkrácený blok GLB');
    const chunk = bytes.subarray(start, start + size);
    if (type === CHUNK_JSON) json = JSON.parse(new TextDecoder().decode(chunk));
    else if (type === CHUNK_BIN) bin = chunk;
    offset = start + size;
  }
  if (!json) throw new Error('GLB bez popisu');
  return { json, bin };
}

/** Vrátí hodnoty jednoho přístupu (accessor) jako nové typované pole. */
export function readAccessor({ json, bin }, index) {
  const accessor = json.accessors?.[index];
  const Type = COMPONENTS[accessor?.componentType],
    width = WIDTHS[accessor?.type];
  if (!Type || !width || accessor.sparse || !Number.isSafeInteger(accessor.count))
    throw new Error('nepodporovaný přístup ' + index);
  const view = json.bufferViews?.[accessor.bufferView];
  if (!view || view.buffer !== 0 || !bin) throw new Error('přístup ' + index + ' nemá data');
  if (view.byteStride && view.byteStride !== width * Type.BYTES_PER_ELEMENT)
    throw new Error('prokládaná data nejsou podporovaná');
  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0),
    end = start + accessor.count * width * Type.BYTES_PER_ELEMENT;
  if (end > (view.byteOffset ?? 0) + view.byteLength || end > bin.byteLength) throw new Error('přístup mimo data');
  return new Type(bin.buffer.slice(bin.byteOffset + start, bin.byteOffset + end));
}
