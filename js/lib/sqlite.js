// Minimal read-only SQLite 3 reader (table b-trees only), enough to read instrument
// project files such as ASTRA .afe6. No WAL support; files must be fully checkpointed.
// Usage:  const db = openSqlite(bytes); db.tableNames(); db.rows('MyTable')

export function openSqlite(bytes) {
  const head = new TextDecoder().decode(bytes.subarray(0, 15));
  if (head !== 'SQLite format 3') throw new Error('Not an SQLite 3 database');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pageSize = dv.getUint16(16);
  if (pageSize === 1) pageSize = 65536;
  const usable = pageSize - bytes[20];
  const textDecoder = new TextDecoder('utf-8');

  const pageOffset = (n) => (n - 1) * pageSize;

  function varint(off) {
    let v = 0;
    for (let i = 0; i < 8; i++) {
      const b = bytes[off + i];
      v = v * 128 + (b & 0x7f);
      if (!(b & 0x80)) return [v, i + 1];
    }
    return [v * 256 + bytes[off + 8], 9];
  }

  function payload(cellOff, total) {
    // returns a Uint8Array with the full record payload, following overflow pages
    const maxLocal = usable - 35;
    if (total <= maxLocal) return bytes.subarray(cellOff, cellOff + total);
    const minLocal = Math.floor(((usable - 12) * 32) / 255) - 23;
    let local = minLocal + ((total - minLocal) % (usable - 4));
    if (local > maxLocal) local = minLocal;
    const out = new Uint8Array(total);
    out.set(bytes.subarray(cellOff, cellOff + local));
    let pos = local, next = dv.getUint32(cellOff + local);
    while (next && pos < total) {
      const o = pageOffset(next);
      const take = Math.min(usable - 4, total - pos);
      out.set(bytes.subarray(o + 4, o + 4 + take), pos);
      pos += take;
      next = dv.getUint32(o);
    }
    return out;
  }

  function decode(p) {
    const pdv = new DataView(p.buffer, p.byteOffset, p.byteLength);
    const vi = (off) => {
      let v = 0;
      for (let i = 0; i < 8; i++) {
        const b = p[off + i];
        v = v * 128 + (b & 0x7f);
        if (!(b & 0x80)) return [v, i + 1];
      }
      return [v * 256 + p[off + 8], 9];
    };
    const [hsize, l0] = vi(0);
    const types = [];
    for (let o = l0; o < hsize;) { const [t, l] = vi(o); types.push(t); o += l; }
    const vals = [];
    let o = hsize;
    for (const t of types) {
      switch (t) {
        case 0: vals.push(null); break;
        case 1: vals.push(pdv.getInt8(o)); o += 1; break;
        case 2: vals.push(pdv.getInt16(o)); o += 2; break;
        case 3: vals.push(((pdv.getInt8(o) << 16) | pdv.getUint16(o + 1))); o += 3; break;
        case 4: vals.push(pdv.getInt32(o)); o += 4; break;
        case 5: vals.push(pdv.getInt16(o) * 2 ** 32 + pdv.getUint32(o + 2)); o += 6; break;
        case 6: vals.push(Number(pdv.getBigInt64(o))); o += 8; break;
        case 7: vals.push(pdv.getFloat64(o)); o += 8; break;
        case 8: vals.push(0); break;
        case 9: vals.push(1); break;
        default: {
          const len = t >= 12 && t % 2 === 0 ? (t - 12) / 2 : (t - 13) / 2;
          const slice = p.subarray(o, o + len);
          vals.push(t % 2 === 0 ? slice : textDecoder.decode(slice));
          o += len;
        }
      }
    }
    return vals;
  }

  function* walk(page) {
    const base = pageOffset(page);
    const h = page === 1 ? base + 100 : base;
    const type = bytes[h];
    const ncells = dv.getUint16(h + 3);
    if (type === 0x0d) {                       // table leaf
      for (let i = 0; i < ncells; i++) {
        let c = base + dv.getUint16(h + 8 + 2 * i);
        const [plen, a] = varint(c); c += a;
        const [rowid, b] = varint(c); c += b;
        yield [rowid, decode(payload(c, plen))];
      }
    } else if (type === 0x05) {                // table interior
      for (let i = 0; i < ncells; i++) {
        const c = base + dv.getUint16(h + 12 + 2 * i);
        yield* walk(dv.getUint32(c));
      }
      yield* walk(dv.getUint32(h + 8));
    } else {
      throw new Error(`Unexpected b-tree page type ${type} on page ${page}`);
    }
  }

  function columnsFromSql(sql) {
    const body = sql.slice(sql.indexOf('(') + 1, sql.lastIndexOf(')'));
    const parts = []; let depth = 0, cur = '';
    for (const ch of body) {
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += ch;
    }
    parts.push(cur);
    const cols = [];
    for (const raw of parts) {
      const s = raw.trim();
      if (/^(constraint|primary|unique|check|foreign)\b/i.test(s)) continue;
      const m = s.match(/^("([^"]+)"|\[([^\]]+)\]|`([^`]+)`|(\S+))\s*(.*)$/s);
      if (!m) continue;
      const name = m[2] || m[3] || m[4] || m[5];
      cols.push({ name, rowidAlias: /^integer\s+primary\s+key/i.test(m[6].trim()) });
    }
    return cols;
  }

  const schema = new Map();
  for (const [, r] of walk(1)) {
    const [type, name, , rootpage, sql] = r;
    if (type === 'table' && sql) schema.set(name, { root: rootpage, cols: columnsFromSql(sql) });
  }

  return {
    tableNames: () => [...schema.keys()],
    columns: (t) => schema.get(t)?.cols.map((c) => c.name) ?? [],
    /** All rows of table `t` as objects keyed by column name. */
    rows(t) {
      const s = schema.get(t);
      if (!s) return [];
      const out = [];
      for (const [rowid, vals] of walk(s.root)) {
        const o = {};
        s.cols.forEach((c, i) => { o[c.name] = c.rowidAlias ? rowid : (i < vals.length ? vals[i] : null); });
        out.push(o);
      }
      return out;
    },
  };
}
