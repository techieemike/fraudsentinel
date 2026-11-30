import { Injectable } from '@nestjs/common';

interface Bucket {
  minute: number;
  published: number;
  completed: number;
  errors: number;
  retries: number;
  processingMs: number;
  inferenceCalls: number;
  inferenceMs: number;
}

@Injectable()
export class StreamMetrics {
  private readonly buckets: Bucket[] = [];

  add(field: Exclude<keyof Bucket, 'minute'>, value = 1) {
    const now = Date.now();
    const minute = Math.floor(now / 60000);
    let bucket = this.buckets.at(-1);
    if (bucket?.minute !== minute) {
      bucket = {
        minute, published: 0, completed: 0, errors: 0, retries: 0,
        processingMs: 0, inferenceCalls: 0, inferenceMs: 0,
      };
      this.buckets.push(bucket);
      if (this.buckets.length > 60) this.buckets.shift();
    }
    bucket[field] += value;
  }

  snapshot() {
    const now = Date.now();
    const minute = Math.floor(now / 60000);
    const recent = this.buckets.filter((bucket) => bucket.minute >= minute - 4);
    const sum = (field: Exclude<keyof Bucket, 'minute'>) =>
      recent.reduce((total, bucket) => total + bucket[field], 0);
    return {
      scope: 'api-instance',
      windowSeconds: 240 + (now % 60000) / 1000,
      published: sum('published'),
      completed: sum('completed'),
      errors: sum('errors'),
      retries: sum('retries'),
      meanProcessingMs: sum('completed') ? sum('processingMs') / sum('completed') : null,
      meanInferenceHttpMs: sum('inferenceCalls') ? sum('inferenceMs') / sum('inferenceCalls') : null,
    };
  }
}
