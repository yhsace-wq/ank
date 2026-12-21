// Minimal protobuf reader: just enough to decode Anki's package metadata,
// media map, and notetype/template config blobs.

export function readFields(buf) {
  const out = [];
  let pos = 0;
  const readVarint = () => {
    let result = 0;
    let shift = 0;
    for (;;) {
      if (pos >= buf.length) throw new Error('protobuf: truncated varint');
      const b = buf[pos++];
      // Multiply instead of shifting so values above 2^31 stay correct.
      result += (b & 0x7f) * 2 ** shift;
      if ((b & 0x80) === 0) return result;
      shift += 7;
      if (shift > 63) throw new Error('protobuf: varint too long');
    }
  };
  while (pos < buf.length) {
    const key = readVarint();
    const field = Math.floor(key / 8);
    const wire = key & 7;
    if (wire === 0) {
      out.push({ field, wire, value: readVarint() });
    } else if (wire === 1) {
      out.push({ field, wire, value: buf.subarray(pos, pos + 8) });
      pos += 8;
    } else if (wire === 2) {
      const len = readVarint();
      if (pos + len > buf.length) throw new Error('protobuf: truncated bytes');
      out.push({ field, wire, value: buf.subarray(pos, pos + len) });
      pos += len;
    } else if (wire === 5) {
      out.push({ field, wire, value: buf.subarray(pos, pos + 4) });
      pos += 4;
    } else {
      throw new Error(`protobuf: unsupported wire type ${wire}`);
    }
  }
  return out;
}

const utf8 = new TextDecoder();

export function getString(fields, num) {
  const f = fields.find((x) => x.field === num && x.wire === 2);
  return f ? utf8.decode(f.value) : '';
}

export function getVarint(fields, num) {
  const f = fields.find((x) => x.field === num && x.wire === 0);
  return f ? f.value : 0;
}

export function getAll(fields, num) {
  return fields.filter((x) => x.field === num && x.wire === 2).map((x) => x.value);
}
