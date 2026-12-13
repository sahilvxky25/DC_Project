/**
 * Canonical networking topics and prerequisite relationships for Learning Insights.
 * Quiz tags and module IDs are resolved here so historical and new events share one topic key.
 */
export const TOPIC_CATALOG = {
  encoding: { id: 'encoding', title: 'Encoding and Modulation', modules: ['linecoding', 'modulation', 'channel-capacity', 'mux-switching'], prerequisites: [] },
  framing: { id: 'framing', title: 'Framing', modules: ['framing'], prerequisites: ['encoding'] },
  'error-detection': { id: 'error-detection', title: 'Error Detection and Correction', modules: ['errors'], prerequisites: ['framing'] },
  'reliable-transfer': { id: 'reliable-transfer', title: 'Reliable Data Transfer', modules: ['saw', 'window'], prerequisites: ['framing', 'error-detection'] },
  'ip-addressing': { id: 'ip-addressing', title: 'IP Addressing', modules: ['ipheaders'], prerequisites: [] },
  subnetting: { id: 'subnetting', title: 'Subnetting', modules: ['subnets'], prerequisites: ['ip-addressing'] },
  routing: { id: 'routing', title: 'Routing and Topologies', modules: ['routing', 'topology-builder', 'wifi-simulator'], prerequisites: ['ip-addressing', 'subnetting'] },
  'transport-basics': { id: 'transport-basics', title: 'Transport Fundamentals', modules: ['tcpudp', 'sockets'], prerequisites: ['ip-addressing'] },
  tcp: { id: 'tcp', title: 'TCP and Congestion Control', modules: ['handshake', 'congestion'], prerequisites: ['transport-basics'] },
  dns: { id: 'dns', title: 'DNS', modules: ['dns'], prerequisites: ['ip-addressing'] },
  'http-tls': { id: 'http-tls', title: 'HTTP and TLS', modules: ['http-tls'], prerequisites: ['dns', 'tcp'] },
  'network-security': { id: 'network-security', title: 'Network Security', modules: ['encryption', 'keyexchange', 'rsa', 'signatures', 'firewall'], prerequisites: ['tcp', 'http-tls'] },
  troubleshooting: { id: 'troubleshooting', title: 'Network Troubleshooting', modules: ['trouble', 'capture', 'network-performance'], prerequisites: ['routing', 'tcp', 'dns'] },
};

const slug = value => String(value || 'general').trim().toLowerCase()
  .replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'general';

const aliases = {
  'line-coding': 'encoding', linecoding: 'encoding', modulation: 'encoding', 'channel-capacity': 'encoding', 'mux-switching': 'encoding',
  errors: 'error-detection', 'error-correction': 'error-detection', crc: 'error-detection', hamming: 'error-detection',
  arq: 'reliable-transfer', saw: 'reliable-transfer', 'stop-and-wait': 'reliable-transfer', window: 'reliable-transfer', 'sliding-window': 'reliable-transfer',
  ip: 'ip-addressing', 'ip-header': 'ip-addressing', 'ip-headers': 'ip-addressing', ipheaders: 'ip-addressing', 'ip-networking': 'ip-addressing',
  subnet: 'subnetting', subnets: 'subnetting', vlsm: 'subnetting',
  'tcp-udp': 'transport-basics', tcpudp: 'transport-basics', sockets: 'transport-basics',
  handshake: 'tcp', congestion: 'tcp', 'congestion-control': 'tcp',
  http: 'http-tls', tls: 'http-tls', 'http-and-tls': 'http-tls',
  encryption: 'network-security', keyexchange: 'network-security', 'key-exchange': 'network-security', rsa: 'network-security', signatures: 'network-security', firewall: 'network-security',
  'packet-capture': 'troubleshooting', capture: 'troubleshooting', trouble: 'troubleshooting', nat: 'routing', ipv6: 'ip-addressing', 'network-performance': 'troubleshooting', 'network-troubleshooting': 'troubleshooting',
};

const moduleTopics = {};
Object.values(TOPIC_CATALOG).forEach(topic => topic.modules.forEach(moduleId => { moduleTopics[moduleId] = topic.id; }));

/** Return a stable topic key for a quiz label, topic ID, or module ID. */
export function resolveTopicId(value, moduleId = '') {
  const key = slug(value || moduleId);
  if (TOPIC_CATALOG[key]) return key;
  if (aliases[key]) return aliases[key];
  if (moduleTopics[key]) return moduleTopics[key];
  const fallback = slug(moduleId);
  return aliases[fallback] || moduleTopics[fallback] || key;
}

export function getTopic(topicId) {
  return TOPIC_CATALOG[resolveTopicId(topicId)];
}

export function getTopicModuleId(topicId) {
  return getTopic(topicId)?.modules?.[0] || null;
}

export const SKILL_GROUPS = [
  { id: 'link', title: 'Link and Error Control', topics: ['encoding', 'framing', 'error-detection'] },
  { id: 'reliable', title: 'Reliable Transfer', topics: ['reliable-transfer'] },
  { id: 'network', title: 'Network Layer', topics: ['ip-addressing', 'subnetting', 'routing'] },
  { id: 'transport', title: 'Transport Layer', topics: ['transport-basics', 'tcp'] },
  { id: 'application', title: 'Application Layer', topics: ['dns', 'http-tls'] },
  { id: 'security', title: 'Security and Diagnostics', topics: ['network-security', 'troubleshooting'] },
];

export const LEARNING_PATHS = [
  ['encoding', 'framing', 'error-detection', 'reliable-transfer'],
  ['ip-addressing', 'subnetting', 'routing', 'troubleshooting'],
  ['ip-addressing', 'transport-basics', 'tcp', 'http-tls', 'network-security'],
  ['ip-addressing', 'dns', 'http-tls'],
];
