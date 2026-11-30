// Preloaded into the CLI under test: any outbound network attempt fails the run loudly.
import dgram from 'node:dgram';
import dns from 'node:dns';
import net from 'node:net';

const fail = (what) => {
  process.stderr.write(`QA_NETWORK_VIOLATION: ${what}\n`);
  process.exitCode = 97;
  throw new Error(`QA_NETWORK_VIOLATION: ${what}`);
};
globalThis.fetch = () => fail('fetch');
globalThis.WebSocket = class {
  constructor() {
    fail('WebSocket');
  }
};
net.Socket.prototype.connect = () => fail('net.connect');
dns.lookup = () => fail('dns.lookup');
dns.resolve = () => fail('dns.resolve');
dns.promises.lookup = () => fail('dns.promises.lookup');
dgram.createSocket = () => fail('dgram');
