export interface ServicePickRecord {
  serviceId: string | null;
  queueEntryId: string | null;
}

export function getTopPickedServiceIds(
  picks: readonly ServicePickRecord[],
  availableServiceIds: readonly string[],
  limit = 3,
) {
  const serviceVisits = new Map<string, Set<string>>();

  for (const pick of picks) {
    if (!pick.serviceId || !pick.queueEntryId) continue;
    if (!availableServiceIds.includes(pick.serviceId)) continue;
    const visits = serviceVisits.get(pick.serviceId) ?? new Set<string>();
    visits.add(pick.queueEntryId);
    serviceVisits.set(pick.serviceId, visits);
  }

  const catalogOrder = new Map(availableServiceIds.map((serviceId, index) => [serviceId, index]));
  return [...serviceVisits.entries()]
    .sort(([firstId, firstVisits], [secondId, secondVisits]) =>
      secondVisits.size - firstVisits.size
      || (catalogOrder.get(firstId) ?? Number.MAX_SAFE_INTEGER)
        - (catalogOrder.get(secondId) ?? Number.MAX_SAFE_INTEGER)
    )
    .slice(0, limit)
    .map(([serviceId]) => serviceId);
}
