export const platformDefaults = ["reddit.com", "facebook.com", "youtube.com"];
export function matchesCompetitorDomain(host: string, domain: string) {
  const a = host
    .trim()
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  const b = domain
    .trim()
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  return a === b || a.endsWith("." + b);
}
export function isExcluded(host: string, domains: readonly string[]) {
  return domains.some((domain) => matchesCompetitorDomain(host, domain));
}
