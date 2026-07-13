export class StaleCache {
  #entries = new Map();

  constructor(freshMs, staleMs) {
    this.freshMs = freshMs;
    this.staleMs = staleMs;
  }

  getFresh(key) {
    const entry = this.#entries.get(key);
    return entry && Date.now() - entry.createdAt <= this.freshMs ? entry.value : undefined;
  }

  getStale(key) {
    const entry = this.#entries.get(key);
    return entry && Date.now() - entry.createdAt <= this.staleMs ? entry.value : undefined;
  }

  set(key, value) {
    this.#entries.set(key, { value, createdAt: Date.now() });
  }

  clear() {
    this.#entries.clear();
  }
}
