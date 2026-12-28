export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, expiryMode: "EX", time: number): Promise<unknown>;
}

const DEFAULT_TTL_SECONDS = 60 * 60 * 24; // 24 jam

export class IdempotencyService {
  constructor(private readonly store: KeyValueStore) {}

  private buildKey(projectId: string, idempotencyKey: string): string {
    return `ngw:idemp:${projectId}:${idempotencyKey}`;
  }

  async findExistingJobId(projectId: string, idempotencyKey: string): Promise<string | null> {
    return this.store.get(this.buildKey(projectId, idempotencyKey));
  }

  async rememberJobId(
    projectId: string,
    idempotencyKey: string,
    jobId: string,
    ttlSeconds = DEFAULT_TTL_SECONDS
  ): Promise<void> {
    await this.store.set(this.buildKey(projectId, idempotencyKey), jobId, "EX", ttlSeconds);
  }
}
