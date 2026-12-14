import { createServer, request as send } from 'node:http';

const backend = new URL(process.env.AERYTH_SANDBOX_GATEWAY_UPSTREAM ?? 'http://backend:3000');

createServer((request, response) => {
  const models = request.method === 'GET' && request.url === '/v1/models';
  const completion = request.method === 'POST' && request.url === '/v1/chat/completions';
  if (!models && !completion) {
    response.writeHead(404).end();
    return;
  }
  const authorization = request.headers.authorization;
  if (!authorization || !/^Bearer aeryth_gw_[a-f0-9]{64}$/.test(authorization)) {
    response.writeHead(401).end();
    return;
  }
  const headers = { authorization };
  for (const name of ['content-type', 'content-length', 'x-aeryth-residency', 'x-aeryth-sensitivity']) {
    if (typeof request.headers[name] === 'string') headers[name] = request.headers[name];
  }
  const upstream = send(new URL(request.url, backend), { method: request.method, headers, timeout: 95_000 }, (reply) => {
    response.writeHead(reply.statusCode ?? 502, reply.headers);
    reply.pipe(response);
    reply.on('error', () => response.destroy());
  });
  upstream.on('timeout', () => upstream.destroy());
  upstream.on('error', () => {
    if (!response.headersSent) response.writeHead(502).end();
    else response.destroy();
  });
  response.once('close', () => upstream.destroy());
  request.pipe(upstream);
}).listen(8092, '0.0.0.0');
