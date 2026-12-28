import http from 'node:http';
import https from 'node:https';
import {lookup} from 'node:dns/promises';
import {isIP} from 'node:net';
import {Readable} from 'node:stream';
import {createGunzip, createInflate, createBrotliDecompress} from 'node:zlib';

function blocked() {
  return Object.assign(new Error('访问受限'), {code: 'BLOCKED'});
}

// 对应原生 public_media_address.dart。Fake-IP 只用于普通域名的 DNS 结果。
export function publicAddress(address, allowFakeIp = true) {
  const family = isIP(address);
  if (family === 4) {
    const [a, b, c] = address.split('.').map(Number);
    if (a === 198 && (b === 18 || b === 19)) return allowFakeIp;
    return a > 0 && a < 224 && a !== 10 && a !== 127 &&
      !(a === 100 && b >= 64 && b <= 127) && !(a === 169 && b === 254) &&
      !(a === 172 && b >= 16 && b <= 31) && !(a === 192 && [0, 2, 168].includes(b)) &&
      !(a === 192 && b === 88 && c === 99) && !(a === 198 && b === 51 && c === 100) &&
      !(a === 203 && b === 0 && c === 113);
  }
  if (family !== 6 || address.includes('%')) return false;
  const parts = new URL('http://[' + address + ']/').hostname.slice(1, -1).split('::');
  const words = value => value ? value.split(':').map(word => parseInt(word, 16)) : [];
  const left = words(parts[0]), right = words(parts[1]);
  const h = parts.length === 1 ? left : [...left, ...Array(8-left.length-right.length).fill(0), ...right];
  const mapped = h.slice(0, 5).every(word => word === 0) && h[5] === 0xffff;
  const nat64 = h[0] === 0x64 && h[1] === 0xff9b && (h[2] === 1 || h.slice(2, 6).every(word => word === 0));
  if (mapped || nat64) {
    return publicAddress([h[6] >> 8, h[6] & 255, h[7] >> 8, h[7] & 255].join('.'), allowFakeIp);
  }
  if (h[0] === 0x2001 && h[1] === 2 && h[2] === 0) return allowFakeIp;
  return (h[0] & 0xe000) === 0x2000 && h[0] !== 0x2002 &&
    !(h[0] === 0x2001 && (h[1] < 0x200 || h[1] === 0xdb8));
}

// 与 v0.15.4 的 declaredDomains 共用语义。显式声明优先。
const multiLabelSuffixes = new Set(['co.jp', 'ne.jp', 'or.jp', 'com.cn', 'net.cn', 'org.cn',
  'com.tw', 'net.tw', 'com.hk', 'co.kr', 'co.uk', 'com.au', 'com.br']);
export function declaredDomains(source) {
  if (Array.isArray(source.domains) && source.domains.length) {
    return [...new Set(source.domains.filter(value => typeof value === 'string').map(value => value.trim().toLowerCase()).filter(Boolean))];
  }
  const result = new Set();
  for (const raw of [source.homepage, source.network?.origin, source.account?.cookieUrl, source.account?.loginUrl]) {
    let host;
    try { host = new URL(raw).hostname.replace(/\.$/, ''); } catch { continue; }
    if (!host) continue;
    const labels = host.split('.');
    const keep = multiLabelSuffixes.has(labels.slice(-2).join('.')) ? 3 : 2;
    result.add(isIP(host.replace(/^\[|\]$/g, '')) ? host : labels.slice(-keep).join('.'));
  }
  return [...result];
}

export function inDomains(host, domains) {
  const name = host.toLowerCase().replace(/\.$/, '');
  return (domains ?? []).some(raw => {
    const zone = raw.toLowerCase().replace(/^\*\./, '').replace(/\.$/, '');
    return zone && (name === zone || name.endsWith('.' + zone));
  });
}

export function validateResource(raw, domains) {
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash ||
      isIP(url.hostname.replace(/^\[|\]$/g, '')) || !url.hostname.includes('.') ||
      /\.(?:localhost|local)\.?$/i.test(url.hostname) || (domains && !inDomains(url.hostname, domains))) {
    throw blocked();
  }
  return url;
}

const decoders = new Map([['gzip', createGunzip], ['deflate', createInflate], ['br', createBrotliDecompress]]);
const redirectHeaders = new Set(['accept', 'accept-language', 'user-agent', 'range', 'cache-control', 'pragma']);
const redirectStatus = new Set([301, 302, 303, 307, 308]);

// 把已核准的地址交给实际套接字。Host、TLS SNI 和证书验证继续使用原域名。
async function requestHop(url, method, headers, body, signal, pinned) {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const literal = isIP(host);
  let addresses;
  if (pinned != null) {
    if (literal || url.protocol !== 'https:' || url.port || isIP(pinned) !== 4 || !publicAddress(pinned, false)) throw blocked();
    addresses = [{address: pinned, family: 4}];
  } else if (literal) {
    addresses = [{address: host, family: literal}];
  } else {
    addresses = await lookup(host, {all: true});
  }
  if (!addresses.length || addresses.some(r => !publicAddress(r.address, pinned == null && !literal))) throw blocked();
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const req = transport.request(url, {
      method, headers: Object.fromEntries(headers), agent: false, signal,
      lookup(_host, options, callback) {
        if (options.all) callback(null, addresses);
        else callback(null, addresses[0].address, addresses[0].family);
      },
    }, incoming => {
      const fields = new Headers();
      for (let i = 0; i < incoming.rawHeaders.length; i += 2) fields.append(incoming.rawHeaders[i], incoming.rawHeaders[i + 1]);
      const empty = method === 'HEAD' || [204, 205, 304].includes(incoming.statusCode);
      const codec = decoders.get(fields.get('content-encoding'));
      let stream = incoming;
      if (empty) {
        incoming.resume();
      } else if (codec) {
        stream = codec();
        incoming.on('error', error => stream.destroy(error));
        stream.on('close', () => incoming.destroy());
        incoming.pipe(stream);
        fields.delete('content-length');
        fields.delete('content-encoding');
      }
      const response = new Response(empty ? null : Readable.toWeb(stream), {status: incoming.statusCode, headers: fields});
      Object.defineProperty(response, 'url', {value: url.href});
      resolve(response);
    });
    req.on('error', reject);
    req.end(body);
  });
}

export async function networkRequest(raw, options = {}) {
  let url = new URL(raw), method = (options.method ?? 'GET').toUpperCase(), body = options.body;
  const original = url.origin, headers = new Headers(options.headers);
  const signal = options.signal ?? AbortSignal.timeout(30000);
  const read = () => body == null && ['GET', 'HEAD'].includes(method);
  if (options.resource && (!read() || options.connectAddress != null)) throw blocked();
  for (const name of ['host', 'content-length', 'transfer-encoding', 'connection', 'upgrade', 'proxy-authorization', 'trailer', 'te']) headers.delete(name);

  for (let hop = 0; hop < 20; hop++) {
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw blocked();
    if (options.resource) validateResource(url, options.domains);
    else if (options.domains && !inDomains(url.hostname, options.domains)) throw blocked();
    const external = options.credentialDomains && !inDomains(url.hostname, options.credentialDomains);
    if (external) {
      validateResource(url);
      if (!read()) throw blocked();
    }
    const outgoing = new Headers(headers);
    if (options.resource || external) {
      for (const name of [...outgoing.keys()]) {
        if (redirectHeaders.has(name)) continue;
        if (options.resource && ['origin', 'referer'].includes(name)) continue;
        if (options.resource && url.origin === original && name.startsWith('x-') && options.playbackHeaders?.has(name)) continue;
        outgoing.delete(name);
      }
    } else if (options.jar && !outgoing.has('cookie')) {
      const cookie = options.jar.getCookieStringSync(url.href);
      if (cookie) outgoing.set('cookie', cookie);
    }
    const response = await requestHop(url, method, outgoing, body, signal, url.origin === original ? options.connectAddress : undefined);
    if (!options.resource && options.jar && !external) {
      for (const cookie of response.headers.getSetCookie()) options.jar.setCookieSync(cookie, url.href, {ignoreError: true});
    }
    const location = response.headers.get('location');
    if (options.followRedirects === false || !location || !redirectStatus.has(response.status)) return response;
    await response.body?.cancel();
    const next = new URL(location, url);
    if (url.protocol === 'https:' && next.protocol !== 'https:') throw blocked();
    if ((response.status === 303 && method !== 'HEAD') || ([301, 302].includes(response.status) && method === 'POST')) {
      method = 'GET';
      body = undefined;
      for (const name of [...headers.keys()]) if (name.startsWith('content-') || name === 'digest') headers.delete(name);
    }
    if (next.origin !== url.origin) {
      if (!read()) throw blocked();
      for (const name of [...headers.keys()]) if (!redirectHeaders.has(name)) headers.delete(name);
    }
    url = next;
  }
  throw blocked();
}
