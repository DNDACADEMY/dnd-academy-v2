export function hasJsonBody(request: Request) {
  return Boolean(request.headers.get('content-type')?.startsWith('application/json'));
}

export function acceptsJsonMutation(request: Request) {
  return hasJsonBody(request) && request.headers.get('sec-fetch-site') !== 'cross-site';
}

export function acceptsRequestOrigin(request: Request) {
  const origin = request.headers.get('origin');
  return (!origin || origin === new URL(request.url).origin) && request.headers.get('sec-fetch-site') !== 'cross-site';
}
