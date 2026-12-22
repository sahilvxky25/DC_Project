/**
 * packet dissector: bytes -> layers, fields and integrity checks
 *
 * parseFrame() reads a raw Ethernet frame and decodes it layer by layer (Ethernet, IPv4, TCP/UDP,
 * DNS, HTTP payload), recording for every field its name, value and exact byte offset and length so the UI can highlight
 * the matching bytes. It also verifies the Ethernet FCS, IPv4 header checksum and TCP/UDP checksums.
 *
 * Imports:
 *   - ../core/encoding.js (bytes, hex, bits and UTF-8 helpers): hexs, rd16, rd32
 *   - ../core/checksums.js (parity-free error-detection math: Internet checksum, CRC-8, CRC-32): crc32, sum16
 *   - ../core/addressing.js (IPv4/IPv6 address and CIDR calculations): b2ip, p4
 *   - ./packet-builders.js (byte-accurate Ethernet / IPv4 / TCP / UDP builders): PROTO, flagNames, macStr, pseudoHdr
 *   - ./dns-wire.js (DNS message encoding and decoding (wire format)): parseDns
 *
 * Exports: parseFrame
 *
 * Used by: modules/advanced/encapsulation.js, modules/learning/journey.js, simulations/capture.js
 */

import { b2ip, p4 } from '../core/addressing.js';
import { crc32, sum16 } from '../core/checksums.js';
import { hexs, rd16, rd32 } from '../core/encoding.js';
import { parseDns } from './dns-wire.js';
import { flagNames, macStr, PROTO, pseudoHdr } from './packet-builders.js';

/**
 * Dissects an Ethernet frame into layers.
 *
 * @param {number[]} b - the frame bytes.
 * @returns {{layers:Array, proto:string, info:string, src:string, dst:string, len:number, checks:Array, f:Object, protos:Set<string>}} where `f` maps Wireshark-style field names (e.g. "tcp.port") to values for the display filter, and `checks` lists each layer's integrity verdict.
 */
function ipv6Address(bytes, offset) {
  const groups = Array.from({ length: 8 }, (_, i) => rd16(bytes, offset + i * 2).toString(16));
  let bestStart = -1, bestLength = 1;
  for (let i = 0; i < groups.length;) {
    if (groups[i] !== '0') { i += 1; continue; }
    let j = i; while (j < groups.length && groups[j] === '0') j += 1;
    if (j - i > bestLength) { bestStart = i; bestLength = j - i; }
    i = j;
  }
  if (bestStart < 0) return groups.join(':');
  const left = groups.slice(0, bestStart).join(':');
  const right = groups.slice(bestStart + bestLength).join(':');
  return left + '::' + right;
}

function parseIpv6Frame(b, r) {
  if (b.length < 14 + 40 + 4) { r.info = 'Truncated IPv6 frame'; return r; }
  const off = 14, version = b[off] >> 4;
  if (version !== 6) { r.info = 'Invalid IPv6 version'; return r; }
  const payloadLength = rd16(b, off + 4);
  const source = ipv6Address(b, off + 8), destination = ipv6Address(b, off + 24);
  const flow = ((b[off] & 15) << 16) | (b[off + 1] << 8) | b[off + 2];
  const trafficClass = ((b[off] & 15) << 4) | (b[off + 1] >> 4);
  let next = b[off + 6], cursor = off + 40, end = Math.min(b.length - 4, cursor + payloadLength);
  r.src = source; r.dst = destination; r.proto = 'IPv6'; r.protos.add('ipv6'); r.protos.add('ip');
  Object.assign(r.f, { 'ip.src': source, 'ip.dst': destination, 'ipv6.src': source, 'ipv6.dst': destination, 'ipv6.hlim': b[off + 7], 'ipv6.nxt': next, 'ipv6.plen': payloadLength, 'frame.len': b.length });
  r.layers.push({ name: 'Internet Protocol v6', summary: source + ' → ' + destination, off, len: 40, fields: [
    { k: 'Version', v: version, off, len: 1 }, { k: 'Traffic class', v: trafficClass, off, len: 2 },
    { k: 'Flow label', v: '0x' + flow.toString(16), off: off + 1, len: 3 },
    { k: 'Payload length', v: payloadLength, off: off + 4, len: 2 },
    { k: 'Next header', v: next, off: off + 6, len: 1 }, { k: 'Hop limit', v: b[off + 7], off: off + 7, len: 1 },
    { k: 'Source', v: source, off: off + 8, len: 16 }, { k: 'Destination', v: destination, off: off + 24, len: 16 },
  ] });
  const extNames = { 0: 'Hop-by-Hop Options', 43: 'Routing Header', 44: 'Fragment Header', 60: 'Destination Options', 51: 'Authentication Header' };
  while (extNames[next] && cursor + 2 <= end) {
    const old = next; let size;
    if (old === 44) size = 8; else if (old === 51) size = (b[cursor + 1] + 2) * 4; else size = (b[cursor + 1] + 1) * 8;
    if (cursor + size > end) break;
    const following = b[cursor];
    r.layers.push({ name: extNames[old], summary: size + ' bytes', off: cursor, len: size, fields: [
      { k: 'Next header', v: following, off: cursor, len: 1 }, { k: 'Header length', v: size, off: cursor + 1, len: 1 },
    ] });
    next = following; cursor += size;
  }
  const payload = b.slice(cursor, end);
  if (next === 6 && payload.length >= 20) {
    const sp = rd16(payload, 0), dp = rd16(payload, 2), seq = rd32(payload, 4), ack = rd32(payload, 8);
    const headerLength = (payload[12] >> 4) * 4, flags = payload[13], win = rd16(payload, 14);
    if (headerLength < 20 || headerLength > payload.length) { r.info = 'Malformed TCP header'; return r; }
    const data = payload.slice(headerLength), names = flagNames(flags);\n    const pseudo6 = [...b.slice(off + 8, off + 40), (payload.length >>> 24) & 255, (payload.length >>> 16) & 255, (payload.length >>> 8) & 255, payload.length & 255, 0, 0, 0, 6];\n    const tcpChecksumOk = sum16([...pseudo6, ...payload]) === 0xffff;\n    r.checks.push({ layer: 'TCP checksum (IPv6)', ok: tcpChecksumOk, detail: 'field 0x' + rd16(payload, 16).toString(16).padStart(4, '0') });
    r.protos.add('tcp'); Object.assign(r.f, { 'tcp.srcport': sp, 'tcp.dstport': dp, 'tcp.port': [sp, dp], 'tcp.seq': seq, 'tcp.ack': ack, 'tcp.len': data.length, 'tcp.flags.syn': !!(flags & 2), 'tcp.flags.ack': !!(flags & 16), 'tcp.flags.fin': !!(flags & 1), 'tcp.flags.rst': !!(flags & 4) });
    r.layers.push({ name: 'Transmission Control Protocol', summary: sp + ' → ' + dp + ' [' + names.join(', ') + ']', off: cursor, len: headerLength, fields: [
      { k: 'Source port', v: sp, off: cursor, len: 2 }, { k: 'Destination port', v: dp, off: cursor + 2, len: 2 },
      { k: 'Sequence number', v: seq, off: cursor + 4, len: 4 }, { k: 'Acknowledgment number', v: ack, off: cursor + 8, len: 4 },
      { k: 'Header length', v: headerLength + ' bytes', off: cursor + 12, len: 1 }, { k: 'Flags', v: names.join(', '), off: cursor + 13, len: 1 },
      { k: 'Window', v: win, off: cursor + 14, len: 2 }, { k: 'Checksum', v: '0x' + rd16(payload, 16).toString(16).padStart(4, '0'), off: cursor + 16, len: 2 },
    ] });
    r.proto = 'TCP'; r.info = sp + ' → ' + dp + ' [' + names.join(', ') + '] Seq=' + seq + ' Ack=' + ack + ' Len=' + data.length;
    r.seqKey = source + '>' + destination + ':' + sp + '>' + dp + ':' + seq + ':' + data.length;
    if (data.length) r.layers.push({ name: 'Payload', summary: data.length + ' bytes', off: cursor + headerLength, len: data.length, fields: [{ k: 'Data', v: hexs(data.slice(0, 24)), off: cursor + headerLength, len: data.length }] });
  } else if (next === 17 && payload.length >= 8) {
    const sp = rd16(payload, 0), dp = rd16(payload, 2), length = rd16(payload, 4), data = payload.slice(8, Math.min(payload.length, length));\n    const pseudo6 = [...b.slice(off + 8, off + 40), (payload.length >>> 24) & 255, (payload.length >>> 16) & 255, (payload.length >>> 8) & 255, payload.length & 255, 0, 0, 0, 17];\n    const udpChecksum = rd16(payload, 6), udpChecksumOk = udpChecksum !== 0 && sum16([...pseudo6, ...payload]) === 0xffff;\n    r.checks.push({ layer: 'UDP checksum (IPv6)', ok: udpChecksumOk, detail: 'field 0x' + udpChecksum.toString(16).padStart(4, '0') });
    r.protos.add('udp'); Object.assign(r.f, { 'udp.srcport': sp, 'udp.dstport': dp, 'udp.port': [sp, dp] });
    r.layers.push({ name: 'User Datagram Protocol', summary: sp + ' → ' + dp, off: cursor, len: 8, fields: [
      { k: 'Source port', v: sp, off: cursor, len: 2 }, { k: 'Destination port', v: dp, off: cursor + 2, len: 2 },
      { k: 'Length', v: length, off: cursor + 4, len: 2 }, { k: 'Checksum', v: '0x' + rd16(payload, 6).toString(16).padStart(4, '0'), off: cursor + 6, len: 2 },
    ] });
    r.proto = 'UDP'; r.info = sp + ' → ' + dp + ' Len=' + data.length;
    if (sp === 53 || dp === 53) { const dns = parseDns(data, cursor + 8); r.protos.add('dns'); r.proto = 'DNS'; r.f['dns.qry.name'] = dns.qname; r.f['dns.flags.rcode'] = dns.rcode; r.layers.push({ name: 'Domain Name System', summary: dns.qr ? 'response' : 'query', off: cursor + 8, len: data.length, fields: dns.fields }); r.info = (dns.qr ? 'Standard query response ' : 'Standard query ') + dns.qname; }
  } else if (next === 58 && payload.length >= 4) {
    const type = payload[0], code = payload[1]; r.protos.add('icmpv6'); r.proto = 'ICMPv6'; r.info = 'Type=' + type + ' Code=' + code;
    r.layers.push({ name: 'Internet Control Message Protocol v6', summary: r.info, off: cursor, len: payload.length, fields: [{ k: 'Type', v: type, off: cursor, len: 1 }, { k: 'Code', v: code, off: cursor + 1, len: 1 }, { k: 'Checksum', v: '0x' + rd16(payload, 2).toString(16), off: cursor + 2, len: 2 }] });
  } else { r.info = 'IPv6 next header ' + next; }
  return r;
}
export function parseFrame(b) {
  const r = {
    layers: [],
    proto: 'Ethernet',
    info: '',
    src: macStr(b.slice(6, 12)),
    dst: macStr(b.slice(0, 6)),
    len: b.length,
    checks: [],
    f: {},
    protos: new Set(['eth']),
  };
  if (b.length < 18) {
    r.info = 'Runt frame';
    return r;
  }
  const n = b.length,
    type = rd16(b, 12);
  const fcs = (b[n - 4] | (b[n - 3] << 8) | (b[n - 2] << 16) | (b[n - 1] << 24)) >>> 0,
    calc = crc32(b.slice(0, n - 4));
  r.checks.push({
    layer: 'Ethernet FCS',
    ok: fcs === calc,
    detail: `stored ${fcs.toString(16).padStart(8, '0')}, computed ${calc.toString(16).padStart(8, '0')}`,
  });
  r.layers.push({
    name: 'Ethernet II',
    summary: `${macStr(b.slice(6, 12))} → ${macStr(b.slice(0, 6))}`,
    off: 0,
    len: 14,
    fields: [
      { k: 'Destination', v: macStr(b.slice(0, 6)), off: 0, len: 6 },
      { k: 'Source', v: macStr(b.slice(6, 12)), off: 6, len: 6 },
      {
        k: 'Type',
        v: '0x' + type.toString(16).padStart(4, '0') + (type === 0x0800 ? ' (IPv4)' : ''),
        off: 12,
        len: 2,
      },
      {
        k: 'Frame check sequence',
        v: fcs.toString(16).padStart(8, '0') + (fcs === calc ? ' (valid)' : ' (BAD)'),
        off: n - 4,
        len: 4,
      },
    ],
  });
  if (type === 0x86dd) return parseIpv6Frame(b, r);
  if (type !== 0x0800 || n < 14 + 20 + 4) {
    r.info = 'Ethernet type 0x' + type.toString(16);
    return r;
  }
  const ihl = (b[14] & 15) * 4,
    total = rd16(b, 16),
    ff = rd16(b, 20),
    proto = b[23];
  const hdr = b.slice(14, 14 + ihl),
    hok = sum16(hdr) === 0xffff;
  r.checks.push({
    layer: 'IPv4 header checksum',
    ok: hok,
    detail: `field 0x${rd16(b, 24).toString(16).padStart(4, '0')}`,
  });
  const sip = b2ip(b, 26),
    dip = b2ip(b, 30);
  r.src = sip;
  r.dst = dip;
  r.proto = PROTO[proto] || 'IP';
  r.protos.add('ip');
  Object.assign(r.f, {
    'ip.src': sip,
    'ip.dst': dip,
    'ip.ttl': b[22],
    'ip.proto': proto,
    'frame.len': n,
  });
  r.layers.push({
    name: 'Internet Protocol v4',
    summary: `${sip} → ${dip}`,
    off: 14,
    len: ihl,
    fields: [
      { k: 'Version / header length', v: `${b[14] >> 4} / ${ihl} bytes`, off: 14, len: 1 },
      { k: 'Total length', v: total, off: 16, len: 2 },
      { k: 'Identification', v: '0x' + rd16(b, 18).toString(16).padStart(4, '0'), off: 18, len: 2 },
      {
        k: 'Flags / fragment offset',
        v: `${ff & 0x4000 ? 'DF ' : ''}${ff & 0x2000 ? 'MF ' : ''}offset ${(ff & 0x1fff) * 8}`,
        off: 20,
        len: 2,
      },
      { k: 'Time to live', v: b[22], off: 22, len: 1 },
      { k: 'Protocol', v: `${proto} (${PROTO[proto] || '?'})`, off: 23, len: 1 },
      {
        k: 'Header checksum',
        v: '0x' + rd16(b, 24).toString(16).padStart(4, '0') + (hok ? ' (valid)' : ' (BAD)'),
        off: 24,
        len: 2,
      },
      { k: 'Source', v: sip, off: 26, len: 4 },
      { k: 'Destination', v: dip, off: 30, len: 4 },
    ],
  });
  const l4 = b.slice(14 + ihl, 14 + total),
    o4 = 14 + ihl;
  const pseudo = pseudoHdr(p4(sip), p4(dip), proto, l4.length);
  if (proto === 6 && l4.length >= 20) {
    const sp = rd16(l4, 0),
      dp = rd16(l4, 2),
      seq = rd32(l4, 4),
      ack = rd32(l4, 8),
      hl = (l4[12] >> 4) * 4,
      fl = l4[13],
      win = rd16(l4, 14);
    const payload = l4.slice(hl),
      ok = sum16([...pseudo, ...l4]) === 0xffff,
      names = flagNames(fl);
    r.checks.push({
      layer: 'TCP checksum',
      ok,
      detail: `field 0x${rd16(l4, 16).toString(16).padStart(4, '0')}`,
    });
    r.protos.add('tcp');
    Object.assign(r.f, {
      'tcp.srcport': sp,
      'tcp.dstport': dp,
      'tcp.port': [sp, dp],
      'tcp.seq': seq,
      'tcp.ack': ack,
      'tcp.len': payload.length,
      'tcp.flags.syn': !!(fl & 2),
      'tcp.flags.ack': !!(fl & 16),
      'tcp.flags.fin': !!(fl & 1),
      'tcp.flags.rst': !!(fl & 4),
      'tcp.flags.push': !!(fl & 8),
    });
    r.layers.push({
      name: 'Transmission Control Protocol',
      summary: `${sp} → ${dp} [${names.join(', ')}]`,
      off: o4,
      len: hl,
      fields: [
        { k: 'Source port', v: sp, off: o4, len: 2 },
        { k: 'Destination port', v: dp, off: o4 + 2, len: 2 },
        { k: 'Sequence number', v: seq, off: o4 + 4, len: 4 },
        { k: 'Acknowledgment number', v: ack, off: o4 + 8, len: 4 },
        { k: 'Header length', v: hl + ' bytes', off: o4 + 12, len: 1 },
        { k: 'Flags', v: names.join(', ') || 'none', off: o4 + 13, len: 1 },
        { k: 'Window', v: win, off: o4 + 14, len: 2 },
        {
          k: 'Checksum',
          v: '0x' + rd16(l4, 16).toString(16).padStart(4, '0') + (ok ? ' (valid)' : ' (BAD)'),
          off: o4 + 16,
          len: 2,
        },
      ],
    });
    r.info = `${sp} → ${dp} [${names.join(', ')}] Seq=${seq} Ack=${ack} Win=${win} Len=${payload.length}`;
    r.seqKey = `${sip}>${dip}:${sp}>${dp}:${seq}:${payload.length}`;
    if (payload.length) {
      const txt = String.fromCharCode(
        ...payload.slice(0, 600).map(x => ((x >= 32 && x < 127) || x === 10 || x === 13 ? x : 63))
      );
      const isReq = /^(GET|POST|PUT|DELETE|HEAD) /.test(txt),
        isRes = /^HTTP\/1\.[01] /.test(txt);
      if (isReq || isRes) {
        const lines = txt.split('\r\n'),
          first = lines[0];
        r.protos.add('http');
        r.proto = 'HTTP';
        r.info = first;
        r.f['http.request.method'] = isReq ? first.split(' ')[0] : undefined;
        r.f['http.response.code'] = isRes ? +first.split(' ')[1] : undefined;
        const hdrEnd = txt.indexOf('\r\n\r\n');
        const headerLines = lines.slice(0, hdrEnd < 0 ? lines.length : txt.slice(0, hdrEnd).split('\r\n').length);
        let lineOffset = o4 + hl;
        const httpFields = headerLines.map(line => {
          const field = { k: line.includes(':') ? line.split(':')[0] : 'Line', v: line.includes(':') ? line.slice(line.indexOf(':') + 1).trim() : line, off: lineOffset, len: line.length };
          lineOffset += line.length + 2;
          if (/^Host:/i.test(line)) r.f['http.host'] = field.v;
          if (/^Content-Type:/i.test(line)) r.f['http.content_type'] = field.v;
          if (/^User-Agent:/i.test(line)) r.f['http.user_agent'] = field.v;
          return field;
        });
        r.layers.push({
          name: 'Hypertext Transfer Protocol',
          summary: first,
          off: o4 + hl,
          len: payload.length,
          fields: httpFields,
        });
      } else
        r.layers.push({
          name: 'Payload',
          summary: `${payload.length} bytes`,
          off: o4 + hl,
          len: payload.length,
          fields: [
            {
              k: 'Data',
              v: hexs(payload.slice(0, 24)) + (payload.length > 24 ? ' …' : ''),
              off: o4 + hl,
              len: payload.length,
            },
          ],
        });
    }
  } else if (proto === 17 && l4.length >= 8) {
    const sp = rd16(l4, 0),
      dp = rd16(l4, 2),
      ul = rd16(l4, 4),
      payload = l4.slice(8);
    const stored = rd16(l4, 6),
      ok = stored === 0 || sum16([...pseudo, ...l4]) === 0xffff;
    r.checks.push({
      layer: 'UDP checksum',
      ok,
      detail: `field 0x${stored.toString(16).padStart(4, '0')}`,
    });
    r.protos.add('udp');
    Object.assign(r.f, { 'udp.srcport': sp, 'udp.dstport': dp, 'udp.port': [sp, dp] });
    r.layers.push({
      name: 'User Datagram Protocol',
      summary: `${sp} → ${dp}`,
      off: o4,
      len: 8,
      fields: [
        { k: 'Source port', v: sp, off: o4, len: 2 },
        { k: 'Destination port', v: dp, off: o4 + 2, len: 2 },
        { k: 'Length', v: ul, off: o4 + 4, len: 2 },
        {
          k: 'Checksum',
          v: '0x' + stored.toString(16).padStart(4, '0') + (ok ? ' (valid)' : ' (BAD)'),
          off: o4 + 6,
          len: 2,
        },
      ],
    });
    r.info = `${sp} → ${dp} Len=${payload.length}`;
    if (sp === 53 || dp === 53) {
      const d = parseDns(payload, o4 + 8);
      r.protos.add('dns');
      r.proto = 'DNS';
      r.f['dns.qry.name'] = d.qname;
      r.f['dns.flags.rcode'] = d.rcode;
      r.layers.push({
        name: 'Domain Name System',
        summary: d.qr ? 'response' : 'query',
        off: o4 + 8,
        len: payload.length,
        fields: d.fields,
      });
      r.info = d.qr
        ? `Standard query response 0x${d.id.toString(16)} ${d.qtype} ${d.qname}${d.rcode ? ' No such name' : ' ' + d.answers.map(a => a.v).join(', ')}`
        : `Standard query 0x${d.id.toString(16)} ${d.qtype} ${d.qname}`;
    }
  } else if (proto === 1 && l4.length >= 4) {
    const type = l4[0], code = l4[1];
    r.protos.add('icmp'); r.proto = 'ICMP'; r.info = 'Type=' + type + ' Code=' + code;
    Object.assign(r.f, { 'icmp.type': type, 'icmp.code': code });
    r.layers.push({ name: 'Internet Control Message Protocol', summary: r.info, off: o4, len: l4.length, fields: [
      { k: 'Type', v: type, off: o4, len: 1 }, { k: 'Code', v: code, off: o4 + 1, len: 1 },
      { k: 'Checksum', v: '0x' + rd16(l4, 2).toString(16).padStart(4, '0'), off: o4 + 2, len: 2 },
    ] });
  }
  return r;
}
