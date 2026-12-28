import Redis from "ioredis";
import { getEnv } from "../config/env";

let sharedRedis: Redis | null = null;

export function getRedisConnection(): Redis {
  if (sharedRedis) return sharedRedis;
  const { REDIS_URL } = getEnv();
  sharedRedis = new Redis(REDIS_URL, {
    maxRetriesPerRequest: null, // Wajib null untuk BullMQ
    enableReadyCheck: true
  });
  return sharedRedis;
}

export function createBullMqConnection(): Redis {
  const { REDIS_URL } = getEnv();
  return new Redis(REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false
  });
}
