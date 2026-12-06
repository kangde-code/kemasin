import type {
  DailyJournalEntry,
  FinanceRecord,
  GardenState,
  HarvestRecord,
  PhotoDocRecord,
  PlantProfile,
  WeeklyReportLog,
} from '../types/garden';

export const DUMMY_RECORD_IDS = {
  journals: new Set(['j-1', 'j-2', 'j-3', 'j-4', 'j-5', 'j-6']),
  harvests: new Set(['h-1', 'h-2', 'h-3', 'h-4', 'h-5']),
  finances: new Set(['f-1', 'f-2', 'f-3', 'f-4', 'f-5']),
  photos: new Set(['p-1', 'p-2', 'p-3', 'p-4']),
  weeklyReports: new Set(['wr-1']),
} as const;

export type DeletedCollectionKey = keyof typeof DUMMY_RECORD_IDS;

export interface DeletedRecordMap {
  plants?: string[];
  journals: string[];
  harvests: string[];
  finances: string[];
  photos: string[];
  weeklyReports: string[];
}

export const EMPTY_DELETED_MAP: DeletedRecordMap = {
  plants: [],
  journals: [],
  harvests: [],
  finances: [],
  photos: [],
  weeklyReports: [],
};

export function isDummyRecordId(collection: DeletedCollectionKey, id: string): boolean {
  return DUMMY_RECORD_IDS[collection].has(id);
}

/**
 * Strips legacy demo/dummy records while preserving 100% of user-managed records
 * and reference metadata/encyclopedia/picket schedule.
 */
export function stripDummyRecords(state: GardenState, deleted?: DeletedRecordMap): GardenState {
  const delPlants = new Set(deleted?.plants ?? []);
  const delJ = new Set(deleted?.journals ?? []);
  const delH = new Set(deleted?.harvests ?? []);
  const delF = new Set(deleted?.finances ?? []);
  const delP = new Set(deleted?.photos ?? []);
  const delW = new Set(deleted?.weeklyReports ?? []);

  return {
    ...state,
    plants: (state.plants ?? []).filter((p) => !delPlants.has(p.id)),
    journals: (state.journals ?? []).filter(
      (j) => !DUMMY_RECORD_IDS.journals.has(j.id) && !delJ.has(j.id),
    ),
    harvests: (state.harvests ?? []).filter(
      (h) => !DUMMY_RECORD_IDS.harvests.has(h.id) && !delH.has(h.id),
    ),
    finances: (state.finances ?? []).filter(
      (f) => !DUMMY_RECORD_IDS.finances.has(f.id) && !delF.has(f.id),
    ),
    photos: (state.photos ?? []).filter(
      (p) => !DUMMY_RECORD_IDS.photos.has(p.id) && !delP.has(p.id),
    ),
    weeklyReports: (state.weeklyReports ?? []).filter(
      (w) => !DUMMY_RECORD_IDS.weeklyReports.has(w.id) && !delW.has(w.id),
    ),
  };
}

function mergeListById<T extends {id: string}>(
  primaryList: T[],
  secondaryList: T[],
  excludedIds?: ReadonlySet<string>,
  deletedIds?: ReadonlySet<string>,
): T[] {
  const map = new Map<string, T>();
  for (const item of secondaryList) {
    if (!item?.id) continue;
    if (excludedIds?.has(item.id) || deletedIds?.has(item.id)) continue;
    map.set(item.id, item);
  }
  for (const item of primaryList) {
    if (!item?.id) continue;
    if (excludedIds?.has(item.id) || deletedIds?.has(item.id)) continue;
    map.set(item.id, item);
  }
  return Array.from(map.values());
}

/**
 * Lossless union merge between two GardenState snapshots.
 * Never drops unique user-managed records from either side unless explicitly deleted.
 * When the same record ID exists on both sides, the newer snapshot's version wins.
 */
export function mergeGardenStates(
  localRaw: GardenState,
  remoteRaw: GardenState,
  deleted?: DeletedRecordMap,
  canonicalSchedule?: GardenState['picketSchedule'],
): GardenState {
  const local = stripDummyRecords(localRaw, deleted);
  const remote = stripDummyRecords(remoteRaw, deleted);

  const localIsNewer = (local.updatedAt || '') >= (remote.updatedAt || '');
  const newer = localIsNewer ? local : remote;
  const older = localIsNewer ? remote : local;

  const delPlants = new Set(deleted?.plants ?? []);
  const delJ = new Set(deleted?.journals ?? []);
  const delH = new Set(deleted?.harvests ?? []);
  const delF = new Set(deleted?.finances ?? []);
  const delP = new Set(deleted?.photos ?? []);
  const delW = new Set(deleted?.weeklyReports ?? []);

  const plants: PlantProfile[] = mergeListById(
    newer.plants ?? [],
    older.plants ?? [],
    undefined,
    delPlants,
  );
  const journals: DailyJournalEntry[] = mergeListById(
    newer.journals,
    older.journals,
    DUMMY_RECORD_IDS.journals,
    delJ,
  ).sort((a, b) => a.date.localeCompare(b.date));

  const harvests: HarvestRecord[] = mergeListById(
    newer.harvests,
    older.harvests,
    DUMMY_RECORD_IDS.harvests,
    delH,
  ).sort((a, b) => b.date.localeCompare(a.date));

  const finances: FinanceRecord[] = mergeListById(
    newer.finances,
    older.finances,
    DUMMY_RECORD_IDS.finances,
    delF,
  ).sort((a, b) => a.date.localeCompare(b.date));

  const photos: PhotoDocRecord[] = mergeListById(
    newer.photos,
    older.photos,
    DUMMY_RECORD_IDS.photos,
    delP,
  ).sort((a, b) => b.date.localeCompare(a.date));

  const weeklyReports: WeeklyReportLog[] = mergeListById(
    newer.weeklyReports,
    older.weeklyReports,
    DUMMY_RECORD_IDS.weeklyReports,
    delW,
  ).sort((a, b) => b.sentAt.localeCompare(a.sentAt));

  const maxUpdatedAt =
    (local.updatedAt || '') >= (remote.updatedAt || '')
      ? local.updatedAt
      : remote.updatedAt;

  return {
    ...newer,
    plants,
    picketSchedule: canonicalSchedule ?? newer.picketSchedule,
    journals,
    harvests,
    finances,
    photos,
    weeklyReports,
    updatedAt: maxUpdatedAt || new Date().toISOString(),
  };
}

export function hasMissingUserRecords(source: GardenState, target: GardenState): boolean {
  const targetJournals = new Set(target.journals.map((j) => j.id));
  const targetHarvests = new Set(target.harvests.map((h) => h.id));
  const targetFinances = new Set(target.finances.map((f) => f.id));
  const targetPhotos = new Set(target.photos.map((p) => p.id));
  const targetReports = new Set(target.weeklyReports.map((w) => w.id));
  const targetPlants = new Set(target.plants.map((p) => p.id));

  return (
    source.journals.some((j) => !targetJournals.has(j.id)) ||
    source.harvests.some((h) => !targetHarvests.has(h.id)) ||
    source.finances.some((f) => !targetFinances.has(f.id)) ||
    source.photos.some((p) => !targetPhotos.has(p.id)) ||
    source.weeklyReports.some((w) => !targetReports.has(w.id)) ||
    source.plants.some((p) => !targetPlants.has(p.id))
  );
}
