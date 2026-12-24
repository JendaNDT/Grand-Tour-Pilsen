import * as THREE from 'three/webgpu';

// Každý tvar má souvislou řadu živých trsů. Buňka si pamatuje jejich místa i po přesunu.
export class GrassBatch {
  constructor(material, positions, height, original, spread = null) {
    this.positions = positions;
    this.spread = spread;
    this.height = height;
    this.stride = original ? 4 : 10;
    this.owners = [];
    this.dirty = [];
    this.mesh = new THREE.Mesh(this.geometry(256), material);
    // WebGPU při prvním vykreslení vytvoří celý buffer, ale ponechá na něm zapsané rozsahy.
    this.mesh.onAfterRender = () => this.buffer.clearUpdateRanges();
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.visible = false;
  }

  geometry(capacity) {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.computeVertexNormals();
    const buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(capacity * this.stride), this.stride);
    // Výchozí usage dovoluje WebGPU přeskočit celý přenos, pokud se verze dat nezměnila.
    geometry.setAttribute('grassRoot', new THREE.InterleavedBufferAttribute(buffer, 4, 0));
    if (this.stride === 10) {
      const tips = this.positions.filter((_, i) => i % 3 === 1).map((y) => y / this.height);
      geometry.setAttribute('grassBlade', new THREE.Float32BufferAttribute(tips, 1));
      geometry.setAttribute('grassSpread', new THREE.Float32BufferAttribute(this.spread, 4));
      geometry.setAttribute('grassLook', new THREE.InterleavedBufferAttribute(buffer, 4, 4));
      geometry.setAttribute('grassSlope', new THREE.InterleavedBufferAttribute(buffer, 2, 8));
    }
    const count = this.owners.length;
    const indices = new Uint32Array(capacity);
    if (this.buffer) {
      buffer.array.set(this.buffer.array.subarray(0, count * this.stride));
      indices.set(this.ownerIndices);
    }
    this.ownerIndices = indices;
    this.buffer = buffer;
    geometry.instanceCount = count;
    return geometry;
  }

  append(slots, data, i) {
    const slot = this.owners.length;
    if (slot === this.buffer.count) {
      const old = this.mesh.geometry;
      this.mesh.geometry = this.geometry(slot * 2);
      old.dispose();
    }
    const offset = slot * this.stride;
    for (let k = 0; k < 4; k++) this.buffer.array[offset + k] = data[i * 4 + k];
    for (let k = 4; k < this.stride; k++) this.buffer.array[offset + k] = data.looks[i * 6 + k - 4];
    this.owners.push(slots);
    this.ownerIndices[slot] = slots.length;
    slots.push(slot);
    this.mark(slot);
  }

  remove(slots) {
    while (slots.length) {
      const slot = slots.pop();
      const last = this.owners.length - 1;
      const owner = this.owners.pop();
      if (slot === last) continue;
      const index = this.ownerIndices[last];
      owner[index] = slot;
      this.owners[slot] = owner;
      this.ownerIndices[slot] = index;
      this.buffer.array.copyWithin(slot * this.stride, last * this.stride, (last + 1) * this.stride);
      this.mark(slot);
    }
  }

  mark(slot) {
    const last = this.dirty.at(-1);
    if (last && last.end === slot) last.end++;
    else if (last && last.start === slot + 1) last.start--;
    else this.dirty.push({ start: slot, end: slot + 1 });
  }

  flush() {
    const count = this.owners.length;
    this.mesh.geometry.instanceCount = count;
    this.mesh.visible = count > 0;
    if (!this.dirty.length) return;
    // Při více aktualizacích mezi snímky musí přežít i dosud neodeslané rozsahy.
    for (const { start, count } of this.buffer.updateRanges)
      this.dirty.push({ start: start / this.stride, end: (start + count) / this.stride });
    this.dirty.sort((a, b) => a.start - b.start);
    let end = -1;
    this.buffer.clearUpdateRanges();
    for (const range of this.dirty) {
      if (range.start >= count) break;
      const next = Math.min(range.end, count);
      if (range.start > end) this.buffer.addUpdateRange(range.start * this.stride, (next - range.start) * this.stride);
      else if (next > end) this.buffer.updateRanges.at(-1).count += (next - end) * this.stride;
      end = Math.max(end, next);
    }
    if (this.buffer.updateRanges.length) this.buffer.needsUpdate = true;
    this.dirty.length = 0;
  }
}
