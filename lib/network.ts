import { BlockList, isIPv4, isIPv6 } from 'node:net';

/**
 * The part of an address that stands for one connection. A home connection with IPv6
 * has a whole /64 block (4 groups) of addresses to itself, and a provider often gives a /48 (3 groups).
 */
export function networkOf(ip: string, groups = 4): string {
  const mapped = ip.match(/^::ffff:([\d.]+)$/i)?.[1];
  if (mapped) return mapped;
  const plain = ip.split('%')[0];
  if (!isIPv6(plain)) return ip;
  // The URL parser writes every spelling of an address in the same way.
  const [head, tail] = new URL(`http://[${plain}]`).hostname.slice(1, -1).split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const all = [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${all.slice(0, groups).join(':')}::/${groups * 16}`;
}

const NOT_PUBLIC = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) NOT_PUBLIC.addSubnet(net, bits, 'ipv4');
// Inside the public IPv6 range, but for examples or for reaching an IPv4 address.
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16]] as const) NOT_PUBLIC.addSubnet(net, bits, 'ipv6');
const IPV6_PUBLIC = new BlockList();
IPV6_PUBLIC.addSubnet('2000::', 3, 'ipv6');

/** Whether an address is on the open internet, and not in an internal network. */
export function isPublicAddress(address: string): boolean {
  if (isIPv4(address)) return !NOT_PUBLIC.check(address, 'ipv4');
  return isIPv6(address) && IPV6_PUBLIC.check(address, 'ipv6') && !NOT_PUBLIC.check(address, 'ipv6');
}
