const emailAddress = /^[^\s:/?#@]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
const bareDomain = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}(?=[:/?#]|$)/i;

export function normalizeSocialLink(link: string, type: string): string | undefined {
  const value = link.trim().replace(/^,\/(?=[a-z0-9])/i, '');
  if (type === 'email') {
    if (emailAddress.test(value)) return `mailto:${value}`;
    if (/^mailto:/i.test(value) && emailAddress.test(value.slice(7).split('?')[0])) return value;
  }

  const absolute = bareDomain.test(value) ? `https://${value}` : value;
  if (!/^https?:\/\//i.test(absolute)) return;

  try {
    const url = new URL(absolute);
    if (url.username || url.password) return;
    return url.href;
  } catch {
    return;
  }
}
