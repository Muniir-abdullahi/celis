const representativeDestinations = new Set(["/admin/marketing/my-commissions", "/admin/marketing/my-settlements"]);

export function isMarketingDestination(pathname: string) {
  return pathname === "/admin/marketing" || pathname.startsWith("/admin/marketing/");
}

/** Group already-permitted links; the destination is always one the user can see. */
export function groupMarketingDestinations<T extends { to: string; label: string }>(items: readonly T[]): (T & { group?: "marketing" })[] {
  const marketing = items.filter((item) => isMarketingDestination(item.to));
  const destination = marketing.find((item) => item.to === "/admin/marketing") ?? marketing[0];
  let added = false;
  return items.flatMap((item) => {
    if (!isMarketingDestination(item.to)) return [item];
    if (added || !destination) return [];
    added = true;
    return [{ ...destination, label: "Marketing", group: "marketing" as const }];
  });
}

/** One most-specific match; path boundaries preserve ordinary detail pages. */
export function activeAdminDestination(pathname: string, destinations: readonly string[]) {
  return destinations.filter((destination) => pathname === destination || (destination !== "/admin" && pathname.startsWith(destination + "/")))
    .sort((a, b) => b.length - a.length)[0] ?? null;
}

export function showAdminDestination(destination: string, permission: string, permissions: readonly string[], hasRepresentativeProfile: boolean) {
  return permissions.includes(permission) && (!representativeDestinations.has(destination) || hasRepresentativeProfile);
}
