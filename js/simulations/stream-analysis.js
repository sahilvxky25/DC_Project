/**
 * Additional capture analytics for the educational packet analyzer.
 * Keeps stream grouping and protocol statistics separate from byte dissection.
 */

const endpoint = (ip, port) => `${ip}:${port}`;

export function protocolHierarchy(packets) {
  const counts = new Map();
  for (const packet of packets) {
    const chain = packet.layers.map(layer => layer.name);
    for (const name of new Set(chain)) counts.set(name, (counts.get(name) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([protocol, count]) => ({ protocol, packets: count, percent: Math.round((count / Math.max(1, packets.length)) * 1000) / 10 }))
    .sort((a, b) => b.packets - a.packets || a.protocol.localeCompare(b.protocol));
}

/**
 * Groups TCP payloads into bidirectional conversations and orders each direction
 * by sequence number. Retransmissions with an identical starting sequence are
 * ignored; gaps are shown explicitly rather than silently fabricating bytes.
 */
export function buildTcpStreams(packets) {
  const streams = new Map();
  for (const packet of packets) {
    if (!packet.protos?.has('tcp') || !(packet.f['tcp.len'] > 0)) continue;
    const layer = packet.layers.find(item => item.name === 'Transmission Control Protocol');
    if (!layer) continue;
    const fields = Object.fromEntries(layer.fields.map(item => [item.k, item.v]));
    const sourcePort = Number(fields['Source port']);
    const destinationPort = Number(fields['Destination port']);
    const source = endpoint(packet.src, sourcePort);
    const destination = endpoint(packet.dst, destinationPort);
    const forward = source.localeCompare(destination) <= 0;
    const key = forward ? source + ' ↔ ' + destination : destination + ' ↔ ' + source;
    if (!streams.has(key)) streams.set(key, { key, directions: [[], []], endpoints: forward ? [source, destination] : [destination, source] });
    const stream = streams.get(key);
    const direction = forward ? 0 : 1;
    const payloadOffset = layer.off + layer.len;
    const bytes = packet.bytes.slice(payloadOffset, payloadOffset + packet.f['tcp.len']);
    const seq = Number(packet.f['tcp.seq']) >>> 0;
    if (!stream.directions[direction].some(segment => segment.seq === seq)) {
      stream.directions[direction].push({ seq, bytes, packetNo: packet.no, time: packet.t });
    }
  }
  return [...streams.values()].map(stream => {
    for (const direction of stream.directions) {
      if (!direction.length) continue;
      const origin = direction[0].seq;
      direction.sort((a, b) => ((a.seq - origin) | 0) - ((b.seq - origin) | 0));
    }
    return stream;
  });
}

export function reassembleDirection(segments) {
  if (!segments.length) return { bytes: [], gaps: 0 };
  const output = [];
  let expected = segments[0].seq >>> 0;
  let gaps = 0;
  for (const segment of segments) {
    const delta = (segment.seq - expected) | 0;
    if (delta > 0) {
      gaps += 1;
      output.push(...new Array(Math.min(delta, 65536)).fill(0));
    }
    if (delta < 0 && -delta >= segment.bytes.length) continue;
    const overlap = delta < 0 ? -delta : 0;
    output.push(...segment.bytes.slice(overlap));
    expected = (segment.seq + segment.bytes.length) >>> 0;
  }
  return { bytes: output, gaps };
}
