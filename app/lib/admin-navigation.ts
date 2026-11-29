const representativeDestinations = new Set(["/admin/marketing/my-commissions", "/admin/marketing/my-settlements"]);

/** One most-specific match; path boundaries preserve ordinary detail pages. */
export function activeAdminDestination(pathname: string, destinations: readonly string[]) {
  return destinations.filter((destination) => pathname === destination || (destination !== "/admin" && pathname.startsWith(destination + "/")))
    .sort((a, b) => b.length - a.length)[0] ?? null;
}

export function showAdminDestination(destination: string, permission: string, permissions: readonly string[], hasRepresentativeProfile: boolean) {
  return permissions.includes(permission) && (!representativeDestinations.has(destination) || hasRepresentativeProfile);
}
